// Forwards a request to OpenAI with our key, and charges the account for the tokens OpenAI says it
// used. OpenAI's Responses API comes in at /v1/responses and keeps its own request, reply and error
// format, so the app's SDKs talk to this server as if it were OpenAI. The reply is passed on as it
// arrives, so streaming works unchanged. The model and effort are the server's choice, not the
// app's: see CREDIT_MODEL.
import type { Config, CreditModel } from './config'
import { HttpError, type Account, type Database } from './db'
import { admit, charge, release } from './ledger'
import { chargedMicros, costMicros, usageFromResponse, type ModelPrice, type TokenUsage } from './money'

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
 * Collects what is needed to charge a streamed reply as it passes through: the usage OpenAI
 * reports in the event that ends the reply, and a count of text pieces to estimate from if that
 * never arrives.
 */
export class StreamMeter {
  usage: TokenUsage | null = null
  responseId: string | null = null
  protected deltas = 0
  private pending = ''
  private decoder = new TextDecoder()

  push(chunk: Uint8Array): void {
    this.pending += this.decoder.decode(chunk, { stream: true })
    const lines = this.pending.split('\n')
    this.pending = lines.pop() ?? ''
    for (const line of lines) if (line.startsWith('data:')) this.read(line)
  }

  end(): void { if (this.pending.startsWith('data:')) this.read(this.pending); this.pending = '' }

  /** A stand-in for OpenAI's count: about one token per text piece sent, and the request's size for the input. */
  estimate(requestBytes: number, bytesPerToken: number): TokenUsage {
    return { inputTokens: Math.ceil(requestBytes / bytesPerToken), cachedTokens: 0, outputTokens: this.deltas }
  }

  private read(line: string): void {
    if (line.includes('.delta"')) { this.deltas += 1; return }
    // Only the events that end a reply carry its usage; the others are not worth parsing.
    if (!line.includes('"response.completed"') && !line.includes('"response.incomplete"') && !line.includes('"response.failed"')) return
    let event: { response?: { id?: unknown; usage?: unknown } } | null = null
    try { event = JSON.parse(line.slice(5)) } catch { return }
    this.usage = usageFromResponse(event?.response?.usage) ?? this.usage
    if (typeof event?.response?.id === 'string') this.responseId = event.response.id
  }
}

const jsonResponse = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** An error in OpenAI's shape. */
export const openaiError = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  jsonResponse({ error: { message, type: code, code, param: null } }, status, headers)

const cap = (asked: unknown, max: number) => { const value = Number(asked); return Number.isFinite(value) && value > 0 ? Math.min(value, max) : max }
const string = (value: unknown) => typeof value === 'string' ? value : null
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** The model and effort Rolla credit uses, and its price. */
export function creditModel(deps: Pick<ProxyDeps, 'config'>): CreditModel & { price: ModelPrice } {
  const choice = deps.config.creditModel
  // loadConfig checked that the credit model has a price.
  return { ...choice, price: deps.config.prices.find(price => price.model === choice.model)! }
}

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

  // A background reply arrives later by another route, and built-in tools are billed apart from
  // tokens: neither could be charged here, so neither is allowed.
  if (body.background === true) throw new HttpError(400, 'invalid_request_error', 'Background requests are not available with Rolla credit.')
  if (Array.isArray(body.tools) && body.tools.some(tool => (tool as { type?: unknown } | null)?.type !== 'function')) throw new HttpError(400, 'invalid_request_error', 'Only function tools are available on the Rolla plan.')
  body.max_output_tokens = cap(body.max_output_tokens, config.maxOutputTokens)
  // The server says which model and effort, whatever the app asked for. Other reasoning fields,
  // such as asking for a summary, are kept.
  const { model, effort, price } = creditModel(deps)
  body.model = model
  body.reasoning = { ...object(body.reasoning), effort }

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
  const estimateReply = (length: number): TokenUsage => ({ inputTokens: Math.ceil(requestBytes / config.estimateBytesPerToken), cachedTokens: 0, outputTokens: Math.ceil(length / config.estimateBytesPerToken) })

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
    if (upstream.status === 401 || upstream.status === 403 || (upstream.status === 429 && /insufficient_quota|billing/.test(detail))) {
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
    let parsed: Record<string, unknown> | null = null
    try { parsed = JSON.parse(reply) } catch { /* Charged by estimate below. */ }
    const usage = usageFromResponse(parsed?.usage)
    await settle(usage ?? estimateReply(reply.length), string(parsed?.id), !usage)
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

/** GET /v1/models: the model Rolla credit uses, in OpenAI's list format. */
export function listModels(deps: Pick<ProxyDeps, 'config'>): Response {
  return jsonResponse({ object: 'list', data: [{ id: deps.config.creditModel.model, object: 'model', owned_by: 'openai' }] }, 200)
}
