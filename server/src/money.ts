// What a request costs. Prices are micro-dollars per million tokens, so tokens × price ÷ 1,000,000
// is the cost in micro-dollars.

/** One rate card: what each kind of token costs. */
export interface Rates {
  input_micros_per_mtok: number
  cached_input_micros_per_mtok: number
  /** Writing the prompt cache. Anthropic charges for it; OpenAI does not, so it costs what input does there. */
  cache_write_micros_per_mtok: number
  output_micros_per_mtok: number
}

export interface ModelPrice extends Rates {
  model: string
  /**
   * A second rate card for long prompts, as Anthropic has for Claude Haiku: a request whose input
   * (fresh, cached and cache writes together) is above `above_tokens` is charged at these rates.
   */
  long_prompt?: Rates & { above_tokens: number }
}

export interface TokenUsage {
  /** All input tokens: fresh, read from the cache and written to it. */
  inputTokens: number
  /** The part of inputTokens read from the provider's cache, charged at the lower cached price. */
  cachedTokens: number
  /** The part of inputTokens written to the cache, which Anthropic charges extra for. Always 0 for OpenAI. */
  cacheWriteTokens: number
  /** Includes reasoning tokens, which both providers charge as output. */
  outputTokens: number
}

/** What the provider charges us for the request, in micro-dollars, rounded up. */
export function costMicros(usage: TokenUsage, price: ModelPrice): number {
  const rates = price.long_prompt && usage.inputTokens > price.long_prompt.above_tokens ? price.long_prompt : price
  const input = Math.max(usage.inputTokens, 0)
  const cached = Math.min(Math.max(usage.cachedTokens, 0), input)
  const written = Math.min(Math.max(usage.cacheWriteTokens, 0), input - cached)
  const fresh = input - cached - written
  const total = fresh * rates.input_micros_per_mtok + cached * rates.cached_input_micros_per_mtok + written * rates.cache_write_micros_per_mtok + Math.max(usage.outputTokens, 0) * rates.output_micros_per_mtok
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
  const value = usage as { input_tokens?: unknown; output_tokens?: unknown; input_tokens_details?: { cached_tokens?: unknown } }
  const inputTokens = count(value.input_tokens)
  const outputTokens = count(value.output_tokens)
  if (inputTokens === null || outputTokens === null) return null
  return { inputTokens, outputTokens, cachedTokens: count(value.input_tokens_details?.cached_tokens) ?? 0, cacheWriteTokens: 0 }
}

/**
 * Reads the token counts from the usage object of an Anthropic Messages API reply. Anthropic counts
 * fresh input, cache reads and cache writes apart; here inputTokens is their sum.
 */
export function usageFromMessage(usage: unknown): TokenUsage | null {
  if (!usage || typeof usage !== 'object') return null
  const value = usage as { input_tokens?: unknown; output_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown }
  const fresh = count(value.input_tokens)
  const outputTokens = count(value.output_tokens)
  if (fresh === null || outputTokens === null) return null
  const cachedTokens = count(value.cache_read_input_tokens) ?? 0
  const cacheWriteTokens = count(value.cache_creation_input_tokens) ?? 0
  return { inputTokens: fresh + cachedTokens + cacheWriteTokens, cachedTokens, cacheWriteTokens, outputTokens }
}
