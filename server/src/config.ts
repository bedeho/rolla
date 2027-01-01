// Every number that tunes the server comes from an environment variable (wrangler.toml [vars], or
// the Cloudflare dashboard). None has a default in code: a missing or malformed one stops the
// server with a message naming it, so a typo cannot silently change what people are charged.
import type { ModelPrice, Rates } from './money'

export interface Config {
  /** Free credit a new account starts with, in micro-dollars (1 USD = 1,000,000). */
  freeCreditMicros: number
  /** New accounts from one network address that get free credit, per day. */
  freeCreditPerIpPerDay: number
  /** The most free credit handed out in any 24 hours, across everyone. */
  freeCreditDailyBudgetMicros: number
  /** At or below this share of the credit given, the app warns that it is running low. */
  lowCreditPercent: number
  /** Added on top of the provider's price when an account is charged, in percent. */
  markupPercent: number
  /** A request is refused when less than this is left. */
  minBalanceMicros: number
  /** Requests one account may have running at once. */
  maxConcurrentRequests: number
  /** The most output tokens one request may ask for. Larger requests are cut down to this. */
  maxOutputTokens: number
  /** The largest request body accepted. */
  maxRequestBytes: number
  /** The largest body accepted by the small requests: signing in, the account, feedback. */
  maxFormBytes: number
  /** How long a running request holds its place if it never finishes. */
  requestHoldMs: number
  /** How long the server keeps reading OpenAI's reply after the app hangs up, to learn what the request cost. */
  disconnectWaitMs: number
  /** Request bytes counted as one input token when the provider's own count never arrives. */
  estimateBytesPerToken: number
  /** Input tokens counted for each picture in the request then. */
  estimateTokensPerImage: number
  /** Accounts from one network address that may ask for the paid plan, per day. */
  planInterestPerIpPerDay: number
  /** All the feedback accepted in a day, from everyone. Each one is an email to the owner. */
  feedbackPerDay: number
  /** All the sign-in codes emailed in a day, to everyone. */
  emailCodesPerDay: number
  /** A session not used for this long stops working. */
  sessionIdleMs: number
  /** Feedback one network address may send, per day. */
  feedbackPerIpPerDay: number
  /** The longest feedback accepted, in characters. */
  feedbackMaxChars: number
  /** How long an emailed sign-in code works. */
  emailCodeMs: number
  /** Wrong tries a sign-in code allows before it stops working. */
  emailCodeAttempts: number
  /** Sign-in codes one email address may be sent, per hour. */
  emailCodesPerAddressPerHour: number
  /** Sign-in codes one network address may ask for, per hour. */
  emailCodesPerIpPerHour: number
  /** And per day, so that one network cannot use up the codes of everyone. */
  emailCodesPerIpPerDay: number
  /** A session's "last used" time is written at most this often. */
  sessionTouchMs: number
  /** Days the request log keeps what people asked and what was answered. 0 keeps no text at all. */
  requestContentDays: number
  /** The longest text the request log keeps in one field, in characters. */
  requestContentMaxChars: number
  /** This server's own address, for the links in the owner's emails. */
  serverUrl: string
  /** The address the check after a deploy signs in with (checkCode in sign-in.ts). Empty: there is no such check. */
  checkEmail: string
  /** Computers whose shared use is recorded in a day, across everyone. */
  sharedUsePerDay: number
  /** Days a shared day is kept. */
  sharedUseKeptDays: number
  /**
   * True: credit pays only for requests the app makes (app-requests.ts). False turns the check off,
   * for when a released app is refused by mistake, until its prompt or tool is listed.
   */
  onlyAppRequests: boolean
  /** What the provider charges for each model the server may call. */
  prices: ModelPrice[]
  /**
   * The model and effort credit requests run with, except the chat's and flow charts'. The server
   * sets both itself and ignores what the app asks for, so a modified app cannot pick a dearer model
   * or more thinking. The model has a price in `prices`.
   */
  creditModel: CreditModel
  /** The same for the chat. */
  creditChatModel: CreditModel
  /** The same for the flow chart of an instructional. */
  creditChartModel: CreditModel
}

export interface CreditModel { model: string; effort: string }

/** The effort levels OpenAI's reasoning.effort accepts. */
export const EFFORTS: readonly string[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']

/** The environment variables read by loadConfig. */
export const CONFIG_VARIABLES = [
  'FREE_CREDIT_USD', 'FREE_CREDIT_PER_IP_PER_DAY', 'FREE_CREDIT_DAILY_BUDGET_USD', 'LOW_CREDIT_PERCENT', 'MARKUP_PERCENT',
  'MIN_BALANCE_USD', 'MAX_CONCURRENT_REQUESTS', 'MAX_OUTPUT_TOKENS', 'MAX_REQUEST_BYTES', 'REQUEST_HOLD_SECONDS', 'DISCONNECT_WAIT_SECONDS',
  'ESTIMATE_BYTES_PER_TOKEN', 'ESTIMATE_TOKENS_PER_IMAGE', 'PLAN_INTEREST_PER_IP_PER_DAY', 'FEEDBACK_PER_IP_PER_DAY', 'FEEDBACK_MAX_CHARS',
  'EMAIL_CODE_MINUTES', 'EMAIL_CODE_ATTEMPTS', 'EMAIL_CODES_PER_ADDRESS_PER_HOUR', 'EMAIL_CODES_PER_IP_PER_HOUR', 'EMAIL_CODES_PER_IP_PER_DAY', 'SESSION_TOUCH_SECONDS',
  'MAX_FORM_BYTES', 'FEEDBACK_PER_DAY', 'EMAIL_CODES_PER_DAY', 'SESSION_IDLE_DAYS', 'MODEL_PRICES_USD_PER_MTOK',
  'CREDIT_MODEL', 'CREDIT_CHAT_MODEL', 'CREDIT_CHART_MODEL', 'REQUEST_CONTENT_DAYS', 'REQUEST_CONTENT_MAX_CHARS', 'ONLY_APP_REQUESTS',
  'SERVER_URL', 'CHECK_EMAIL', 'SHARED_USE_PER_DAY', 'SHARED_USE_KEPT_DAYS'
] as const

export type ConfigEnv = Partial<Record<(typeof CONFIG_VARIABLES)[number], unknown>>

const MICROS_PER_USD = 1_000_000

/** Reads and checks every setting. Throws one error listing everything that is missing or wrong. */
export function loadConfig(env: ConfigEnv): Config {
  const problems: string[] = []
  const number = (name: (typeof CONFIG_VARIABLES)[number], check: { min: number; whole?: boolean }): number => {
    const raw = env[name]
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
    if (!Number.isFinite(value)) { problems.push(`${name} is missing or not a number`); return 0 }
    if (value < check.min) problems.push(`${name} must be at least ${check.min}`)
    if (check.whole && !Number.isInteger(value)) problems.push(`${name} must be a whole number`)
    return value
  }
  const flag = (name: (typeof CONFIG_VARIABLES)[number]): boolean => {
    const raw = env[name]
    if (raw === true || raw === 'true') return true
    if (raw === false || raw === 'false') return false
    problems.push(`${name} must be true or false`)
    return false
  }
  const address = (name: (typeof CONFIG_VARIABLES)[number]): string => {
    const raw = env[name]
    if (typeof raw === 'string' && /^https?:\/\/[^/\s]+$/.test(raw)) return raw
    problems.push(`${name} must be an address without a path, such as https://example.com`)
    return ''
  }
  const optionalEmail = (name: (typeof CONFIG_VARIABLES)[number]): string => {
    const raw = env[name]
    if (raw === '' || (typeof raw === 'string' && /^[^\s@A-Z]+@[^\s@A-Z]+$/.test(raw))) return raw
    problems.push(`${name} must be an email address in lower case, or empty`)
    return ''
  }
  const usd = (name: (typeof CONFIG_VARIABLES)[number]) => Math.round(number(name, { min: 0 }) * MICROS_PER_USD)

  const priced = prices(env.MODEL_PRICES_USD_PER_MTOK, problems)
  const config: Config = {
    freeCreditMicros: usd('FREE_CREDIT_USD'),
    freeCreditPerIpPerDay: number('FREE_CREDIT_PER_IP_PER_DAY', { min: 0, whole: true }),
    freeCreditDailyBudgetMicros: usd('FREE_CREDIT_DAILY_BUDGET_USD'),
    lowCreditPercent: number('LOW_CREDIT_PERCENT', { min: 0 }),
    markupPercent: number('MARKUP_PERCENT', { min: 0 }),
    minBalanceMicros: usd('MIN_BALANCE_USD'),
    maxConcurrentRequests: number('MAX_CONCURRENT_REQUESTS', { min: 1, whole: true }),
    maxOutputTokens: number('MAX_OUTPUT_TOKENS', { min: 16, whole: true }),
    maxRequestBytes: number('MAX_REQUEST_BYTES', { min: 1, whole: true }),
    requestHoldMs: number('REQUEST_HOLD_SECONDS', { min: 1 }) * 1000,
    disconnectWaitMs: number('DISCONNECT_WAIT_SECONDS', { min: 0 }) * 1000,
    estimateBytesPerToken: number('ESTIMATE_BYTES_PER_TOKEN', { min: 1 }),
    estimateTokensPerImage: number('ESTIMATE_TOKENS_PER_IMAGE', { min: 1, whole: true }),
    planInterestPerIpPerDay: number('PLAN_INTEREST_PER_IP_PER_DAY', { min: 1, whole: true }),
    feedbackPerIpPerDay: number('FEEDBACK_PER_IP_PER_DAY', { min: 1, whole: true }),
    feedbackMaxChars: number('FEEDBACK_MAX_CHARS', { min: 1, whole: true }),
    emailCodeMs: number('EMAIL_CODE_MINUTES', { min: 1 }) * 60_000,
    emailCodeAttempts: number('EMAIL_CODE_ATTEMPTS', { min: 1, whole: true }),
    emailCodesPerAddressPerHour: number('EMAIL_CODES_PER_ADDRESS_PER_HOUR', { min: 1, whole: true }),
    emailCodesPerIpPerHour: number('EMAIL_CODES_PER_IP_PER_HOUR', { min: 1, whole: true }),
    emailCodesPerIpPerDay: number('EMAIL_CODES_PER_IP_PER_DAY', { min: 1, whole: true }),
    maxFormBytes: number('MAX_FORM_BYTES', { min: 1, whole: true }),
    feedbackPerDay: number('FEEDBACK_PER_DAY', { min: 1, whole: true }),
    emailCodesPerDay: number('EMAIL_CODES_PER_DAY', { min: 1, whole: true }),
    sessionIdleMs: number('SESSION_IDLE_DAYS', { min: 1 }) * 86_400_000,
    sessionTouchMs: number('SESSION_TOUCH_SECONDS', { min: 1 }) * 1000,
    requestContentDays: number('REQUEST_CONTENT_DAYS', { min: 0 }),
    requestContentMaxChars: number('REQUEST_CONTENT_MAX_CHARS', { min: 1, whole: true }),
    onlyAppRequests: flag('ONLY_APP_REQUESTS'),
    serverUrl: address('SERVER_URL'),
    checkEmail: optionalEmail('CHECK_EMAIL'),
    sharedUsePerDay: number('SHARED_USE_PER_DAY', { min: 1, whole: true }),
    sharedUseKeptDays: number('SHARED_USE_KEPT_DAYS', { min: 1, whole: true }),
    prices: priced,
    creditModel: creditModel('CREDIT_MODEL', env.CREDIT_MODEL, priced, problems),
    creditChatModel: creditModel('CREDIT_CHAT_MODEL', env.CREDIT_CHAT_MODEL, priced, problems),
    creditChartModel: creditModel('CREDIT_CHART_MODEL', env.CREDIT_CHART_MODEL, priced, problems)
  }
  if (problems.length) throw new Error(`The server's settings are not valid: ${problems.join('; ')}.`)
  return config
}

/**
 * Reads {"model": {"input": 2, "cachedInput": 0.2, "output": 12}}: US dollars per million tokens.
 * Two more fields are optional: "cacheWrite", for input written to the provider's cache, and
 * "longPrompt", a second rate card with its own "aboveTokens", for prompts longer than that.
 */
function prices(raw: unknown, problems: string[]): ModelPrice[] {
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw) } catch { problems.push('MODEL_PRICES_USD_PER_MTOK is not valid JSON'); return [] }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.keys(parsed).length) { problems.push('MODEL_PRICES_USD_PER_MTOK must name at least one model'); return [] }
  const rates = (name: string, value: unknown): Rates => {
    const price = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
    const micros = (field: string) => {
      const amount = Number(price[field])
      if (typeof price[field] !== 'number' || !Number.isFinite(amount) || amount < 0) problems.push(`MODEL_PRICES_USD_PER_MTOK: ${name}.${field} must be a number of dollars`)
      return Math.round(amount * MICROS_PER_USD)
    }
    return { input_micros_per_mtok: micros('input'), cached_input_micros_per_mtok: micros('cachedInput'), output_micros_per_mtok: micros('output'), ...(price.cacheWrite === undefined ? {} : { cache_write_micros_per_mtok: micros('cacheWrite') }) }
  }
  return Object.entries(parsed as Record<string, unknown>).map(([model, value]): ModelPrice => {
    const price: ModelPrice = { model, ...rates(model, value) }
    const long = (value && typeof value === 'object' ? (value as Record<string, unknown>).longPrompt : undefined) as Record<string, unknown> | undefined
    if (long !== undefined) {
      const above = Number(long?.aboveTokens)
      if (typeof long?.aboveTokens !== 'number' || !Number.isInteger(above) || above < 1) problems.push(`MODEL_PRICES_USD_PER_MTOK: ${model}.longPrompt.aboveTokens must be a whole number of tokens`)
      price.long_prompt = { above_tokens: above, ...rates(`${model}.longPrompt`, long) }
    }
    return price
  }).sort((a, b) => a.model.localeCompare(b.model))
}

/** Reads {"model": "gpt-5.6-luna", "effort": "low"}. The model must have a price. */
function creditModel(name: 'CREDIT_MODEL' | 'CREDIT_CHAT_MODEL' | 'CREDIT_CHART_MODEL', raw: unknown, priced: ModelPrice[], problems: string[]): CreditModel {
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw) } catch { problems.push(`${name} is not valid JSON`); return { model: '', effort: '' } }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { problems.push(`${name} is missing or not an object`); return { model: '', effort: '' } }
  const entry = parsed as Record<string, unknown>
  const model = typeof entry.model === 'string' ? entry.model : ''
  const effort = typeof entry.effort === 'string' ? entry.effort : ''
  if (!model) problems.push(`${name}: model is missing`)
  else if (!priced.some(price => price.model === model)) problems.push(`${name}: ${model} has no price in MODEL_PRICES_USD_PER_MTOK`)
  if (!EFFORTS.includes(effort)) problems.push(`${name}: effort must be one of ${EFFORTS.join(', ')}`)
  return { model, effort }
}
