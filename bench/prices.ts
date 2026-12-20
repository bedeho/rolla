// What each model costs, in US dollars per million tokens, for the benchmark's spend meter.
//
// OpenAI prices are the Standard tier from https://developers.openai.com/api/docs/pricing as read
// on 19 December 2026. For these models a request with more than 272,000 input tokens (cached
// included) is charged the Long rates for all of its input and output. A model missing here cannot
// be benchmarked live: the meter refuses it, because it could not keep to the budget.

export interface Rates { input: number; cachedInput: number; output: number }
export interface ModelPrice extends Rates { long?: Rates & { aboveTokens: number } }

export const PRICES: Record<string, ModelPrice> = {
  'gpt-5.6-terra': { input: 2.0, cachedInput: 0.2, output: 12.0, long: { aboveTokens: 272_000, input: 4.0, cachedInput: 0.4, output: 18.0 } },
  'gpt-5.6-luna': { input: 0.2, cachedInput: 0.02, output: 1.2, long: { aboveTokens: 272_000, input: 0.4, cachedInput: 0.04, output: 1.8 } },
  'gpt-6.1-terra': { input: 1.0, cachedInput: 0.05, output: 5.0, long: { aboveTokens: 272_000, input: 2.0, cachedInput: 0.1, output: 7.5 } },
  'gpt-6-luna': { input: 0.1, cachedInput: 0.01, output: 0.5, long: { aboveTokens: 272_000, input: 0.2, cachedInput: 0.02, output: 0.75 } },
}

/** Token counts of one request, as OpenAI reported them. */
export interface RequestUsage {
  /** Every input token, cached ones included. */
  inputTokens: number
  cachedTokens: number
  /** Output tokens, reasoning included. */
  outputTokens: number
}

/** What one request cost, in dollars. */
export function requestCost(usage: RequestUsage, price: ModelPrice): number {
  const rates = price.long && usage.inputTokens > price.long.aboveTokens ? price.long : price
  const uncached = Math.max(0, usage.inputTokens - usage.cachedTokens)
  const perToken = (perMillion: number) => perMillion / 1_000_000
  return uncached * perToken(rates.input)
    + usage.cachedTokens * perToken(rates.cachedInput)
    + usage.outputTokens * perToken(rates.output)
}
