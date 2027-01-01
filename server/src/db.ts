// The part of Cloudflare D1's interface the server uses. Tests run the same SQL on SQLite.

export interface Statement {
  bind(...values: unknown[]): Statement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes: number } }>
}

export interface Database {
  prepare(sql: string): Statement
  /** Runs the statements in one transaction: all of them apply, or none. */
  batch(statements: Statement[]): Promise<unknown[]>
}

export interface Account {
  id: string
  created_at: number
  /** What is left. May be slightly below zero. */
  credit_micros: number
  /** All the credit the account was ever given. */
  granted_micros: number
  /** The verified email address. Every account that can be signed in to has one. */
  email: string
  /** The name the person chose, without the @. Null until they have. */
  handle: string | null
}

export const ACCOUNT_COLUMNS = 'id, created_at, credit_micros, granted_micros, email, handle'

export function accountById(db: Database, id: string): Promise<Account | null> {
  return db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE id = ?`).bind(id).first<Account>()
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

/** A new random id with a prefix that says what it names, such as acct_ or led_. */
export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`
}

/**
 * A request's body as text, read no further than maxBytes: a larger one is refused without being
 * held in memory first, whatever its Content-Length says.
 */
export async function readText(request: Request, maxBytes: number): Promise<string> {
  const tooLarge = () => new HttpError(413, 'request_too_large', 'This request is too large.')
  if (Number(request.headers.get('Content-Length')) > maxBytes) throw tooLarge()
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) { void reader.cancel().catch(() => undefined); throw tooLarge() }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return new TextDecoder().decode(bytes)
}

/**
 * The network a client is on, for limits per network address: an IPv4 address as it is, and the
 * first 64 bits of an IPv6 address. One home or phone line is handed a whole /64 of IPv6 addresses,
 * so counting each address apart would let one line pass any per-address limit.
 */
export function networkOf(ip: string): string {
  if (!ip.includes(':')) return ip
  const [head, tail] = ip.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...new Array<string>(Math.max(8 - left.length - right.length, 0)).fill('0'), ...right]
  return `${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':')}::/64`
}
