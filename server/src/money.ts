// What a request costs. Prices are micro-dollars per million tokens, so tokens × price ÷ 1,000,000
// is the cost in micro-dollars.

export interface ModelPrice {
  model: string
  input_micros_per_mtok: number
  cached_input_micros_per_mtok: number
  output_micros_per_mtok: number
}

export interface TokenUsage {
  inputTokens: number
  /** The part of inputTokens OpenAI read from its cache, charged at the lower cached price. */
  cachedTokens: number
  /** Includes reasoning tokens, which OpenAI charges as output. */
  outputTokens: number
}

/** What OpenAI charges us for the request, in micro-dollars, rounded up. */
export function costMicros(usage: TokenUsage, price: ModelPrice): number {
  const cached = Math.min(Math.max(usage.cachedTokens, 0), usage.inputTokens)
  const fresh = Math.max(usage.inputTokens - cached, 0)
  const total = fresh * price.input_micros_per_mtok + cached * price.cached_input_micros_per_mtok + Math.max(usage.outputTokens, 0) * price.output_micros_per_mtok
  return Math.ceil(total / 1_000_000)
}

/** What the account is charged: the cost plus the markup, rounded up. */
export function chargedMicros(cost: number, markupPercent: number): number {
  // Whole hundredths of a percent keep the sum exact: 7640 × 1.25 must not become 9550.000000001.
  return Math.ceil(cost * (10_000 + Math.round(Math.max(markupPercent, 0) * 100)) / 10_000)
}

/** Reads the token counts from the usage object of an OpenAI Responses API reply. */
export function usageFromResponse(usage: unknown): TokenUsage | null {
  if (!usage || typeof usage !== 'object') return null
  const value = usage as { input_tokens?: unknown; output_tokens?: unknown; input_tokens_details?: { cached_tokens?: unknown } }
  const inputTokens = Number(value.input_tokens)
  const outputTokens = Number(value.output_tokens)
  if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) return null
  const cachedTokens = Number(value.input_tokens_details?.cached_tokens)
  return { inputTokens, outputTokens, cachedTokens: Number.isFinite(cachedTokens) ? cachedTokens : 0 }
}
