// Forwards a request to a model provider with our key, and charges the account for the tokens the
// provider says it used. OpenAI's Responses API comes in at /v1/responses and Anthropic's Messages
// API at /v1/messages; each keeps its own request, reply and error format, so the app's SDKs talk
// to this server as if it were the provider. The reply is passed on as it arrives, so streaming
// works unchanged. The model and effort are the server's choice, not the app's: see CREDIT_MODELS.
import type { Config, CreditModel, Provider } from './config'
import { HttpError, type Account, type Database } from './db'
import { admit, charge, release } from './ledger'
import { chargedMicros, costMicros, usageFromMessage, usageFromResponse, type ModelPrice, type TokenUsage } from './money'

export interface ProxyDeps {
  db: Database
  config: Config
  openaiKey: string
  openaiBaseUrl: string
  /** Our Anthropic key. Without one, Claude models are not offered with Rolla credit. */
  anthropicKey: string | null
  anthropicBaseUrl: string
  /** Sends the request to the provider. Tests replace it. */
  fetch: (url: string, init: RequestInit) => Promise<Response>
  /** Keeps the server alive until the promise settles, after the reply has been sent. */
  waitUntil: (work: Promise<unknown>) => void
  now: () => number
}

/**
 * Collects what is needed to charge a streamed reply as it passes through: the usage the provider
 * reports, and a count of text pieces to estimate from if that never arrives.
 */
abstract class Meter {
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

  protected abstract read(line: string): void

  protected parse<T>(line: string): T | null {
    try { return JSON.parse(line.slice(5)) as T } catch { return null }
  }

  /** A stand-in for the provider's count: about one token per text piece sent, and the request's size for the input. */
  estimate(requestBytes: number, bytesPerToken: number): TokenUsage {
    return { inputTokens: Math.ceil(requestBytes / bytesPerToken), cachedTokens: 0, cacheWriteTokens: 0, outputTokens: this.deltas }
  }
}

/** OpenAI's stream: the usage arrives in the event that ends the reply. */
export class StreamMeter extends Meter {
  protected read(line: string): void {
    if (line.includes('.delta"')) { this.deltas += 1; return }
    // Only the events that end a reply carry its usage; the others are not worth parsing.
    if (!line.includes('"response.completed"') && !line.includes('"response.incomplete"') && !line.includes('"response.failed"')) return
    const event = this.parse<{ response?: { id?: unknown; usage?: unknown } }>(line)
    this.usage = usageFromResponse(event?.response?.usage) ?? this.usage
    if (typeof event?.response?.id === 'string') this.responseId = event.response.id
  }
}

/**
 * Anthropic's stream: message_start carries the input counts and message_delta the output so far.
 * A message_delta may repeat the input counts; the latest value of each count wins.
 */
export class MessageStreamMeter extends Meter {
  private counts: Record<string, unknown> = {}

  protected read(line: string): void {
    if (line.includes('"content_block_delta"')) { this.deltas += 1; return }
    if (!line.includes('"message_start"') && !line.includes('"message_delta"')) return
    const event = this.parse<{ type?: unknown; message?: { id?: unknown; usage?: Record<string, unknown> }; usage?: Record<string, unknown> }>(line)
    if (!event) return
    const usage = event.type === 'message_start' ? event.message?.usage : event.usage
    if (event.type === 'message_start' && typeof event.message?.id === 'string') this.responseId = event.message.id
    if (!usage) return
    for (const [name, value] of Object.entries(usage)) if (value !== null && value !== undefined) this.counts[name] = value
    this.usage = usageFromMessage(this.counts) ?? this.usage
  }
}

/** What differs between the providers: the path, what is refused, the error format and how usage is read. */
interface Route {
  provider: Provider
  name: string
  url: (deps: ProxyDeps) => string
  headers: (deps: ProxyDeps, request: Request) => Record<string, string>
  /** Throws for anything that could not be charged, and caps the output a request may ask for. */
  check: (body: Record<string, unknown>, config: Config) => void
  /** Puts the server's model and effort in the request, over whatever the app sent. */
  apply: (body: Record<string, unknown>, choice: CreditModel) => void
  error: (status: number, code: string, message: string, headers?: Record<string, string>) => Response
  /** Whether a refusal is about our own key or account, which the user cannot fix. */
  ours: (status: number, detail: string) => boolean
  meter: () => Meter
  reply: (parsed: Record<string, unknown> | null) => { usage: TokenUsage | null; id: string | null }
}

const jsonResponse = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** An error in OpenAI's shape. */
export const openaiError = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  jsonResponse({ error: { message, type: code, code, param: null } }, status, headers)
/** An error in Anthropic's shape. */
export const anthropicError = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  jsonResponse({ type: 'error', error: { type: code, message } }, status, headers)

const cap = (asked: unknown, max: number) => { const value = Number(asked); return Number.isFinite(value) && value > 0 ? Math.min(value, max) : max }
const string = (value: unknown) => typeof value === 'string' ? value : null
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const OPENAI: Route = {
  provider: 'openai',
  name: 'OpenAI',
  url: deps => `${deps.openaiBaseUrl}/v1/responses`,
  headers: (deps, request) => ({ Authorization: `Bearer ${deps.openaiKey}`, 'Content-Type': 'application/json', Accept: request.headers.get('Accept') ?? 'application/json' }),
  check(body, config) {
    // A background reply arrives later by another route, and built-in tools are billed apart from
    // tokens: neither could be charged here, so neither is allowed.
    if (body.background === true) throw new HttpError(400, 'invalid_request_error', 'Background requests are not available with Rolla credit.')
    if (Array.isArray(body.tools) && body.tools.some(tool => (tool as { type?: unknown } | null)?.type !== 'function')) throw new HttpError(400, 'invalid_request_error', 'Only function tools are available on the Rolla plan.')
    body.max_output_tokens = cap(body.max_output_tokens, config.maxOutputTokens)
  },
  // Other reasoning fields, such as asking for a summary, are kept.
  apply(body, { model, effort }) { body.model = model; body.reasoning = { ...object(body.reasoning), effort } },
  error: openaiError,
  ours: (status, detail) => status === 401 || status === 403 || (status === 429 && /insufficient_quota|billing/.test(detail)),
  meter: () => new StreamMeter(),
  reply: parsed => ({ usage: usageFromResponse(parsed?.usage), id: string(parsed?.id) })
}

// Request fields that make Anthropic charge more than the tokens counted here (fast mode, priority
// tier, a US-only region, MCP servers, a code container), or that could answer with a model priced
// differently (server-side fallbacks). None of them is allowed.
const ANTHROPIC_REFUSED = ['speed', 'service_tier', 'inference_geo', 'mcp_servers', 'container', 'fallbacks']

const ANTHROPIC: Route = {
  provider: 'anthropic',
  name: 'Anthropic',
  url: deps => `${deps.anthropicBaseUrl}/v1/messages`,
  // No anthropic-beta header is forwarded: betas turn on features this server does not charge for.
  headers: (deps, request) => ({ 'x-api-key': deps.anthropicKey ?? '', 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json', Accept: request.headers.get('Accept') ?? 'application/json' }),
  check(body, config) {
    const refused = ANTHROPIC_REFUSED.find(field => body[field] !== undefined)
    if (refused) throw new HttpError(400, 'invalid_request_error', `"${refused}" is not available with Rolla credit.`)
    // Anthropic's own tools (web search, code execution and the like) are billed apart from tokens. Only the app's own tools are allowed.
    if (Array.isArray(body.tools) && body.tools.some(tool => { const type = (tool as { type?: unknown } | null)?.type; return type !== undefined && type !== 'custom' })) throw new HttpError(400, 'invalid_request_error', 'Only the app\'s own tools are available with Rolla credit.')
    body.max_tokens = cap(body.max_tokens, config.maxOutputTokens)
  },
  // Effort sets how hard Claude thinks; thinking tokens are output and count towards max_tokens, capped above.
  apply(body, { model, effort }) { body.model = model; body.output_config = { ...object(body.output_config), effort } },
  error: anthropicError,
  // Anthropic answers an account without credit with a 400 that says so.
  ours: (status, detail) => status === 401 || status === 403 || (status === 400 && /credit balance is too low/.test(detail)),
  meter: () => new MessageStreamMeter(),
  reply: parsed => ({ usage: usageFromMessage(parsed?.usage), id: string(parsed?.id) })
}

/** The model and effort Rolla credit uses with a provider, and its price; null while the server has no key for it. */
export function creditModel(deps: Pick<ProxyDeps, 'config' | 'anthropicKey'>, provider: Provider): (CreditModel & { price: ModelPrice }) | null {
  if (provider === 'anthropic' && !deps.anthropicKey) return null
  const choice = deps.config.creditModels[provider]
  // loadConfig checked that every credit model has a price.
  return { ...choice, price: deps.config.prices.find(price => price.model === choice.model)! }
}

/** POST /v1/responses for a signed-in account. */
export function proxyResponses(request: Request, account: Account, deps: ProxyDeps): Promise<Response> { return forward(OPENAI, request, account, deps) }
/** POST /v1/messages for a signed-in account. */
export function proxyMessages(request: Request, account: Account, deps: ProxyDeps): Promise<Response> { return forward(ANTHROPIC, request, account, deps) }

async function forward(route: Route, request: Request, account: Account, deps: ProxyDeps): Promise<Response> {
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

  // The route says which provider; the server says which model and effort, whatever the app asked for.
  const choice = creditModel(deps, route.provider)
  // OpenAI's code and Anthropic's type for a model that is not there, so the app shows its usual "model not available" message.
  if (!choice) throw new HttpError(404, route.provider === 'openai' ? 'model_not_found' : 'not_found_error', `${route.name} models are not available with Rolla credit.`)
  const { price } = choice
  route.check(body, config)
  route.apply(body, choice)

  const admission = await admit(db, account.id, { minBalanceMicros: config.minBalanceMicros, maxConcurrent: config.maxConcurrentRequests, holdMs: config.requestHoldMs }, deps.now())
  if (!admission.admitted) {
    if (admission.reason === 'no-credit') return route.error(402, 'credits_exhausted', 'Your free Rolla credit is used up.')
    return route.error(429, route.provider === 'openai' ? 'rate_limit_exceeded' : 'rate_limit_error', 'Too many requests are running at once. Wait for one to finish.', { 'Retry-After': '5' })
  }
  const { holdId } = admission
  const settle = (usage: TokenUsage, responseId: string | null, estimated: boolean) => {
    const cost = costMicros(usage, price)
    return charge(db, account.id, { holdId, model: price.model, usage, costMicros: cost, chargedMicros: chargedMicros(cost, config.markupPercent), responseId, estimated }, deps.now())
  }
  const estimateReply = (length: number): TokenUsage => ({ inputTokens: Math.ceil(requestBytes / config.estimateBytesPerToken), cachedTokens: 0, cacheWriteTokens: 0, outputTokens: Math.ceil(length / config.estimateBytesPerToken) })

  let upstream: Response
  try {
    upstream = await deps.fetch(route.url(deps), { method: 'POST', headers: route.headers(deps, request), body: JSON.stringify(body) })
  } catch (error) {
    await release(db, holdId)
    console.error(`[proxy] ${route.name} could not be reached:`, error instanceof Error ? error.message : error)
    return route.error(502, 'upstream_unreachable', `Rolla could not reach ${route.name}. Try again in a moment.`)
  }

  if (!upstream.ok) {
    await release(db, holdId)
    const detail = await upstream.text()
    // A refused key or an empty account here is ours, not the user's. Say the service is down
    // instead of passing on an error that would tell them to fix their own key.
    if (route.ours(upstream.status, detail)) {
      console.error(`[proxy] ${route.name} refused the server's own key or account (HTTP ${upstream.status}): ${detail.slice(0, 500)}`)
      return route.error(503, 'service_unavailable', 'Rolla credit is unavailable right now. Try again later.')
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
    const { usage, id } = route.reply(parsed)
    await settle(usage ?? estimateReply(reply.length), id, !usage)
    return new Response(reply, { status: upstream.status, headers: { 'Content-Type': contentType } })
  }

  // Pass the stream on piece by piece, reading the usage as it goes by. The account is charged
  // once, when the stream ends or the app stops listening, whichever comes first.
  const meter = route.meter()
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

/** GET /v1/models: the models Rolla credit uses, one per provider, in OpenAI's list format. */
export function listModels(deps: Pick<ProxyDeps, 'config' | 'anthropicKey'>): Response {
  const data = (['openai', 'anthropic'] as const).flatMap(provider => {
    const choice = creditModel(deps, provider)
    return choice ? [{ id: choice.model, object: 'model', owned_by: provider }] : []
  })
  return jsonResponse({ object: 'list', data }, 200)
}
