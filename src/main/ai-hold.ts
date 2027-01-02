// What stands in the way of AI work in the background, and whether it passes by itself: shared by the
// making of chapters (chapter-maker.ts) and of flow charts (chart-maker.ts).
import type { ApiAvailability } from '../shared/api-key'
import type { ChapterPause } from '../shared/chapter-maker'
import { classifyOpenAIError, isRetryableFailure } from '../shared/openai-failure'
import { SERVER_UNREACHABLE } from './openai-access'

/** Without a pause it is tried again by itself. Without a message the pause's own words are used. */
export type AiHold = { pause: ChapterPause; message?: string } | { pause: null; message: string }

/** Why work stands still when nothing can pay for it. */
export function holdWithout({ source, fix, message }: ApiAvailability): AiHold {
  if (fix === 'check-again') return { pause: null, message: message ?? 'The AI can’t be reached.' }
  if (fix === 'add-credit') return { pause: 'own-credit' }
  if (source === 'credit') return { pause: 'credit', message: message && !/used up/.test(message) ? message : undefined }
  return { pause: 'access', message: fix === 'replace-key' && message ? message : undefined }
}

/** The same after a request that failed; null when the request, and not the access, is to blame. `message` is what the person is told. */
export function holdAfter(error: unknown, message: string): AiHold | null {
  const failure = classifyOpenAIError(error)
  if (serverCode(error) === 'not_a_rolla_request') return { pause: 'refused' }
  if (failure.kind === 'credit-used-up') return { pause: 'credit' }
  if (failure.kind === 'no-credit') return { pause: 'own-credit' }
  if (failure.kind === 'key-rejected' || failure.kind === 'model-unavailable') return { pause: 'access', message }
  if (isRetryableFailure(failure) || message === SERVER_UNREACHABLE) return { pause: null, message }
  return null
}

/** The request itself was refused: sending the same again would be too. */
export function refusedForGood(error: unknown): boolean {
  return classifyOpenAIError(error).kind === 'other' && answered(error)
}

/** Whether a failed request got an error for an answer. Without one it may have been read, and paid for, all the same. */
export function answered(error: unknown): boolean {
  const { status, statusCode } = (error ?? {}) as { status?: unknown; statusCode?: unknown }
  return typeof (status ?? statusCode) === 'number'
}

/** The code in an error reply of the Rolla server, wherever the SDK puts it. */
function serverCode(error: unknown): string | null {
  const { data, error: body } = (error ?? {}) as { data?: { error?: { code?: unknown } }; error?: { code?: unknown } }
  const code = body?.code ?? data?.error?.code
  return typeof code === 'string' ? code : null
}
