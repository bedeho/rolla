import { classifyOpenAIError, isRetryableFailure } from '../shared/openai-failure'

const MAX_ATTEMPTS = 5
const INITIAL_BACKOFF_MS = 500
/** A wait OpenAI asks for beyond this is reported to the user instead of sat through. */
const MAX_WAIT_MS = 60_000

/**
 * Retries only errors that can plausibly succeed without changing the request. An account with no
 * credit also answers 429, and is not retried: only adding credit fixes it.
 */
export function isRetryableOpenAIError(error: unknown): boolean {
  return isRetryableFailure(classifyOpenAIError(error))
}

export async function runWithOpenAIRetry<T>(
  operation: () => Promise<T>,
  onRetry?: (attempt: number, delayMs: number) => void,
  sleep: (delayMs: number) => Promise<void> = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)),
): Promise<T> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      const failure = classifyOpenAIError(error)
      if (attempt === MAX_ATTEMPTS || !isRetryableFailure(failure)) throw error
      // Wait at least as long as OpenAI asked: retrying sooner only fails again.
      const delayMs = Math.max(INITIAL_BACKOFF_MS * 2 ** (attempt - 1), failure.retryAfterMs ?? 0)
      if (delayMs > MAX_WAIT_MS) throw error
      onRetry?.(attempt, delayMs)
      await sleep(delayMs)
    }
  }
  throw new Error('OpenAI request retry loop ended unexpectedly.')
}
