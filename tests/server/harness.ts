// Runs the credits server in tests: its real SQL on an in-memory SQLite database, with the clock,
// the network and the sign-in email replaced.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import BetterSqlite from 'better-sqlite3'
import { handle, type Deps } from '../../server/src/app'
import { loadConfig, type ConfigEnv } from '../../server/src/config'
import type { Database, Statement } from '../../server/src/db'

const MIGRATIONS = join(__dirname, '..', '..', 'server', 'migrations')

interface SyncStatement extends Statement { runSync(): { changes: number } }

/** Gives better-sqlite3 the part of Cloudflare D1's interface the server uses. */
function asD1(raw: BetterSqlite.Database): Database {
  const statement = (sql: string, values: unknown[] = []): SyncStatement => ({
    bind: (...next) => statement(sql, next),
    first: async <T>() => (raw.prepare(sql).get(...values) as T | undefined) ?? null,
    all: async <T>() => ({ results: raw.prepare(sql).all(...values) as T[] }),
    run: async () => ({ meta: { changes: raw.prepare(sql).run(...values).changes } }),
    runSync: () => raw.prepare(sql).run(...values)
  })
  return {
    prepare: sql => statement(sql),
    batch: async statements => raw.transaction(() => statements.map(item => (item as SyncStatement).runSync()))()
  }
}

/** The values in server/wrangler.toml, read from it so the tests check the shipped settings. */
export function shippedEnv(): ConfigEnv {
  const toml = readFileSync(join(__dirname, '..', '..', 'server', 'wrangler.toml'), 'utf8')
  const vars = toml.slice(toml.indexOf('[vars]'), toml.indexOf('[[d1_databases]]'))
  const env: Record<string, string> = {}
  for (const match of vars.matchAll(/^([A-Z_]+) = (?:"([^"]*)"|'([^']*)')$/gm)) env[match[1]] = match[2] ?? match[3]
  return env as ConfigEnv
}

/** The address and the handle of the person a test calls by this name. */
export const emailOf = (name: string) => `${name}@example.com`
export const handleOf = (name: string) => name.replace(/[^A-Za-z0-9_]/g, '_').padEnd(3, '_')

export interface Call { token?: string; body?: unknown; raw?: string; headers?: Record<string, string>; ip?: string }

export function testServer(overrides: Partial<Deps> = {}, env: ConfigEnv = {}) {
  const raw = new BetterSqlite(':memory:')
  for (const file of readdirSync(MIGRATIONS).sort()) raw.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
  let now = Date.parse('2026-12-18T12:00:00Z')
  const alerts: Array<{ subject: string; text: string; replyTo?: string }> = []
  const newAccountAlerts: typeof alerts = []
  const background: Promise<unknown>[] = []
  /** Emails sent to people who use Rolla, such as sign-in codes. */
  const emails: Array<{ to: string; subject: string; text: string }> = []
  /** Requests the server sent out, to OpenAI or Stripe. */
  const sent: Array<{ url: string; init: RequestInit }> = []
  let upstream: (url: string, init: RequestInit) => Response | Promise<Response> = () => new Response('{}', { status: 500 })
  const deps: Deps = {
    db: asD1(raw),
    config: loadConfig({ ...shippedEnv(), ...env }),
    openaiKey: 'sk-server-key',
    openaiBaseUrl: 'https://api.openai.com',
    ipHashSecret: 'pepper',
    // Nearly every test signs someone up, which emails the owner about the new account. Those are
    // kept apart, so the other tests count only the alerts they are about.
    sendAlert: async (subject, text, options) => { (/^Rolla: @\w+ signed up$/.test(subject) ? newAccountAlerts : alerts).push({ subject, text, ...options }) },
    sendEmail: async (to, subject, text) => { emails.push({ to, subject, text }) },
    fetch: async (url, init) => { sent.push({ url, init }); return upstream(url, init) },
    waitUntil: work => { background.push(work) },
    now: () => now,
    ...overrides
  }
  const call = (method: string, path: string, options: Call = {}) => handle(new Request(`https://rolla.test${path}`, {
    method,
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined || options.raw !== undefined ? { 'Content-Type': 'application/json' } : {}),
      'CF-Connecting-IP': options.ip ?? '203.0.113.1',
      ...options.headers
    },
    body: options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined)
  }), deps)
  /** The code in the latest email sent to an address. */
  const codeFor = (to: string) => /\b(\d{6})\b/.exec(emails.filter(email => email.to === to).at(-1)?.subject ?? '')?.[1] ?? ''
  /** Proves someone's address with the code sent to it, and returns their session's token. */
  const signIn = async (name: string, ip?: string, token?: string): Promise<string> => {
    await call('POST', '/sign-in/code', { body: { email: emailOf(name) }, ip })
    const response = await call('POST', '/sign-in/verify', { body: { email: emailOf(name), code: codeFor(emailOf(name)) }, ip, token })
    return (await response.json() as { token: string }).token
  }
  /** Signs someone new up, handle and all, which gives them their free credit. Returns their session's token. */
  const signUp = async (name: string, ip?: string): Promise<string> => {
    const token = await signIn(name, ip)
    await call('POST', '/account/handle', { token, body: { handle: handleOf(name) }, ip })
    return token
  }
  return {
    deps, raw, alerts, newAccountAlerts, emails, sent, call, codeFor, signIn, signUp,
    /** Sets what OpenAI and Stripe answer. */
    respond(handler: typeof upstream) { upstream = handler },
    /** Keeps OpenAI's answer back until `reply`. `asked` is when the server has sent it the request, however long that takes. */
    holdReply() {
      let sentOff: () => void
      let reply!: (response: Response) => void
      const asked = new Promise<void>(resolve => { sentOff = resolve })
      const answer = new Promise<Response>(resolve => { reply = resolve })
      upstream = () => { sentOff(); return answer }
      return { asked, reply }
    },
    /** Waits for work the server left running after it replied, such as charging a stream. */
    async settle() { await Promise.all(background.splice(0)) },
    advance(ms: number) { now += ms },
    now: () => now,
    account: (name: string) => raw.prepare('SELECT * FROM accounts WHERE email = ?').get(emailOf(name)) as { id: string; credit_micros: number; granted_micros: number; granted_at: number | null; handle: string | null },
    ledger: (accountId: string) => raw.prepare('SELECT kind, delta_micros AS delta, ref FROM ledger WHERE account_id = ? ORDER BY rowid').all(accountId) as Array<{ kind: string; delta: number; ref: string | null }>
  }
}

/** An OpenAI Responses API reply that is not streamed. */
export const openaiReply = (usage: { input: number; cached?: number; written?: number; output: number }, id = 'resp_1') => new Response(JSON.stringify({
  id, status: 'completed', output: [],
  usage: { input_tokens: usage.input, input_tokens_details: { cached_tokens: usage.cached ?? 0, ...(usage.written ? { cache_write_tokens: usage.written } : {}) }, output_tokens: usage.output, total_tokens: usage.input + usage.output }
}), { headers: { 'Content-Type': 'application/json' } })

