// What a crash report must not carry: anything that identifies the person, their drives or their keys.
// Kept apart from crash-reports.ts, which needs Electron, so the rules can be tested on their own.

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
// OpenAI (sk-, sk-proj-) and Anthropic (sk-ant-) keys, and any bearer token in a header or message.
const API_KEY = /\bsk-[A-Za-z0-9_-]{16,}/g
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
// External drives are often named after their owner. Names can hold spaces, so a name runs to the
// next slash, quote or line end. The %2F form appears in rolla-media URLs.
const VOLUME = /\/Volumes\/[^/"'`\n]+/g
const ENCODED_VOLUME = /%2FVolumes%2F[^%\s"'`]+/gi

/**
 * Removes the home folder, the macOS user name, drive names, email addresses and API keys or tokens
 * from text bound for a crash report. The rest of a path stays, so a file that failed to open still
 * says what kind of file it was and where in the library it sat.
 */
export function scrubText(text: string, home: string, user: string): string {
  let result = text
  if (home.length > 1) {
    for (const form of new Set([home, encodeURIComponent(home), encodeURI(home)])) result = result.replace(new RegExp(escape(form), 'g'), '~')
  }
  result = result
    .replace(VOLUME, '/Volumes/<drive>')
    .replace(ENCODED_VOLUME, '%2FVolumes%2F<drive>')
    .replace(API_KEY, '<key>')
    .replace(BEARER, 'Bearer <token>')
    .replace(EMAIL, '<email>')
  // Short names (such as "ed") would match inside ordinary words.
  if (user.length >= 3) result = result.replace(new RegExp(`\\b${escape(user)}\\b`, 'gi'), '<user>')
  return result
}

/** Applies scrub to every string in value, object keys included, and returns the cleaned copy. */
export function scrubDeep<T>(value: T, scrub: (text: string) => string, depth = 0): T {
  if (typeof value === 'string') return scrub(value) as T
  // Deeper than any report goes; stop rather than walk a cycle.
  if (depth > 32 || value === null || typeof value !== 'object') return value
  if (ArrayBuffer.isView(value)) return value
  if (Array.isArray(value)) return value.map(item => scrubDeep(item, scrub, depth + 1)) as T
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) result[scrub(key)] = scrubDeep(item, scrub, depth + 1)
  return result as T
}
