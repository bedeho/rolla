import { ANALYSIS_MODELS, DEFAULT_ANALYSIS_MODEL, REQUIRED_MODELS, TITLE_MODEL } from '../shared/models'
import type { ApiKeyCheck } from '../shared/api-key'
import { classifyOpenAIError } from '../shared/openai-failure'

type Fetch = (url: string, init: { method?: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface ApiKeyCheckOptions {
  /**
   * Also sends one tiny request to a model, to find an account with no credit left. Listing models
   * cannot show that: it works with an empty account. The request costs a small fraction of a cent,
   * so it is sent only when a key is saved or tested, or when the account was last seen out of credit.
   */
  probe?: boolean
}

/** The answer for a key whose shape shows it cannot work (see checkKeyFormat); it was not sent anywhere. */
export const formatProblem = (message: string): ApiKeyCheck => ({ ok: false, problem: 'format', message, missingModels: [] })

/** Checks that an OpenAI key works and can see every model the app uses. Sends nothing but the key, and with probe a two-word test request. */
export async function checkApiKey(key: string, fetcher: Fetch = fetch as unknown as Fetch, timeoutMs = 15_000, options: ApiKeyCheckOptions = {}): Promise<ApiKeyCheck> {
  if (!key.trim()) return { ok: false, problem: 'missing', message: 'Enter an API key first.', missingModels: [] }
  const headers = { Authorization: `Bearer ${key.trim()}` }
  let response: Awaited<ReturnType<Fetch>>
  try {
    response = await fetcher('https://api.openai.com/v1/models', { headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    return { ok: false, problem: 'unreachable', message: `Could not reach OpenAI: ${error instanceof Error ? error.message : String(error)}. Check your network connection.`, missingModels: [] }
  }
  if (response.status === 401 || response.status === 403) return { ok: false, problem: 'rejected', message: 'OpenAI rejected this key. Check that it was copied in full and has not been revoked.', missingModels: [] }
  if (response.status === 429) return { ok: false, problem: 'rate-limited', message: 'OpenAI accepted the key but is limiting how fast it can be used. Wait a minute, then test it again.', missingModels: [] }
  if (!response.ok) return { ok: false, problem: 'error', message: `OpenAI returned HTTP ${response.status}. Try again shortly.`, missingModels: [] }
  const body = await response.json().catch(() => null) as { data?: Array<{ id?: unknown }> } | null
  const available = new Set((body?.data ?? []).map(model => String(model.id)))
  const missingModels = REQUIRED_MODELS.filter(id => !available.has(id))
  const probeModel = available.has(TITLE_MODEL) ? TITLE_MODEL : REQUIRED_MODELS.find(id => available.has(id))
  if (options.probe && probeModel) {
    const problem = await probeCredit(probeModel, headers, fetcher, timeoutMs)
    if (problem) return problem
  }
  // Chat runs on the next model the account has (usableModel), so nothing fails: say that instead.
  const standIn = ANALYSIS_MODELS.find(id => available.has(id))
  if (standIn && missingModels.length === 1 && missingModels[0] === DEFAULT_ANALYSIS_MODEL) return { ok: false, problem: 'models', message: `The key works. This account cannot use ${DEFAULT_ANALYSIS_MODEL}, so chat uses ${standIn} until that model is enabled for your project.`, missingModels }
  if (missingModels.length) return { ok: false, problem: 'models', message: `The key works, but this account cannot use: ${missingModels.join(', ')}. Those features will fail until the models are enabled for your project.`, missingModels }
  return { ok: true, problem: null, message: 'The key works and every model the app uses is available.', missingModels: [] }
}

/**
 * Sends the smallest request a model accepts and reports an account that cannot pay for it.
 * Returns null when nothing is wrong, and for any failure that is not about the key or the account:
 * the probe is only there to find an empty account.
 */
async function probeCredit(model: string, headers: Record<string, string>, fetcher: Fetch, timeoutMs: number): Promise<ApiKeyCheck | null> {
  let response: Awaited<ReturnType<Fetch>>
  try {
    response = await fetcher('https://api.openai.com/v1/responses', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ model, input: 'Reply with OK.', max_output_tokens: 16, store: false })
    })
  } catch (error) {
    return { ok: false, problem: 'unreachable', message: `Could not reach OpenAI: ${error instanceof Error ? error.message : String(error)}. Check your network connection.`, missingModels: [] }
  }
  if (response.ok) return null
  const body = await response.json().catch(() => null) as { error?: unknown } | null
  const failure = classifyOpenAIError({ status: response.status, error: body?.error })
  if (failure.kind === 'no-credit') return { ok: false, problem: 'no-credit', message: 'The key works, but your OpenAI account has no credit left. Add credit to your OpenAI account, then test the key again.', missingModels: [] }
  if (failure.kind === 'key-rejected' && response.status === 401) return { ok: false, problem: 'rejected', message: 'OpenAI rejected this key. Check that it was copied in full and has not been revoked.', missingModels: [] }
  if (failure.kind === 'rate-limited') return { ok: false, problem: 'rate-limited', message: 'OpenAI accepted the key but is limiting how fast it can be used. Wait a minute, then test it again.', missingModels: [] }
  return null
}

/** A readable fallback title made from the first question. */
export function fallbackSessionTitle(prompt: string): string {
  const words = prompt.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const title = words.slice(0, 7).join(' ').replace(/[.?!,;:]+$/, '')
  return (title.length > 60 ? `${title.slice(0, 57)}…` : title) || 'New analysis'
}
