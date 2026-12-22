import type { JSONValue } from 'ai'
import type { ReasoningEffort } from '../shared/types'

/** OpenAI settings for one request: how hard the model thinks. OpenAI caches the prompt by itself. */
export function providerOptions(effort: ReasoningEffort): Record<string, { [key: string]: JSONValue }> {
  return { openai: { reasoningEffort: effort } }
}
