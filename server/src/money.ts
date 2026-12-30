// What a request costs. Prices are micro-dollars per million tokens, so tokens × price ÷ 1,000,000
// is the cost in micro-dollars.

/** One rate card: what each kind of token costs. */
export interface Rates {
  input_micros_per_mtok: number
  cached_input_micros_per_mtok: number
  output_micros_per_mtok: number
  /** Input the provider charges extra to keep in its cache; as other input when missing. */
  cache_write_micros_per_mtok?: number
}

export interface ModelPrice extends Rates {
  model: string
  /**
   * A second rate card for long prompts, as OpenAI has for some models: a request whose input
   * (fresh and cached together) is above `above_tokens` is charged at these rates.
   */
  long_prompt?: Rates & { above_tokens: number }
}

export interface TokenUsage {
  /** All input tokens: fresh, written to the cache and read from it. */
  inputTokens: number
  /** The part of inputTokens read from the provider's cache, charged at the lower cached price. */
  cachedTokens: number
  /** The part of inputTokens written to the provider's cache, when it says. */
  cacheWriteTokens?: number
  /** Includes reasoning tokens, which OpenAI charges as output. */
  outputTokens: number
  /** The part of outputTokens spent thinking, when OpenAI says. It changes no price. */
  reasoningTokens?: number
}

/** The rate card a request is charged at: the long-prompt one when its input is long enough. */
export function ratesFor(usage: TokenUsage, price: ModelPrice): Rates & { longPrompt: boolean } {
  const long = price.long_prompt && usage.inputTokens > price.long_prompt.above_tokens ? price.long_prompt : null
  const { input_micros_per_mtok, cached_input_micros_per_mtok, output_micros_per_mtok, cache_write_micros_per_mtok } = long ?? price
  return { input_micros_per_mtok, cached_input_micros_per_mtok, output_micros_per_mtok, ...(cache_write_micros_per_mtok === undefined ? {} : { cache_write_micros_per_mtok }), longPrompt: long !== null }
}

/** What the provider charges us for the request, in micro-dollars, rounded up. */
export function costMicros(usage: TokenUsage, price: ModelPrice): number {
  const rates = ratesFor(usage, price)
  const input = Math.max(usage.inputTokens, 0)
  const cached = Math.min(Math.max(usage.cachedTokens, 0), input)
  const written = Math.min(Math.max(usage.cacheWriteTokens ?? 0, 0), input - cached)
  const fresh = input - cached - written
  const total = fresh * rates.input_micros_per_mtok + written * (rates.cache_write_micros_per_mtok ?? rates.input_micros_per_mtok) + cached * rates.cached_input_micros_per_mtok + Math.max(usage.outputTokens, 0) * rates.output_micros_per_mtok
  return Math.ceil(total / 1_000_000)
}

/** What the account is charged: the cost plus the markup, rounded up. */
export function chargedMicros(cost: number, markupPercent: number): number {
  // Whole hundredths of a percent keep the sum exact: 7640 × 1.25 must not become 9550.000000001.
  return Math.ceil(cost * (10_000 + Math.round(Math.max(markupPercent, 0) * 100)) / 10_000)
}

const count = (value: unknown): number | null => { const number = Number(value); return value !== undefined && value !== null && Number.isFinite(number) ? number : null }

/** Reads the token counts from the usage object of an OpenAI Responses API reply. */
export function usageFromResponse(usage: unknown): TokenUsage | null {
  if (!usage || typeof usage !== 'object') return null
  const value = usage as { input_tokens?: unknown; output_tokens?: unknown; input_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown }; output_tokens_details?: { reasoning_tokens?: unknown } }
  const inputTokens = count(value.input_tokens)
  const outputTokens = count(value.output_tokens)
  if (inputTokens === null || outputTokens === null) return null
  const reasoningTokens = count(value.output_tokens_details?.reasoning_tokens)
  const cacheWriteTokens = count(value.input_tokens_details?.cache_write_tokens)
  return { inputTokens, outputTokens, cachedTokens: count(value.input_tokens_details?.cached_tokens) ?? 0, ...(cacheWriteTokens ? { cacheWriteTokens } : {}), ...(reasoningTokens === null ? {} : { reasoningTokens }) }
}

