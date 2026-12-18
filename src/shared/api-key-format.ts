// Which AI companies' API keys Rolla works with, and a check of a pasted key's shape that needs no
// network. It tells which company a key is for, so one field takes either, and catches the common
// mistakes before anything is sent: another company's key, a key cut short or pasted with a space
// in it, the shortened key OpenAI shows in its list, an admin key, or a Claude subscription token.
// Whether the key actually works is still up to the provider: see checkApiKey and checkAnthropicKey
// in the main process.

export type ProviderId = 'openai' | 'anthropic'

export interface ApiProvider {
  id: ProviderId
  /** The company, as it names itself. */
  name: string
  /** The models people know it by, where that differs from the company's name. */
  models: string | null
  /** What its key pays for in Rolla. */
  covers: string
  /** Where to create a key, as shown to the user. */
  keysPage: string
}

const OPENAI: ApiProvider = { id: 'openai', name: 'OpenAI', models: null, covers: 'chat, quizzes and diagrams', keysPage: 'platform.openai.com/api-keys' }
const ANTHROPIC: ApiProvider = { id: 'anthropic', name: 'Anthropic', models: 'Claude', covers: 'chat with Claude', keysPage: 'console.anthropic.com/settings/keys' }

/** The providers whose keys Rolla can use, in the order they are listed. */
export const SUPPORTED_PROVIDERS: readonly ApiProvider[] = [OPENAI, ANTHROPIC]

/** How a provider is named to the user: "Anthropic (Claude)". */
export const providerLabel = (provider: ApiProvider): string => provider.models ? `${provider.name} (${provider.models})` : provider.name

/** Other companies' keys, told apart by how they begin, so a pasted one gets a clear answer. */
const OTHER_PROVIDERS: ReadonlyArray<{ name: string; test: RegExp }> = [
  { name: 'OpenRouter', test: /^sk-or-/ },
  { name: 'Google', test: /^AIza/ },
  { name: 'Groq', test: /^gsk_/ },
  { name: 'xAI', test: /^xai-/ },
  { name: 'Perplexity', test: /^pplx-/ },
  { name: 'Hugging Face', test: /^hf_/ },
  { name: 'Replicate', test: /^r8_/ },
  // DeepSeek keys are sk- and 32 hex digits; no OpenAI key is that short.
  { name: 'DeepSeek', test: /^sk-[0-9a-f]{32}$/ }
]

/** OpenAI keys are sk- and 48 characters at their shortest; Anthropic keys run past 100. Anything much shorter was cut off. */
const MIN_LENGTH: Record<ProviderId, number> = { openai: 40, anthropic: 60 }

/**
 * What a pasted key looks like.
 * valid: shaped like a supported provider's key, and which one. unrecognized: not like any key
 * Rolla knows, but OpenAI may still accept it, so it can be tested as an OpenAI key. invalid:
 * cannot work, so it is not sent.
 */
export type KeyFormat =
  | { state: 'empty' }
  | { state: 'valid'; key: string; provider: ApiProvider; message: string }
  | { state: 'unrecognized'; key: string; message: string }
  | { state: 'invalid'; key: string; message: string }

/**
 * The key without what often comes with it when copied: spaces and line breaks around it, quotes,
 * a "Bearer " prefix, or the whole line from a .env file (OPENAI_API_KEY=sk-…).
 */
export function normalizeApiKey(raw: string): string {
  let key = raw.trim()
  key = key.replace(/^export\s+/, '').replace(/^[A-Za-z_][A-Za-z0-9_]*\s*[=:]\s*/, '').trim()
  key = key.replace(/^(['"`])(.*)\1$/s, '$2').trim()
  key = key.replace(/^Bearer\s+/i, '').trim()
  return key
}

const providerNames = () => SUPPORTED_PROVIDERS.map(provider => provider.name).join(' and ')

/** Checks a pasted key's shape, and which provider it is for, without sending it anywhere. */
export function checkKeyFormat(raw: string): KeyFormat {
  const key = normalizeApiKey(raw)
  if (!key) return { state: 'empty' }
  const invalid = (message: string): KeyFormat => ({ state: 'invalid', key, message })

  const other = OTHER_PROVIDERS.find(provider => provider.test.test(key))
  if (other) return invalid(`This looks like an API key from ${other.name}. Rolla works with ${providerNames()} keys.`)
  if (/\s/.test(key)) return invalid('The key has a space or line break in it. Copy it again in one piece.')
  // Both companies list each key shortened, like sk-proj-…AbCd, and show the full key only once.
  if (/\.\.\.|…|\*{3,}/.test(key))
    return invalid('This is the shortened key shown in the list of keys. The full key is shown only once, when it is created: create a new key and copy it then.')

  let provider: ApiProvider
  if (key.startsWith('sk-ant-')) {
    provider = ANTHROPIC
    if (key.startsWith('sk-ant-admin'))
      return invalid('This is an Anthropic admin key, which cannot ask questions. Create an API key on the API keys page instead.')
    if (key.startsWith('sk-ant-oat'))
      return invalid('This is a sign-in token for a Claude subscription, which other apps cannot use. Create an API key at console.anthropic.com instead.')
  } else if (key.startsWith('sk-')) {
    provider = OPENAI
    if (key.startsWith('sk-admin-'))
      return invalid('This is an OpenAI admin key, which cannot ask questions. Create a secret key on the API keys page instead.')
  } else {
    return { state: 'unrecognized', key, message: `This doesn't look like a key from ${providerNames()}. OpenAI keys start with sk-, Anthropic keys with sk-ant-. You can still test it as an OpenAI key.` }
  }
  if (!/^[A-Za-z0-9_-]+$/.test(key))
    return invalid(`${provider.name} keys have only letters, numbers, - and _. Check that it was copied in full.`)
  if (key.length < MIN_LENGTH[provider.id]) return invalid('This key looks cut short. Copy it again in full.')
  return { state: 'valid', key, provider, message: `${providerLabel(provider)} key ending in ${key.slice(-4)}, for ${provider.covers}` }
}

/**
 * The key to send for `provider`, or why it cannot be sent: for the main process, which checks a
 * key again before saving or testing it, whatever the window has already checked.
 */
export function keyFor(provider: ProviderId, raw: string): { key: string } | { problem: string } | null {
  const format = checkKeyFormat(raw)
  if (format.state === 'empty') return null
  if (format.state === 'invalid') return { problem: format.message }
  if (format.state === 'unrecognized') return provider === 'openai' ? { key: format.key } : { problem: 'Anthropic keys start with sk-ant-. Check that it was copied in full.' }
  if (format.provider.id !== provider)
    return { problem: `This is an ${format.provider.name} key, not an ${SUPPORTED_PROVIDERS.find(item => item.id === provider)!.name} key.` }
  return { key: format.key }
}
