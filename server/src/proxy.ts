// Forwards a request to OpenAI's Responses API with our key, and charges the account for the
// tokens OpenAI says it used. The reply is passed on as it arrives, so streaming works unchanged.
import type { Config } from './config'
import { HttpError, type Account, type Database } from './db'
import { admit, charge, release } from './ledger'
import { chargedMicros, costMicros, usageFromResponse, type TokenUsage } from './money'

export interface ProxyDeps {
  db: Database
  config: Config
  openaiKey: string
  openaiBaseUrl: string
  /** Sends the request to OpenAI. Tests replace it. */
  fetch: (url: string, init: RequestInit) => Promise<Response>
  /** Keeps the server alive until the promise settles, after the reply has been sent. */
  waitUntil: (work: Promise<unknown>) => void
  now: () => number
}

/**
 * Collects what is needed to charge a streamed reply as it passes through: the usage OpenAI reports
 * in its last event, and a count of text pieces to estimate from if that event never arrives.
 */
export class StreamMeter {
  usage: TokenUsage | null = null
  responseId: string | null = null
  private deltas = 0
  private pending = ''
  private decoder = new TextDecoder()

  push(chunk: Uint8Array): void {
    this.pending += this.decoder.decode(chunk, { stream: true })
    const lines = this.pending.split('\n')
    this.pending = lines.pop() ?? ''
    for (const line of lines) this.read(line)
  }

  end(): void { this.read(this.pending); this.pending = '' }

  private read(line: string): void {
    if (!line.startsWith('data:')) return
    if (line.includes('.delta"')) { this.deltas += 1; return }
    // Only the events that end a reply carry its usage; the others are not worth parsing.
    if (!line.includes('"response.completed"') && !line.includes('"response.incomplete"') && !line.includes('"response.failed"')) return
    try {
      const event = JSON.parse(line.slice(5)) as { response?: { id?: unknown; usage?: unknown } }
      this.usage = usageFromResponse(event.response?.usage) ?? this.usage
      if (typeof event.response?.id === 'string') this.responseId = event.response.id
    } catch { /* A line that is not JSON carries no usage. */ }
  }

  /** A stand-in for OpenAI's count: about one token per text piece sent, and the request's size for the input. */
  estimate(requestBytes: number, bytesPerToken: number): TokenUsage {
    return { inputTokens: Math.ceil(requestBytes / bytesPerToken), cachedTokens: 0, outputTokens: this.deltas }
  }
}

const openaiError = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message, type: code, code, param: null } }), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** POST /v1/responses for a signed-in account. */
export async function proxyResponses(request: Request, account: Account, deps: ProxyDeps): Promise<Response> {
  const { db, config } = deps
  const declared = Number(request.headers.get('Content-Length'))
  if (declared > config.maxRequestBytes) throw new HttpError(413, 'request_too_large', 'This request is too large.')
  const text = await request.text()
  const requestBytes = new TextEncoder().encode(text).length
  if (requestBytes > config.maxRequestBytes) throw new HttpError(413, 'request_too_large', 'This request is too large.')
  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    body = parsed as Record<string, unknown>
  } catch { throw new HttpError(400, 'invalid_request_error', 'The request body must be a JSON object.') }

  const price = config.prices.find(item => item.model === body.model)
  // The code is OpenAI's, so the app shows its usual "model not available" message.
  if (!price) throw new HttpError(404, 'model_not_found', `The model ${JSON.stringify(body.model)} is not available with Rolla credit.`)
  // A background reply arrives later by another route, and built-in tools are billed apart from
  // tokens: neither could be charged here, so neither is allowed.
  if (body.background === true) throw new HttpError(400, 'invalid_request_error', 'Background requests are not available with Rolla credit.')
  if (Array.isArray(body.tools) && body.tools.some(tool => (tool as { type?: unknown } | null)?.type !== 'function')) throw new HttpError(400, 'invalid_request_error', 'Only function tools are available on the Rolla plan.')
  const asked = Number(body.max_output_tokens)
  body.max_output_tokens = Number.isFinite(asked) && asked > 0 ? Math.min(asked, config.maxOutputTokens) : config.maxOutputTokens

  const admission = await admit(db, account.id, { minBalanceMicros: config.minBalanceMicros, maxConcurrent: config.maxConcurrentRequests, holdMs: config.requestHoldMs }, deps.now())
  if (!admission.admitted) {
    if (admission.reason === 'no-credit') return openaiError(402, 'credits_exhausted', 'Your free Rolla credit is used up.')
    return openaiError(429, 'rate_limit_exceeded', 'Too many requests are running at once. Wait for one to finish.', { 'Retry-After': '5' })
  }
  const { holdId } = admission
  const settle = (usage: TokenUsage, responseId: string | null, estimated: boolean) => {
    const cost = costMicros(usage, price)
    return charge(db, account.id, { holdId, model: price.model, usage, costMicros: cost, chargedMicros: chargedMicros(cost, config.markupPercent), responseId, estimated }, deps.now())
  }

  let upstream: Response
  try {
    upstream = await deps.fetch(`${deps.openaiBaseUrl}/v1/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${deps.openaiKey}`, 'Content-Type': 'application/json', Accept: request.headers.get('Accept') ?? 'application/json' },
      body: JSON.stringify(body)
    })
  } catch (error) {
    await release(db, holdId)
    console.error('[proxy] OpenAI could not be reached:', error instanceof Error ? error.message : error)
    return openaiError(502, 'upstream_unreachable', 'Rolla could not reach OpenAI. Try again in a moment.')
  }

  if (!upstream.ok) {
    await release(db, holdId)
    const detail = await upstream.text()
    // A refused key or an empty account here is ours, not the user's. Say the service is down
    // instead of passing on an error that would tell them to fix their own key.
    const ours = upstream.status === 401 || upstream.status === 403 || (upstream.status === 429 && /insufficient_quota|billing/.test(detail))
    if (ours) {
      console.error(`[proxy] OpenAI refused the server's own key or account (HTTP ${upstream.status}): ${detail.slice(0, 500)}`)
      return openaiError(503, 'service_unavailable', 'Rolla credit is unavailable right now. Try again later.')
    }
    const headers: Record<string, string> = { 'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json' }
    const retryAfter = upstream.headers.get('Retry-After')
    if (retryAfter) headers['Retry-After'] = retryAfter
    return new Response(detail, { status: upstream.status, headers })
  }

  const contentType = upstream.headers.get('Content-Type') ?? 'application/json'
  if (!contentType.includes('text/event-stream') || !upstream.body) {
    const reply = await upstream.text()
    let parsed: { id?: unknown; usage?: unknown } | null = null
    try { parsed = JSON.parse(reply) } catch { /* Charged by estimate below. */ }
    const usage = usageFromResponse(parsed?.usage)
    await settle(usage ?? { inputTokens: Math.ceil(requestBytes / config.estimateBytesPerToken), cachedTokens: 0, outputTokens: Math.ceil(reply.length / config.estimateBytesPerToken) }, typeof parsed?.id === 'string' ? parsed.id : null, !usage)
    return new Response(reply, { status: upstream.status, headers: { 'Content-Type': contentType } })
  }

  // Pass the stream on piece by piece, reading the usage as it goes by. The account is charged
  // once, when the stream ends or the app stops listening, whichever comes first.
  const meter = new StreamMeter()
  const reader = upstream.body.getReader()
  let settled = false
  const finish = () => {
    if (settled) return
    settled = true
    meter.end()
    deps.waitUntil(settle(meter.usage ?? meter.estimate(requestBytes, config.estimateBytesPerToken), meter.responseId, !meter.usage)
      .catch(error => console.error('[proxy] A finished request could not be charged:', error instanceof Error ? error.message : error)))
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) { finish(); controller.close(); return }
        meter.push(value)
        controller.enqueue(value)
      } catch (error) { finish(); controller.error(error) }
    },
    cancel(reason) { finish(); return reader.cancel(reason) }
  })
  return new Response(stream, { status: upstream.status, headers: { 'Content-Type': contentType, 'Cache-Control': 'no-cache' } })
}

/** GET /v1/models: the models Rolla credit may use, in OpenAI's list format, so the app's own check works. */
export function listModels(config: Config): Response {
  const data = config.prices.map(price => ({ id: price.model, object: 'model', owned_by: 'openai' }))
  return new Response(JSON.stringify({ object: 'list', data }), { headers: { 'Content-Type': 'application/json' } })
}
