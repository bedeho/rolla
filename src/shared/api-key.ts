// Whether the OpenAI and Anthropic integrations work, and what the app may offer because of them.
// The main process checks the saved key at startup, after it is saved and after a request fails
// in a way a bad key would explain; the renderer turns features on and off from the result.
import { ANALYSIS_MODELS, CLAUDE_ANALYSIS_MODELS, CLAUDE_CREDIT_MODEL, CREDIT_MODEL, type AnalysisModel, type ClaudeAnalysisModel } from './models'
import type { CreditStatus } from './credit'
import { classifyOpenAIError } from './openai-failure'

/**
 * Why a key cannot be used, if it cannot.
 * missing: no key. format: not shaped like a key Rolla can use, so it was not sent. rejected: OpenAI refused it (401/403). no-credit: the account has no credit left.
 * rate-limited: too many requests for now. unreachable: no answer from OpenAI. error: any other
 * failed response. models: some models are not available to the account.
 */
export type ApiKeyProblem = 'missing' | 'format' | 'rejected' | 'no-credit' | 'rate-limited' | 'unreachable' | 'error' | 'models'
export interface ApiKeyCheck { ok: boolean; problem: ApiKeyProblem | null; message: string; missingModels: string[] }

/** What the main process knows about the saved key. */
export type ApiKeyStatus =
  | { state: 'missing' }
  | { state: 'checking' }
  | { state: 'checked'; check: ApiKeyCheck; checkedAt: string }

/**
 * What to do when answers cannot be paid for. set-up-access: choose how to pay (free credit is used
 * up or missing, and no key is saved). The others are about a key already chosen: give a new key,
 * add credit to the account, or check the same key again.
 */
export type ApiKeyFix = 'set-up-access' | 'replace-key' | 'add-credit' | 'check-again'
export interface ApiAvailability {
  /** True when questions, quizzes and diagrams can be offered. */
  usable: boolean
  /** What pays for answers: the user's own key, free Rolla credit, or nothing yet. */
  source: 'own-key' | 'credit' | null
  /** The analysis models the account can use; all of them while a check is running. */
  models: AnalysisModel[]
  /** Why the features are off, when they are. */
  message: string | null
  fix: ApiKeyFix | null
}

const NO_ACCESS = 'Questions, quizzes and diagrams need AI access.'
const ALL_MODELS: AnalysisModel[] = ANALYSIS_MODELS.map(model => model.id)

/**
 * What the app may offer. A saved key always pays for answers; without one, free Rolla credit does
 * until it is used up.
 */
export function apiAvailability(status: ApiKeyStatus, credit: CreditStatus = { state: 'off' }): ApiAvailability {
  if (status.state === 'missing') return creditAvailability(credit)
  // While a saved key is being checked, assume it still works: the check takes a moment, and a
  // request sent meanwhile reports its own error.
  if (status.state === 'checking') return { source: 'own-key', usable: true, models: ALL_MODELS, message: null, fix: null }
  const { check } = status
  if (check.ok) return { source: 'own-key', usable: true, models: ALL_MODELS, message: null, fix: null }
  switch (check.problem) {
    case 'models': {
      const models = ALL_MODELS.filter(id => !check.missingModels.includes(id))
      return models.length
        ? { source: 'own-key', usable: true, models, message: null, fix: null }
        : { source: 'own-key', usable: false, models: [], message: `Your OpenAI account cannot use the models Rolla needs (${check.missingModels.join(', ')}). Enable them for your project, or use another key.`, fix: 'replace-key' }
    }
    case 'rejected': return { source: 'own-key', usable: false, models: [], message: 'OpenAI rejected your saved API key. It may have been revoked. Add a new key to ask questions.', fix: 'replace-key' }
    case 'no-credit': return { source: 'own-key', usable: false, models: [], message: 'Your OpenAI account has no credit left. Add credit to your OpenAI account to keep asking questions.', fix: 'add-credit' }
    case 'rate-limited': return { source: 'own-key', usable: false, models: [], message: 'OpenAI is limiting how fast your account can send requests. Wait a minute, then check again.', fix: 'check-again' }
    case 'unreachable': return { source: 'own-key', usable: false, models: [], message: 'Rolla could not reach OpenAI. Check your internet connection, then check again.', fix: 'check-again' }
    case 'missing': return { source: 'own-key', usable: false, models: [], message: NO_ACCESS, fix: 'set-up-access' }
    default: return { source: 'own-key', usable: false, models: [], message: `${check.message} Check again in a moment.`, fix: 'check-again' }
  }
}


/** What free credit allows for one provider: the one model it pays for there, or why it cannot be used. */
function creditFor<Model>(credit: CreditStatus, model: Model, addKey: string): { source: 'credit' | null; usable: boolean; models: Model[]; message: string | null; fix: ApiKeyFix | null } {
  switch (credit.state) {
    case 'off': return { source: null, usable: false, models: [], message: addKey, fix: 'set-up-access' }
    // Free credit runs on the one model the server sets; choosing another needs the user's own key.
    // Assume the credit is there while the server is first asked: a request sent meanwhile reports its own error.
    case 'starting': return { source: 'credit', usable: true, models: [model], message: null, fix: null }
    case 'unreachable': return { source: 'credit', usable: false, models: [], message: `${credit.message} Or use your own API key.`, fix: 'check-again' }
    case 'sign-in-required': return { source: 'credit', usable: false, models: [], message: `${credit.message} Or choose another way to ask questions.`, fix: 'set-up-access' }
    case 'ready':
      if (credit.account.usable) return { source: 'credit', usable: true, models: [model], message: null, fix: null }
      return credit.account.grantedMicros > 0
        ? { source: 'credit', usable: false, models: [], message: 'Your free credit is used up. Choose how to keep asking questions.', fix: 'set-up-access' }
        : { source: 'credit', usable: false, models: [], message: 'Free credit is not available on this Mac right now. Choose another way to ask questions.', fix: 'set-up-access' }
  }
}

function creditAvailability(credit: CreditStatus): ApiAvailability {
  return creditFor<AnalysisModel>(credit, CREDIT_MODEL, NO_ACCESS)
}

export interface ClaudeAvailability {
  /** True when Claude models can be picked for analysis chat. */
  usable: boolean
  /** What pays for Claude: the user's own Anthropic key, free Rolla credit, or nothing yet. */
  source: 'own-key' | 'credit' | null
  /** The Claude models the account can use; all of them while a check is running. */
  models: ClaudeAnalysisModel[]
  /** Why Claude is off, when it is: a saved key that does not work, or credit that cannot pay. Null when there is neither a key nor a Rolla server. */
  message: string | null
}

const ALL_CLAUDE_MODELS: ClaudeAnalysisModel[] = CLAUDE_ANALYSIS_MODELS.map(model => model.id)

/**
 * What Claude models the app may offer. A saved Anthropic key pays for all of them; without one,
 * free Rolla credit pays for the one the server sets, as it does for OpenAI.
 */
export function claudeAvailability(status: ApiKeyStatus, credit: CreditStatus = { state: 'off' }): ClaudeAvailability {
  if (status.state === 'missing') {
    const { source, usable, models, message } = creditFor<ClaudeAnalysisModel>(credit, CLAUDE_CREDIT_MODEL, '')
    return { source, usable, models, message: message || null }
  }
  const own = (usable: boolean, models: ClaudeAnalysisModel[], message: string | null): ClaudeAvailability => ({ source: 'own-key', usable, models, message })
  if (status.state === 'checking') return own(true, ALL_CLAUDE_MODELS, null)
  const { check } = status
  if (check.ok) return own(true, ALL_CLAUDE_MODELS, null)
  switch (check.problem) {
    case 'models': {
      const models = ALL_CLAUDE_MODELS.filter(id => !check.missingModels.includes(id))
      return models.length
        ? own(true, models, null)
        : own(false, [], `Your Anthropic account cannot use the Claude models Rolla needs (${check.missingModels.join(', ')}).`)
    }
    case 'rejected': return own(false, [], 'Anthropic rejected your saved API key. It may have been revoked. Add a new key to use Claude.')
    case 'no-credit': return own(false, [], 'Your Anthropic account has no credit left. Add credit in the Anthropic Console to keep using Claude.')
    case 'rate-limited': return own(false, [], 'Anthropic is limiting how fast your account can send requests. Wait a minute, then check again.')
    case 'unreachable': return own(false, [], 'Rolla could not reach Anthropic. Check your internet connection, then check again.')
    default: return own(false, [], `${check.message} Check again in a moment.`)
  }
}

/** The preferred model if the account can use it, else the first one it can, else the preferred one. */
export function usableModel(preferred: AnalysisModel, availability: ApiAvailability): AnalysisModel {
  return availability.models.includes(preferred) ? preferred : availability.models[0] ?? preferred
}

/** Whether a failed OpenAI request could mean the key, the account or the connection no longer works. */
export function suggestsKeyProblem(error: unknown): boolean {
  const { kind } = classifyOpenAIError(error)
  return kind !== 'other' && kind !== 'service-error' && kind !== 'credit-used-up'
}
