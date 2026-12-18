// Which AI companies' API keys Rolla works with, and a check of a pasted key's shape that needs no
// network. It catches the common mistakes before anything is sent: another company's key, a key
// cut short or pasted with a space in it, the shortened key OpenAI shows in its list, or an admin key.
// Whether the key actually works is still up to the provider: see checkApiKey in the main process.

export interface ApiProvider {
  id: 'openai'
  name: string
  /** Where to create a key, as shown to the user. */
  keysPage: string
  /** How the provider's keys begin. */
  prefix: string
}

/** The providers whose keys Rolla can use, in the order they are listed. */
export const SUPPORTED_PROVIDERS: readonly ApiProvider[] = [
  { id: 'openai', name: 'OpenAI', keysPage: 'platform.openai.com/api-keys', prefix: 'sk-' }
]

const OPENAI = SUPPORTED_PROVIDERS[0]

/** Other companies' keys, told apart by how they begin, so a pasted one gets a clear answer. */
const OTHER_PROVIDERS: ReadonlyArray<{ name: string; test: RegExp }> = [
  { name: 'Anthropic', test: /^sk-ant-/ },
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

/** OpenAI keys are sk- and 48 characters at their shortest; anything much shorter was cut off. */
const MIN_OPENAI_LENGTH = 40

/**
 * What a pasted key looks like.
 * valid: shaped like a supported provider's key. unrecognized: not like any key Rolla knows, but
 * the provider may still accept it, so it can be tested. invalid: cannot work, so it is not sent.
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

const providerList = () => SUPPORTED_PROVIDERS.map(provider => provider.name).join(', ')

/** Checks a pasted key's shape, without sending it anywhere. */
export function checkKeyFormat(raw: string): KeyFormat {
  const key = normalizeApiKey(raw)
  if (!key) return { state: 'empty' }
  const invalid = (message: string): KeyFormat => ({ state: 'invalid', key, message })

  const other = OTHER_PROVIDERS.find(provider => provider.test.test(key))
  if (other) return invalid(`This looks like an API key from ${other.name}. Rolla works with ${providerList()} keys for now.`)
  if (/\s/.test(key)) return invalid('The key has a space or line break in it. Copy it again in one piece.')
  // OpenAI's list of keys shows each one shortened, like sk-proj-…AbCd, and the full key only once.
  if (/\.\.\.|…|\*{3,}/.test(key))
    return invalid('This is the shortened key OpenAI shows in its list. It shows the full key only once, when you create it: create a new key and copy it then.')

  if (!key.startsWith(OPENAI.prefix))
    return { state: 'unrecognized', key, message: `This doesn't look like an ${OPENAI.name} key, which starts with ${OPENAI.prefix}. You can still test it.` }
  if (key.startsWith('sk-admin-'))
    return invalid('This is an OpenAI admin key, which cannot ask questions. Create a secret key on the API keys page instead.')
  if (!/^[A-Za-z0-9_-]+$/.test(key))
    return invalid('An OpenAI key has only letters, numbers, - and _. Check that it was copied in full.')
  if (key.length < MIN_OPENAI_LENGTH) return invalid('This key looks cut short. Copy it again in full.')
  return { state: 'valid', key, provider: OPENAI, message: `${OPENAI.name} key ending in ${key.slice(-4)}` }
}
