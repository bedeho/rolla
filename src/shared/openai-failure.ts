// Sorts a failed OpenAI or Anthropic request into the few kinds the app treats differently: whether to retry,
// what to tell the user, and what fixes it. OpenAI uses HTTP 429 both for "slow down" and for
// "this account has no credit", so the status alone is not enough: the error code decides.

/**
 * no-credit: the OpenAI account has run out of credit or has no billing set up. Retrying cannot help.
 * credit-used-up: the free Rolla credit is used up, for either provider. Retrying cannot help.
 * key-rejected: OpenAI refused the key (revoked, mistyped, or not allowed).
 * rate-limited: too many requests for now; the same request works after a wait.
 * model-unavailable: the account cannot use the model that was asked for.
 * unreachable: no answer from OpenAI (offline, DNS, timeout).
 * service-error: OpenAI answered with a server error.
 * other: anything else, such as a request OpenAI found invalid or an error of the app's own.
 */
export type OpenAIFailureKind = 'no-credit' | 'credit-used-up' | 'key-rejected' | 'rate-limited' | 'model-unavailable' | 'unreachable' | 'service-error' | 'other'

export interface OpenAIFailure {
  kind: OpenAIFailureKind
  /** What to show the user. For "other" this is the error's own message. */
  message: string
  /** How long OpenAI asked the app to wait before trying again, when it said. */
  retryAfterMs: number | null
}

/** Where a user adds credit to their OpenAI account. */
export const OPENAI_BILLING_URL = 'https://platform.openai.com/settings/organization/billing/overview'

type Loose = Record<string, unknown>
const record = (value: unknown): Loose => value && typeof value === 'object' ? value as Loose : {}
const text = (value: unknown): string => typeof value === 'string' ? value : ''

function header(headers: unknown, name: string): string | null {
  if (!headers || typeof headers !== 'object') return null
  const get = (headers as { get?: unknown }).get
  if (typeof get === 'function') { const value = get.call(headers, name); return typeof value === 'string' ? value : null }
  const value = (headers as Loose)[name]
  return typeof value === 'string' ? value : null
}

/** Reads Retry-After (seconds or a date) or OpenAI's retry-after-ms. */
function retryAfter(headers: unknown, now: number): number | null {
  const ms = Number(header(headers, 'retry-after-ms'))
  if (Number.isFinite(ms) && ms > 0) return ms
  const raw = header(headers, 'retry-after')
  if (!raw) return null
  const seconds = Number(raw)
  if (Number.isFinite(seconds)) return seconds > 0 ? seconds * 1000 : null
  const date = Date.parse(raw)
  return Number.isFinite(date) && date > now ? date - now : null
}

const NO_CREDIT_CODES = new Set(['insufficient_quota', 'billing_hard_limit_reached', 'billing_not_active'])
const NO_CREDIT_TEXT = /insufficient_quota|exceeded your current quota|billing hard limit|billing_not_active|account is not active|credit balance is too low/
// The last alternative is Anthropic's 404 for an unknown model: `not_found_error` with the message `model: claude-…`.
const MODEL_TEXT = /model_not_found|does not exist or you do not have access|does not have access to model|model: claude-/
const KEY_TEXT = /incorrect api key|invalid api key|invalid_api_key/
const RATE_TEXT = /rate limit|rate_limit_exceeded|too many requests/
const CONNECTION_TEXT = /api.?connection|connection.?error|connection.?timeout|network|fetch failed|timeout|timed out|econnreset|econnrefused|enotfound|eai_again|socket hang up/

/** Whose API a request went to: the user's OpenAI key or Rolla credit, or the user's Anthropic key. */
export type FailureProvider = 'openai' | 'anthropic'

type NamedKind = Exclude<OpenAIFailureKind, 'other' | 'service-error'>
const MESSAGES: Record<FailureProvider, Record<NamedKind, string>> = {
  openai: {
    'no-credit': 'Your OpenAI account has no credit left. Add credit to your OpenAI account, then try again.',
    'credit-used-up': 'Your free Rolla credit is used up. Click Free credit in the top bar to choose how to keep going.',
    'key-rejected': 'OpenAI rejected your API key. It may have been revoked. Add a new key, then try again.',
    'rate-limited': 'OpenAI is limiting how fast your account can send requests. Wait a minute, then try again.',
    'model-unavailable': 'Your OpenAI account cannot use the model this needs. Pick another model, or enable the model for your OpenAI project.',
    unreachable: 'Rolla could not reach OpenAI. Check your internet connection, then try again.'
  },
  anthropic: {
    'no-credit': 'Your Anthropic account has no credit left. Add credit in the Anthropic Console, then try again.',
    // Rolla credit pays for Claude Haiku too, so this can happen for Claude as well.
    'credit-used-up': 'Your free Rolla credit is used up. Click Free credit in the top bar to choose how to keep going.',
    'key-rejected': 'Anthropic rejected your API key. It may have been revoked. Add a new key, then try again.',
    'rate-limited': 'Anthropic is limiting how fast your account can send requests. Wait a minute, then try again.',
    'model-unavailable': 'Your Anthropic account cannot use this Claude model. Pick another model.',
    unreachable: 'Rolla could not reach Anthropic. Check your internet connection, then try again.'
  }
}
const SERVICE_NAMES: Record<FailureProvider, string> = { openai: 'OpenAI', anthropic: 'Anthropic' }

/**
 * Sorts an error thrown by the OpenAI SDK or the AI SDK, or one shaped like them, into a kind with a
 * message for the user. The kind does not depend on the provider; the message names it.
 */
export function classifyOpenAIError(error: unknown, now: number = Date.now(), provider: FailureProvider = 'openai'): OpenAIFailure {
  const value = record(error)
  // The OpenAI SDK puts the error body on `error`; the AI SDK's APICallError puts it on `data`.
  const body = record(value.error ?? record(value.data).error)
  const cause = record(value.cause)
  const status = Number(value.status ?? value.statusCode)
  const code = (text(value.code) || text(body.code) || text(value.type) || text(body.type)).toLowerCase()
  const own = text(value.message) || (typeof error === 'string' ? error : '')
  const all = `${text(value.name)} ${own} ${text(body.message)} ${text(cause.name)} ${text(cause.message)} ${code}`.toLowerCase()
  const wait = retryAfter(value.headers ?? value.responseHeaders, now)
  const failure = (kind: NamedKind): OpenAIFailure => ({ kind, message: MESSAGES[provider][kind], retryAfterMs: kind === 'rate-limited' ? wait : null })

  if (code === 'credits_exhausted' || status === 402) return failure('credit-used-up')
  if (NO_CREDIT_CODES.has(code) || NO_CREDIT_TEXT.test(all)) return failure('no-credit')
  if (code === 'model_not_found' || MODEL_TEXT.test(all)) return failure('model-unavailable')
  if (status === 401 || status === 403 || code === 'invalid_api_key' || KEY_TEXT.test(all)) return failure('key-rejected')
  if (status === 429 || code === 'rate_limit_exceeded' || RATE_TEXT.test(all)) return failure('rate-limited')
  if (status === 408 || status === 409 || status >= 500) return { kind: 'service-error', message: status === 529 ? 'Anthropic is overloaded right now (HTTP 529). Try again in a moment.' : `${SERVICE_NAMES[provider]} had a problem answering (HTTP ${status}). Try again in a moment.`, retryAfterMs: wait }
  // A response with any other status reached OpenAI, so it is not a connection failure whatever its text says.
  if (!Number.isFinite(status) && CONNECTION_TEXT.test(all)) return failure('unreachable')
  return { kind: 'other', message: own || String(error), retryAfterMs: null }
}

/** Whether the same request may succeed if it is simply sent again. */
export function isRetryableFailure(failure: OpenAIFailure): boolean {
  return failure.kind === 'rate-limited' || failure.kind === 'unreachable' || failure.kind === 'service-error'
}
