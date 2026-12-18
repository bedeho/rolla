import { REQUIRED_MODELS } from '../shared/models'
import type { ApiKeyCheck } from '../shared/api-key'

type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** Checks that an OpenAI key works and can see every model the app uses. Sends nothing but the key. */
export async function checkApiKey(key: string, fetcher: Fetch = fetch as unknown as Fetch, timeoutMs = 15_000): Promise<ApiKeyCheck> {
  if (!key.trim()) return { ok: false, problem: 'missing', message: 'Enter an API key first.', missingModels: [] }
  let response: Awaited<ReturnType<Fetch>>
  try {
    response = await fetcher('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key.trim()}` }, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    return { ok: false, problem: 'unreachable', message: `Could not reach OpenAI: ${error instanceof Error ? error.message : String(error)}. Check your network connection.`, missingModels: [] }
  }
  if (response.status === 401 || response.status === 403) return { ok: false, problem: 'rejected', message: 'OpenAI rejected this key. Check that it was copied in full and has not been revoked.', missingModels: [] }
  if (response.status === 429) return { ok: false, problem: 'limited', message: 'OpenAI accepted the key but is rate limiting it, or the account has no credit left.', missingModels: [] }
  if (!response.ok) return { ok: false, problem: 'error', message: `OpenAI returned HTTP ${response.status}. Try again shortly.`, missingModels: [] }
  const body = await response.json().catch(() => null) as { data?: Array<{ id?: unknown }> } | null
  const available = new Set((body?.data ?? []).map(model => String(model.id)))
  const missingModels = REQUIRED_MODELS.filter(id => !available.has(id))
  if (missingModels.length) return { ok: false, problem: 'models', message: `The key works, but this account cannot use: ${missingModels.join(', ')}. Those features will fail until the models are enabled for your project.`, missingModels }
  return { ok: true, problem: null, message: 'The key works and every model the app uses is available.', missingModels: [] }
}

/** A readable fallback title made from the first question. */
export function fallbackSessionTitle(prompt: string): string {
  const words = prompt.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const title = words.slice(0, 7).join(' ').replace(/[.?!,;:]+$/, '')
  return (title.length > 60 ? `${title.slice(0, 57)}…` : title) || 'New analysis'
}
