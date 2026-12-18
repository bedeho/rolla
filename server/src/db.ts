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
  /** The verified email address the account is linked to, if any. */
  email: string | null
}

export const ACCOUNT_COLUMNS = 'id, created_at, credit_micros, granted_micros, email'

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
