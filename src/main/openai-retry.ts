const MAX_ATTEMPTS = 5
const INITIAL_BACKOFF_MS = 500

type ErrorLike = { name?: unknown; message?: unknown; status?: unknown; statusCode?: unknown; cause?: unknown }

const asRecord = (value: unknown): ErrorLike => value && typeof value === 'object' ? value as ErrorLike : {}

/** Retries only errors that can plausibly succeed without changing the request. */
export function isRetryableOpenAIError(error: unknown): boolean {
  const value = asRecord(error)
  const status = Number(value.status ?? value.statusCode)
  if ([408, 409, 429].includes(status) || status >= 500) return true
  const cause = asRecord(value.cause)
  const text = `${String(value.name ?? '')} ${String(value.message ?? '')} ${String(cause.name ?? '')} ${String(cause.message ?? '')}`.toLowerCase()
  return /api.?connection|connection.?error|connection.?timeout|network|fetch failed|timeout|timed out|econnreset|econnrefused|enotfound|eai_again|socket hang up/.test(text)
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
      if (attempt === MAX_ATTEMPTS || !isRetryableOpenAIError(error)) throw error
      const delayMs = INITIAL_BACKOFF_MS * 2 ** (attempt - 1)
      onRetry?.(attempt, delayMs)
      await sleep(delayMs)
    }
  }
  throw new Error('OpenAI request retry loop ended unexpectedly.')
}
