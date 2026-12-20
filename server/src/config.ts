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
  /** How long a running request holds its place if it never finishes. */
  requestHoldMs: number
  /** Request bytes counted as one input token when the provider's own count never arrives. */
  estimateBytesPerToken: number
  /** Times one network address may start a session, per hour. */
  startsPerIpPerHour: number
  /** Accounts from one network address that may ask for the paid plan, per day. */
  planInterestPerIpPerDay: number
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
  /** A session's "last used" time is written at most this often. */
  sessionTouchMs: number
  /** What the provider charges for each model the server may call. */
  prices: ModelPrice[]
  /**
   * The model and effort every credit request to each provider runs with. The server sets both
   * itself and ignores what the app asks for, so a modified app cannot pick a dearer model or more
   * thinking. Each model has a price in `prices`.
   */
  creditModels: Record<Provider, CreditModel>
}

export type Provider = 'openai' | 'anthropic'
/** Which provider serves a model. Claude models are Anthropic's; every other model is OpenAI's. */
export const providerOf = (model: string): Provider => model.startsWith('claude-') ? 'anthropic' : 'openai'

export interface CreditModel { model: string; effort: string }

/** The effort levels each provider accepts: OpenAI's reasoning.effort and Anthropic's output_config.effort. */
export const EFFORTS: Record<Provider, readonly string[]> = {
  openai: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  anthropic: ['low', 'medium', 'high', 'xhigh', 'max']
}

/** The environment variables read by loadConfig. */
export const CONFIG_VARIABLES = [
  'FREE_CREDIT_USD', 'FREE_CREDIT_PER_IP_PER_DAY', 'FREE_CREDIT_DAILY_BUDGET_USD', 'LOW_CREDIT_PERCENT', 'MARKUP_PERCENT',
  'MIN_BALANCE_USD', 'MAX_CONCURRENT_REQUESTS', 'MAX_OUTPUT_TOKENS', 'MAX_REQUEST_BYTES', 'REQUEST_HOLD_SECONDS',
  'ESTIMATE_BYTES_PER_TOKEN', 'STARTS_PER_IP_PER_HOUR', 'PLAN_INTEREST_PER_IP_PER_DAY', 'FEEDBACK_PER_IP_PER_DAY', 'FEEDBACK_MAX_CHARS',
  'EMAIL_CODE_MINUTES', 'EMAIL_CODE_ATTEMPTS', 'EMAIL_CODES_PER_ADDRESS_PER_HOUR', 'EMAIL_CODES_PER_IP_PER_HOUR', 'SESSION_TOUCH_SECONDS', 'MODEL_PRICES_USD_PER_MTOK',
  'CREDIT_MODELS'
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
    estimateBytesPerToken: number('ESTIMATE_BYTES_PER_TOKEN', { min: 1 }),
    startsPerIpPerHour: number('STARTS_PER_IP_PER_HOUR', { min: 1, whole: true }),
    planInterestPerIpPerDay: number('PLAN_INTEREST_PER_IP_PER_DAY', { min: 1, whole: true }),
    feedbackPerIpPerDay: number('FEEDBACK_PER_IP_PER_DAY', { min: 1, whole: true }),
    feedbackMaxChars: number('FEEDBACK_MAX_CHARS', { min: 1, whole: true }),
    emailCodeMs: number('EMAIL_CODE_MINUTES', { min: 1 }) * 60_000,
    emailCodeAttempts: number('EMAIL_CODE_ATTEMPTS', { min: 1, whole: true }),
    emailCodesPerAddressPerHour: number('EMAIL_CODES_PER_ADDRESS_PER_HOUR', { min: 1, whole: true }),
    emailCodesPerIpPerHour: number('EMAIL_CODES_PER_IP_PER_HOUR', { min: 1, whole: true }),
    sessionTouchMs: number('SESSION_TOUCH_SECONDS', { min: 1 }) * 1000,
    prices: priced,
    creditModels: creditModels(env.CREDIT_MODELS, priced, problems)
  }
  if (problems.length) throw new Error(`The server's settings are not valid: ${problems.join('; ')}.`)
  return config
}

/**
 * Reads {"model": {"input": 2, "cachedInput": 0.2, "output": 12}}: US dollars per million tokens.
 * Two more fields are optional: "cacheWrite", the price of writing the prompt cache (Anthropic
 * charges for it; it defaults to the input price), and "longPrompt", a second rate card with its
 * own "aboveTokens", for prompts longer than that.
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
    const input = micros('input')
    return { input_micros_per_mtok: input, cached_input_micros_per_mtok: micros('cachedInput'), cache_write_micros_per_mtok: price.cacheWrite === undefined ? input : micros('cacheWrite'), output_micros_per_mtok: micros('output') }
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

/**
 * Reads {"openai": {"model": "gpt-5.6-luna", "effort": "low"}, "anthropic": {...}}: the model and
 * effort for each provider. Each model must belong to that provider and have a price.
 */
function creditModels(raw: unknown, priced: ModelPrice[], problems: string[]): Record<Provider, CreditModel> {
  const empty = { openai: { model: '', effort: '' }, anthropic: { model: '', effort: '' } }
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw) } catch { problems.push('CREDIT_MODELS is not valid JSON'); return empty }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { problems.push('CREDIT_MODELS is missing or not an object'); return empty }
  const table = parsed as Record<string, unknown>
  const unknown = Object.keys(table).filter(name => name !== 'openai' && name !== 'anthropic')
  if (unknown.length) problems.push(`CREDIT_MODELS: ${unknown.join(', ')} is not a provider (use openai and anthropic)`)
  const read = (provider: Provider): CreditModel => {
    const entry = (table[provider] && typeof table[provider] === 'object' ? table[provider] : {}) as Record<string, unknown>
    const model = typeof entry.model === 'string' ? entry.model : ''
    const effort = typeof entry.effort === 'string' ? entry.effort : ''
    if (!model) problems.push(`CREDIT_MODELS: ${provider}.model is missing`)
    else if (providerOf(model) !== provider) problems.push(`CREDIT_MODELS: ${provider}.model ${model} is not a ${provider} model`)
    else if (!priced.some(price => price.model === model)) problems.push(`CREDIT_MODELS: ${provider}.model ${model} has no price in MODEL_PRICES_USD_PER_MTOK`)
    if (!EFFORTS[provider].includes(effort)) problems.push(`CREDIT_MODELS: ${provider}.effort must be one of ${EFFORTS[provider].join(', ')}`)
    return { model, effort }
  }
  return { openai: read('openai'), anthropic: read('anthropic') }
}
