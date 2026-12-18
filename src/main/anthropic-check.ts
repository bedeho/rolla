import { CLAUDE_REQUIRED_MODELS, CLAUDE_TITLE_MODEL } from '../shared/models'
import type { ApiKeyCheck } from '../shared/api-key'
import { classifyOpenAIError } from '../shared/openai-failure'

type Fetch = (url: string, init: { method?: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

const API = 'https://api.anthropic.com/v1'
const unreachable = (error: unknown): ApiKeyCheck => ({ ok: false, problem: 'unreachable', message: `Could not reach Anthropic: ${error instanceof Error ? error.message : String(error)}. Check your network connection.`, missingModels: [] })
const REJECTED: ApiKeyCheck = { ok: false, problem: 'rejected', message: 'Anthropic rejected this key. Check that it was copied in full and has not been revoked.', missingModels: [] }
const RATE_LIMITED: ApiKeyCheck = { ok: false, problem: 'rate-limited', message: 'Anthropic accepted the key but is limiting how fast it can be used. Wait a minute, then test it again.', missingModels: [] }

/**
 * Checks that an Anthropic key works and can see every Claude model the app uses. Listing models
 * costs nothing. With probe it also sends a tiny request to the cheapest Claude model, the only way
 * to find an account with no credit: Anthropic lists models for an empty account too.
 */
export async function checkAnthropicKey(key: string, fetcher: Fetch = fetch as unknown as Fetch, timeoutMs = 15_000, options: { probe?: boolean } = {}): Promise<ApiKeyCheck> {
  if (!key.trim()) return { ok: false, problem: 'missing', message: 'Enter an API key first.', missingModels: [] }
  const headers = { 'x-api-key': key.trim(), 'anthropic-version': '2023-06-01' }
  let response: Awaited<ReturnType<Fetch>>
  try {
    response = await fetcher(`${API}/models?limit=1000`, { headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    return unreachable(error)
  }
  if (response.status === 401 || response.status === 403) return REJECTED
  if (response.status === 429) return RATE_LIMITED
  if (!response.ok) return { ok: false, problem: 'error', message: `Anthropic returned HTTP ${response.status}. Try again shortly.`, missingModels: [] }
  const body = await response.json().catch(() => null) as { data?: Array<{ id?: unknown }> } | null
  const available = new Set((body?.data ?? []).map(model => String(model.id)))
  const missingModels = CLAUDE_REQUIRED_MODELS.filter(id => !available.has(id))
  const probeModel = available.has(CLAUDE_TITLE_MODEL) ? CLAUDE_TITLE_MODEL : CLAUDE_REQUIRED_MODELS.find(id => available.has(id))
  if (options.probe && probeModel) {
    const problem = await probeCredit(probeModel, headers, fetcher, timeoutMs)
    if (problem) return problem
  }
  if (missingModels.length) return { ok: false, problem: 'models', message: `The key works, but this account cannot use: ${missingModels.join(', ')}. Pick another Claude model in the chat.`, missingModels }
  return { ok: true, problem: null, message: 'The key works and every Claude model the app uses is available.', missingModels: [] }
}

/** Sends the smallest request a model accepts, and reports only an account that cannot pay for it or a refused key. */
async function probeCredit(model: string, headers: Record<string, string>, fetcher: Fetch, timeoutMs: number): Promise<ApiKeyCheck | null> {
  let response: Awaited<ReturnType<Fetch>>
  try {
    response = await fetcher(`${API}/messages`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'Reply with OK.' }] })
    })
  } catch (error) {
    return unreachable(error)
  }
  if (response.ok) return null
  const body = await response.json().catch(() => null) as { error?: unknown } | null
  const failure = classifyOpenAIError({ status: response.status, error: body?.error }, Date.now(), 'anthropic')
  if (failure.kind === 'no-credit') return { ok: false, problem: 'no-credit', message: 'The key works, but your Anthropic account has no credit left. Add credit in the Anthropic Console, then test the key again.', missingModels: [] }
  if (failure.kind === 'key-rejected' && response.status === 401) return REJECTED
  if (failure.kind === 'rate-limited') return RATE_LIMITED
  return null
}
