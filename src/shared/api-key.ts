// Whether the OpenAI integration works, and what the app may offer because of it.
// The main process checks the saved key at startup, after it is saved and after a request fails
// in a way a bad key would explain; the renderer turns features on and off from the result.
import { ANALYSIS_MODELS, type AnalysisModel } from './models'

/**
 * Why a key cannot be used, if it cannot.
 * missing: no key. rejected: OpenAI refused it (401/403). limited: rate limited or out of credit (429).
 * unreachable: no answer from OpenAI. error: any other failed response. models: some models are not
 * available to the account.
 */
export type ApiKeyProblem = 'missing' | 'rejected' | 'limited' | 'unreachable' | 'error' | 'models'
export interface ApiKeyCheck { ok: boolean; problem: ApiKeyProblem | null; message: string; missingModels: string[] }

/** What the main process knows about the saved key. */
export type ApiKeyStatus =
  | { state: 'missing' }
  | { state: 'checking' }
  | { state: 'checked'; check: ApiKeyCheck; checkedAt: string }

/** What to do about a key that cannot be used: give a new key, or check the same one again. */
export type ApiKeyFix = 'add-key' | 'replace-key' | 'check-again'
export interface ApiAvailability {
  /** True when questions, quizzes and diagrams can be offered. */
  usable: boolean
  /** The analysis models the account can use; all of them while a check is running. */
  models: AnalysisModel[]
  /** Why the features are off, when they are. */
  message: string | null
  fix: ApiKeyFix | null
}

const ALL_MODELS: AnalysisModel[] = ANALYSIS_MODELS.map(model => model.id)

export function apiAvailability(status: ApiKeyStatus): ApiAvailability {
  if (status.state === 'missing') return { usable: false, models: [], message: 'Add your OpenAI API key to ask questions, make quizzes and draw diagrams.', fix: 'add-key' }
  // While a saved key is being checked, assume it still works: the check takes a moment, and a
  // request sent meanwhile reports its own error.
  if (status.state === 'checking') return { usable: true, models: ALL_MODELS, message: null, fix: null }
  const { check } = status
  if (check.ok) return { usable: true, models: ALL_MODELS, message: null, fix: null }
  switch (check.problem) {
    case 'models': {
      const models = ALL_MODELS.filter(id => !check.missingModels.includes(id))
      return models.length
        ? { usable: true, models, message: null, fix: null }
        : { usable: false, models: [], message: `Your OpenAI account cannot use the models Rolla needs (${check.missingModels.join(', ')}). Enable them for your project, or use another key.`, fix: 'replace-key' }
    }
    case 'rejected': return { usable: false, models: [], message: 'OpenAI rejected your saved API key. It may have been revoked. Add a new key to ask questions.', fix: 'replace-key' }
    case 'limited': return { usable: false, models: [], message: 'OpenAI is rate limiting your API key, or the account has no credit left. Add credit or wait a moment, then check again.', fix: 'check-again' }
    case 'unreachable': return { usable: false, models: [], message: 'Rolla could not reach OpenAI. Check your internet connection, then check again.', fix: 'check-again' }
    case 'missing': return { usable: false, models: [], message: 'Add your OpenAI API key to ask questions, make quizzes and draw diagrams.', fix: 'add-key' }
    default: return { usable: false, models: [], message: `${check.message} Check again in a moment.`, fix: 'check-again' }
  }
}

/** The preferred model if the account can use it, else the first one it can, else the preferred one. */
export function usableModel(preferred: AnalysisModel, availability: ApiAvailability): AnalysisModel {
  return availability.models.includes(preferred) ? preferred : availability.models[0] ?? preferred
}

/** Whether a failed OpenAI request could mean the key or the connection no longer works. */
export function suggestsKeyProblem(error: unknown): boolean {
  const value = error && typeof error === 'object' ? error as { status?: unknown; statusCode?: unknown; message?: unknown; cause?: unknown } : {}
  const status = Number(value.status ?? value.statusCode)
  if ([401, 403, 404, 429].includes(status)) return true
  const cause = value.cause && typeof value.cause === 'object' ? value.cause as { message?: unknown } : {}
  const text = `${String(value.message ?? error ?? '')} ${String(cause.message ?? '')}`.toLowerCase()
  return /incorrect api key|invalid api key|invalid_api_key|insufficient_quota|exceeded your current quota|rate limit|model_not_found|does not exist or you do not have access|connection error|fetch failed|enotfound|eai_again|econnrefused|network/.test(text)
}
