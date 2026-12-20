// A check of a pasted OpenAI key's shape that needs no network. It catches the common mistakes
// before anything is sent: another company's key, a key cut short or pasted with a space in it,
// the shortened key OpenAI shows in its list, or an admin key. Whether the key actually works is
// still up to OpenAI: see checkApiKey in the main process.

/** Where to create a key, as shown to the user. */
export const OPENAI_KEYS_PAGE = 'platform.openai.com/api-keys'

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

/** OpenAI keys are sk- and 48 characters at their shortest. Anything much shorter was cut off. */
const MIN_LENGTH = 40

/**
 * What a pasted key looks like.
 * valid: shaped like an OpenAI key. unrecognized: not like any key Rolla knows, but OpenAI may
 * still accept it, so it can be tested. invalid: cannot work, so it is not sent.
 */
export type KeyFormat =
  | { state: 'empty' }
  | { state: 'valid'; key: string; message: string }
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

/** Checks a pasted key's shape without sending it anywhere. */
export function checkKeyFormat(raw: string): KeyFormat {
  const key = normalizeApiKey(raw)
  if (!key) return { state: 'empty' }
  const invalid = (message: string): KeyFormat => ({ state: 'invalid', key, message })

  const other = OTHER_PROVIDERS.find(provider => provider.test.test(key))
  if (other) return invalid(`This looks like an API key from ${other.name}. Rolla works with OpenAI keys.`)
  if (/\s/.test(key)) return invalid('The key has a space or line break in it. Copy it again in one piece.')
  // OpenAI lists each key shortened, like sk-proj-…AbCd, and shows the full key only once.
  if (/\.\.\.|…|\*{3,}/.test(key))
    return invalid('This is the shortened key shown in the list of keys. The full key is shown only once, when it is created: create a new key and copy it then.')

  if (!key.startsWith('sk-'))
    return { state: 'unrecognized', key, message: "This doesn't look like an OpenAI key. OpenAI keys start with sk-. You can still test it." }
  if (key.startsWith('sk-admin-'))
    return invalid('This is an OpenAI admin key, which cannot ask questions. Create a secret key on the API keys page instead.')
  if (!/^[A-Za-z0-9_-]+$/.test(key))
    return invalid('OpenAI keys have only letters, numbers, - and _. Check that it was copied in full.')
  if (key.length < MIN_LENGTH) return invalid('This key looks cut short. Copy it again in full.')
  return { state: 'valid', key, message: `OpenAI key ending in ${key.slice(-4)}, for chat, quizzes and diagrams` }
}

/**
 * The key to send, or why it cannot be sent: for the main process, which checks a key again before
 * saving or testing it, whatever the window has already checked. A key Rolla does not recognize is
 * sent anyway, in case OpenAI has a new format.
 */
export function keyFor(raw: string): { key: string } | { problem: string } | null {
  const format = checkKeyFormat(raw)
  if (format.state === 'empty') return null
  if (format.state === 'invalid') return { problem: format.message }
  return { key: format.key }
}
