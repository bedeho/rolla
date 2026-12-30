// Forwards a request to OpenAI with our key, and charges the account for the tokens OpenAI says it
// used. OpenAI's Responses API comes in at /v1/responses and keeps its own request, reply and error
// format, so the app's SDKs talk to this server as if it were OpenAI. The reply is passed on as it
// arrives, so streaming works unchanged. The model and effort are the server's choice, not the
// app's: see CREDIT_CHAT_MODEL, CREDIT_CHART_MODEL and CREDIT_MODEL.
import { isChartRequest, isChatRequest, notAnAppRequest } from './app-requests'
import type { Config, CreditModel } from './config'
import { HttpError, readText, type Account, type Database } from './db'
import { admit, charge, release } from './ledger'
import { chargedMicros, costMicros, ratesFor, usageFromResponse, type ModelPrice, type TokenUsage } from './money'
import { RequestLog, type RequestFields } from './request-log'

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
  /** Receives one line of JSON per finished request, for the server's own log. */
  log?: (line: string) => void
}

/**
 * Collects what is needed to charge a streamed reply as it passes through: the usage OpenAI
 * reports in the event that ends the reply, and a count of text pieces to estimate from if that
 * never arrives. It also keeps how the reply ended, for the request log.
 */
export class StreamMeter {
  usage: TokenUsage | null = null
  responseId: string | null = null
  /** OpenAI's status of the reply (completed, incomplete, failed); null when its last event never came. */
  status: string | null = null
  incompleteReason: string | null = null
  errorCode: string | null = null
  errorMessage: string | null = null
  /** The reply's output items, from its last event. */
  output: unknown = null
  /** When the first piece of the reply arrived. */
  firstDeltaAt: number | null = null
  protected deltas = 0
  private pending = ''
  private decoder = new TextDecoder()

  constructor(private clock: () => number = Date.now) {}

  push(chunk: Uint8Array): void {
    this.pending += this.decoder.decode(chunk, { stream: true })
    const lines = this.pending.split('\n')
    this.pending = lines.pop() ?? ''
    for (const line of lines) if (line.startsWith('data:')) this.read(line)
  }

  end(): void { if (this.pending.startsWith('data:')) this.read(this.pending); this.pending = '' }

  /** A stand-in for OpenAI's count: about one token per text piece sent, and what the request's size says of the input. */
  estimate(inputTokens: number): TokenUsage {
    return { inputTokens, cachedTokens: 0, outputTokens: this.deltas }
  }

  private read(line: string): void {
    if (line.includes('.delta"')) { if (this.firstDeltaAt === null) this.firstDeltaAt = this.clock(); this.deltas += 1; return }
    // Only the events that end a reply carry its usage; the others are not worth parsing.
    const failure = line.includes('"type":"error"')
    if (!failure && !line.includes('"response.completed"') && !line.includes('"response.incomplete"') && !line.includes('"response.failed"')) return
    let event: { type?: unknown; code?: unknown; message?: unknown; response?: ReplyEnd } | null = null
    try { event = JSON.parse(line.slice(5)) } catch { return }
    if (event?.type === 'error') { this.errorCode = string(event.code) ?? 'error'; this.errorMessage = string(event.message); return }
    const response = event?.response
    this.usage = usageFromResponse(response?.usage) ?? this.usage
    if (typeof response?.id === 'string') this.responseId = response.id
    const end = replyEnd(response)
    this.status = end.status ?? string(event?.type)?.replace('response.', '') ?? null
    this.incompleteReason = end.incompleteReason
    this.errorCode = end.errorCode ?? this.errorCode
    this.errorMessage = end.errorMessage ?? this.errorMessage
    this.output = response?.output ?? null
  }
}

/** The fields of a Responses API reply that say how it ended. */
interface ReplyEnd { id?: unknown; usage?: unknown; status?: unknown; output?: unknown; incomplete_details?: { reason?: unknown } | null; error?: { code?: unknown; message?: unknown } | null }

function replyEnd(reply: ReplyEnd | null | undefined) {
  return {
    status: typeof reply?.status === 'string' ? reply.status : null,
    incompleteReason: typeof reply?.incomplete_details?.reason === 'string' ? reply.incomplete_details.reason : null,
    errorCode: typeof reply?.error?.code === 'string' ? reply.error.code : null,
    errorMessage: typeof reply?.error?.message === 'string' ? reply.error.message : null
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

/** The model and effort Rolla credit uses for a request, and its price. */
export function creditModel(deps: Pick<ProxyDeps, 'config'>, body: Record<string, unknown>): CreditModel & { price: ModelPrice } {
  const { creditChartModel, creditChatModel, creditModel } = deps.config
  const choice = isChartRequest(body) ? creditChartModel : isChatRequest(body) ? creditChatModel : creditModel
  // loadConfig checked that the model has a price.
  return { ...choice, price: deps.config.prices.find(price => price.model === choice.model)! }
}

/** About how many input tokens a request holds, for when OpenAI's own count never arrives. */
export function estimateInput(text: string, requestBytes: number, config: Pick<Config, 'estimateBytesPerToken' | 'estimateTokensPerImage'>): number {
  let images = 0
  let imageBytes = 0
  // Written so that it goes through the text once, however long a picture is.
  for (let from = text.indexOf('"data:image/'); from >= 0; from = text.indexOf('"data:image/', from + 1)) {
    const end = text.indexOf('"', from + 1)
    if (end < 0) break
    images++
    imageBytes += end - from
    from = end
  }
  return Math.ceil((requestBytes - imageBytes) / config.estimateBytesPerToken) + images * config.estimateTokensPerImage
}

/**
 * Throws when the input points at something outside the request: a file by id or address, or an
 * image by address. OpenAI would fetch it and count its tokens, which the size of the request says
 * nothing about, so a request cut off before OpenAI reported its usage could not be charged fairly.
 * Images sent inside the request, as data: URLs, are fine; so are references to items of earlier
 * replies (item_reference), which the app's SDK sends between the steps of one answer.
 */
function refuseOutsideContent(value: unknown, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 12) return
  if (Array.isArray(value)) { for (const item of value) refuseOutsideContent(item, depth + 1); return }
  for (const [key, item] of Object.entries(value)) {
    if (key === 'file_id' || key === 'file_url') throw new HttpError(400, 'invalid_request_error', 'Files by id or address are not available with Rolla credit.')
    if (key === 'image_url') {
      const address = typeof item === 'string' ? item : string(object(item).url)
      if (!address?.startsWith('data:')) throw new HttpError(400, 'invalid_request_error', 'Images must be sent inside the request with Rolla credit, not by address.')
    } else refuseOutsideContent(item, depth + 1)
  }
}

/**
 * POST /v1/responses for a signed-in account. Every call leaves one row in the request log,
 * however it ends.
 */
export async function proxyResponses(request: Request, account: Account, deps: ProxyDeps): Promise<Response> {
  const { config } = deps
  const log = new RequestLog(deps.db, account.id, deps.now(), {
    contentDays: config.requestContentDays, maxChars: config.requestContentMaxChars, userAgent: request.headers.get('User-Agent'), emit: deps.log
  })
  try {
    return await admitAndForward(request, account, deps, log)
  } catch (error) {
    const now = deps.now()
    const refused = error instanceof HttpError ? error : null
    await log.save({
      outcome: refused ? 'rejected' : 'server_error', http_status: refused?.status ?? 500, error_code: refused?.code ?? 'server_error',
      error_message: error instanceof Error ? error.message : String(error), total_ms: log.elapsed(now)
    }, now)
    throw error
  }
}

async function admitAndForward(request: Request, account: Account, deps: ProxyDeps, log: RequestLog): Promise<Response> {
  const { db, config } = deps
  const text = await readText(request, config.maxRequestBytes)
  const requestBytes = new TextEncoder().encode(text).length
  log.set({ request_bytes: requestBytes })
  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    body = parsed as Record<string, unknown>
  } catch { throw new HttpError(400, 'invalid_request_error', 'The request body must be a JSON object.') }
  await log.describe(body)

  // A background reply arrives later by another route, and built-in tools are billed apart from
  // tokens: neither could be charged here, so neither is allowed.
  if (body.background === true) throw new HttpError(400, 'invalid_request_error', 'Background requests are not available with Rolla credit.')
  if (Array.isArray(body.tools) && body.tools.some(tool => (tool as { type?: unknown } | null)?.type !== 'function')) throw new HttpError(400, 'invalid_request_error', 'Only function tools are available on the Rolla plan.')
  // These continue or reuse something kept in our OpenAI account. The app sends none of them, and
  // whoever knew another person's id could read what it names.
  for (const field of ['previous_response_id', 'conversation', 'prompt']) {
    if (body[field] !== undefined && body[field] !== null) throw new HttpError(400, 'invalid_request_error', `${field} is not available with Rolla credit.`)
  }
  refuseOutsideContent(body.input)
  // Credit pays for the app's questions, not for whatever anyone who read its address sends.
  if (config.onlyAppRequests) {
    const reason = notAnAppRequest(body)
    if (reason) throw new HttpError(400, 'not_a_rolla_request', `Rolla credit pays only for Rolla's own requests: ${reason}.`)
  }
  // OpenAI charges more for its faster tiers than the prices the account is charged at.
  delete body.service_tier
  const maxOutputTokens = cap(body.max_output_tokens, config.maxOutputTokens)
  body.max_output_tokens = maxOutputTokens
  // The server says which model and effort, whatever the app asked for. Other reasoning fields,
  // such as asking for a summary, are kept.
  const { model, effort, price } = creditModel(deps, body)
  body.model = model
  body.reasoning = { ...object(body.reasoning), effort }
  // Names the account to OpenAI, so that abuse it detects is held against that account rather than
  // against the server's whole OpenAI organization. The id is random and says nothing about the person.
  body.safety_identifier = account.id
  log.set({ model, effort, max_output_tokens: maxOutputTokens, markup_percent: config.markupPercent })
  log.params(body)

  const amount = (usage: TokenUsage) => { const cost = costMicros(usage, price); return { cost, charged: chargedMicros(cost, config.markupPercent) } }
  const inputEstimate = estimateInput(text, requestBytes, config)
  // The most this request could cost: what it is charged when its real usage can never be known.
  const worstCase: TokenUsage = { inputTokens: inputEstimate, cachedTokens: 0, outputTokens: maxOutputTokens }
  const reserveMicros = amount(worstCase).charged
  const admission = await admit(db, account.id, { minBalanceMicros: config.minBalanceMicros, maxConcurrent: config.maxConcurrentRequests, holdMs: config.requestHoldMs, reserveMicros }, deps.now())
  if (!admission.admitted) {
    const now = deps.now()
    const noCredit = admission.reason === 'no-credit'
    await log.save({ outcome: noCredit ? 'no_credit' : 'too_many_requests', http_status: noCredit ? 402 : 429, error_code: noCredit ? 'credits_exhausted' : 'rate_limit_exceeded', reserve_micros: reserveMicros, total_ms: log.elapsed(now) }, now)
    if (noCredit) return openaiError(402, 'credits_exhausted', 'Your free Rolla credit is used up.')
    return openaiError(429, 'rate_limit_exceeded', 'Too many requests are running at once. Wait for one to finish.', { 'Retry-After': '5' })
  }
  const { holdId } = admission
  // Written while OpenAI is asked, not before: the request does not wait for its own log.
  deps.waitUntil(log.save({ outcome: 'running', hold_id: holdId, reserve_micros: reserveMicros }, deps.now()))

  const settle = async (usage: TokenUsage, estimated: boolean, end: Ending) => {
    const { cost, charged } = amount(usage)
    const result: RequestFields = {
      outcome: end.outcome, http_status: end.httpStatus, response_id: end.responseId, response_status: end.status, incomplete_reason: end.incompleteReason,
      error_code: end.errorCode, error_message: end.errorMessage, client_left: end.clientLeft ? 1 : 0, response_text: log.replyText(end.output),
      first_output_ms: end.firstOutputAt === null ? null : log.elapsed(end.firstOutputAt),
      input_tokens: usage.inputTokens, cached_tokens: usage.cachedTokens, output_tokens: usage.outputTokens, reasoning_tokens: usage.reasoningTokens ?? null,
      estimated: estimated ? 1 : 0, cost_micros: cost, charged_micros: charged, price_json: JSON.stringify(ratesFor(usage, price))
    }
    try {
      await charge(db, account.id, { holdId, model: price.model, usage, costMicros: cost, chargedMicros: charged, responseId: end.responseId, estimated, requestId: log.id }, deps.now())
    } catch (error) {
      result.error_code = 'charge_failed'
      result.error_message = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      const now = deps.now()
      await log.save({ ...result, total_ms: log.elapsed(now) }, now)
    }
  }
  const estimateReply = (length: number): TokenUsage => ({ inputTokens: inputEstimate, cachedTokens: 0, outputTokens: Math.ceil(length / config.estimateBytesPerToken) })

  // From here the request costs money, so the work is kept alive until it has been charged, even
  // if the app hangs up before the reply is ready.
  const work = forward(request, body, deps, { holdId, settle, estimateReply, worstCase, log })
  deps.waitUntil(work.then(() => undefined, () => undefined))
  return work
}

/** How a charged reply ended, for the request log. */
interface Ending {
  /** OpenAI's status of the reply, or cut_off when its last event never arrived. */
  outcome: string
  httpStatus: number
  responseId: string | null
  status: string | null
  incompleteReason: string | null
  errorCode: string | null
  errorMessage: string | null
  output: unknown
  clientLeft: boolean
  firstOutputAt: number | null
}

interface Billing {
  holdId: string
  settle: (usage: TokenUsage, estimated: boolean, end: Ending) => Promise<void>
  estimateReply: (length: number) => TokenUsage
  worstCase: TokenUsage
  log: RequestLog
}

/** The code OpenAI gave in the body of a refusal, if it can be read. */
function upstreamErrorCode(detail: string): string | null {
  try {
    const error = (JSON.parse(detail) as { error?: { code?: unknown; type?: unknown } } | null)?.error
    return string(error?.code) ?? string(error?.type)
  } catch { return null }
}

/** Sends an admitted request to OpenAI, passes the reply on and charges for it. */
async function forward(request: Request, body: Record<string, unknown>, deps: ProxyDeps, billing: Billing): Promise<Response> {
  const { db, config } = deps
  const { holdId, settle, estimateReply, worstCase, log } = billing
  /** Records a request that cost nothing because OpenAI never answered it. */
  const unanswered = (fields: RequestFields) => { const now = deps.now(); return log.save({ ...fields, charged_micros: 0, total_ms: log.elapsed(now) }, now) }
  const asked = deps.now()
  let upstream: Response
  try {
    upstream = await deps.fetch(`${deps.openaiBaseUrl}/v1/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${deps.openaiKey}`, 'Content-Type': 'application/json', Accept: request.headers.get('Accept') ?? 'application/json' },
      body: JSON.stringify(body)
    })
  } catch (error) {
    await release(db, holdId)
    const message = error instanceof Error ? error.message : String(error)
    console.error('[proxy] OpenAI could not be reached:', message)
    await unanswered({ outcome: 'upstream_unreachable', http_status: 502, error_code: 'upstream_unreachable', error_message: message })
    return openaiError(502, 'upstream_unreachable', 'Rolla could not reach OpenAI. Try again in a moment.')
  }
  log.set({ upstream_ms: Math.max(deps.now() - asked, 0) })

  if (!upstream.ok) {
    await release(db, holdId)
    const detail = await upstream.text()
    // A refused key or an empty account here is ours, not the user's. Say the service is down
    // instead of passing on an error that would tell them to fix their own key.
    if (upstream.status === 401 || upstream.status === 403 || (upstream.status === 429 && /insufficient_quota|billing/.test(detail))) {
      console.error(`[proxy] OpenAI refused the server's own key or account (HTTP ${upstream.status}): ${detail.slice(0, 500)}`)
      await unanswered({ outcome: 'service_unavailable', http_status: 503, error_code: upstreamErrorCode(detail) ?? `openai_http_${upstream.status}`, error_message: `OpenAI answered HTTP ${upstream.status}: ${detail}` })
      return openaiError(503, 'service_unavailable', 'Rolla credit is unavailable right now. Try again later.')
    }
    await unanswered({ outcome: 'upstream_error', http_status: upstream.status, error_code: upstreamErrorCode(detail) ?? `openai_http_${upstream.status}`, error_message: detail })
    const headers: Record<string, string> = { 'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json' }
    const retryAfter = upstream.headers.get('Retry-After')
    if (retryAfter) headers['Retry-After'] = retryAfter
    return new Response(detail, { status: upstream.status, headers })
  }

  const contentType = upstream.headers.get('Content-Type') ?? 'application/json'
  if (!contentType.includes('text/event-stream') || !upstream.body) {
    const reply = await upstream.text()
    let parsed: (Record<string, unknown> & ReplyEnd) | null = null
    try { parsed = JSON.parse(reply) } catch { /* Charged by estimate below. */ }
    const usage = usageFromResponse(parsed?.usage)
    const end = replyEnd(parsed)
    await settle(usage ?? estimateReply(reply.length), !usage, {
      outcome: parsed ? end.status ?? 'completed' : 'cut_off', httpStatus: upstream.status, responseId: string(parsed?.id), status: end.status,
      incompleteReason: end.incompleteReason, errorCode: end.errorCode, errorMessage: end.errorMessage, output: parsed?.output, clientLeft: false, firstOutputAt: null
    })
    return new Response(reply, { status: upstream.status, headers: { 'Content-Type': contentType } })
  }

  // Pass the stream on piece by piece, reading the usage as it goes by. The account is charged
  // once, when the stream ends.
  const meter = new StreamMeter(deps.now)
  const reader = upstream.body.getReader()
  let settled = false
  /** True once the app has hung up: the reply is then read to its end here, for its usage. */
  let left = false
  const finish = (fallback: TokenUsage) => {
    if (settled) return
    settled = true
    meter.end()
    const end: Ending = {
      outcome: meter.status ?? 'cut_off', httpStatus: upstream.status, responseId: meter.responseId, status: meter.status, incompleteReason: meter.incompleteReason,
      errorCode: meter.errorCode, errorMessage: meter.errorMessage, output: meter.output, clientLeft: left, firstOutputAt: meter.firstDeltaAt
    }
    deps.waitUntil(settle(meter.usage ?? fallback, !meter.usage, end)
      .catch(error => console.error('[proxy] A finished request could not be charged:', error instanceof Error ? error.message : error)))
  }
  const counted = () => meter.estimate(worstCase.inputTokens)
  // After the app hangs up, OpenAI goes on writing the reply, and charges us for it. Text pieces
  // seen so far say nothing about the thinking the model did, so the reply is read on for a
  // while to get OpenAI's own count. If that takes too long, the reply is stopped and charged
  // the most it could have cost: hanging up early must never be the cheap way to ask.
  const readOn = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), config.disconnectWaitMs) })
    // The clock is checked too: a reply arriving without a pause would never let the timer run.
    const deadline = Date.now() + config.disconnectWaitMs
    try {
      for (;;) {
        const next = Date.now() >= deadline ? 'timeout' : await Promise.race([reader.read(), timeout])
        if (next === 'timeout') { void reader.cancel().catch(() => undefined); break }
        if (next.done) break
        meter.push(next.value)
      }
    } catch { /* Charged the most it could have cost, below. */ }
    finally { clearTimeout(timer) }
    finish(worstCase)
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        // The app left while this piece was on its way: readOn has the rest.
        if (left) { if (value) meter.push(value); return }
        if (done) { finish(counted()); controller.close(); return }
        meter.push(value)
        controller.enqueue(value)
      } catch (error) { if (!left) { finish(counted()); controller.error(error) } }
    },
    cancel() { left = true; deps.waitUntil(readOn()) }
  })
  return new Response(stream, { status: upstream.status, headers: { 'Content-Type': contentType, 'Cache-Control': 'no-cache' } })
}

/** GET /v1/models: the models Rolla credit uses, in OpenAI's list format. */
export function listModels(deps: Pick<ProxyDeps, 'config'>): Response {
  const ids = new Set([deps.config.creditChatModel, deps.config.creditModel, deps.config.creditChartModel].map(choice => choice.model))
  return jsonResponse({ object: 'list', data: [...ids].map(id => ({ id, object: 'model', owned_by: 'openai' })) }, 200)
}
