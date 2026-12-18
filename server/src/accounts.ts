// Accounts need no sign-up: the app sends a hash that names the Mac it runs on and gets a session
// token back. A new device gets free credit, within limits that cap what giving it away can cost.
// Once an account is linked to an email address (sign-in.ts), the device hash alone no longer opens it.
import { ACCOUNT_COLUMNS, HttpError, newId, sha256, type Account, type Database } from './db'
import type { Config } from './config'
import { adjust } from './ledger'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/**
 * granted: this call gave the account its free credit. already-given: it had it before.
 * unavailable: too many new accounts came from this network address today.
 * budget-reached: the day's free credit for everyone has been handed out.
 */
export type FreeCredit = 'granted' | 'already-given' | 'unavailable' | 'budget-reached'

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `rolla_${[...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}

async function grantFreeCredit(db: Database, accountId: string, ipHash: string | null, config: Config, now: number): Promise<FreeCredit> {
  if (config.freeCreditMicros <= 0) return 'unavailable'
  if (ipHash) {
    const fromAddress = await db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE ip_hash = ? AND granted_at > ?').bind(ipHash, now - DAY_MS).first<{ count: number }>()
    if ((fromAddress?.count ?? 0) >= config.freeCreditPerIpPerDay) return 'unavailable'
  }
  // The budget caps what free credit can cost in a day, however many accounts someone makes.
  const given = await db.prepare("SELECT COALESCE(SUM(delta_micros), 0) AS total FROM ledger WHERE kind = 'signup_grant' AND created_at > ?").bind(now - DAY_MS).first<{ total: number }>()
  if ((given?.total ?? 0) + config.freeCreditMicros > config.freeCreditDailyBudgetMicros) return 'budget-reached'
  // The ref gives each account its free credit at most once.
  const granted = await adjust(db, accountId, { kind: 'signup_grant', deltaMicros: config.freeCreditMicros, ref: `signup:${accountId}`, note: 'Free credit for a new device' }, now)
  if (!granted) return 'already-given'
  await db.prepare('UPDATE accounts SET granted_micros = granted_micros + ?, granted_at = ?, ip_hash = ? WHERE id = ?').bind(config.freeCreditMicros, now, ipHash, accountId).run()
  return 'granted'
}

/** Creates a session for an account and returns its token. The token is shown once: only its hash is stored. */
export async function issueSession(db: Database, accountId: string, ipHash: string | null, now: number): Promise<string> {
  const token = randomToken()
  await db.prepare('INSERT INTO sessions (token_hash, account_id, created_at, last_used_at, ip_hash) VALUES (?, ?, ?, ?, ?)').bind(await sha256(token), accountId, now, now, ipHash).run()
  return token
}

/**
 * Starts a session for a device, creating its account the first time, and returns a new token.
 * An account that got no free credit before, because a limit was reached that day, is offered it
 * again. An account linked to an email address is refused: the Mac has to sign in with the email.
 */
export async function start(db: Database, input: { device: unknown; ipHash: string | null }, config: Config, now: number): Promise<{ token: string; account: Account; freeCredit: FreeCredit }> {
  const device = typeof input.device === 'string' ? input.device : ''
  if (!/^[0-9a-f]{64}$/.test(device)) throw new HttpError(400, 'invalid_device', 'The device id is not valid.')
  if (input.ipHash) {
    const recent = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE ip_hash = ? AND created_at > ?').bind(input.ipHash, now - HOUR_MS).first<{ count: number }>()
    if ((recent?.count ?? 0) >= config.startsPerIpPerHour) throw new HttpError(429, 'rate_limit_exceeded', 'Too many sessions were started from this network. Try again in an hour.')
  }
  const select = `SELECT ${ACCOUNT_COLUMNS}, granted_at FROM accounts WHERE device_hash = ?`
  let row = await db.prepare(select).bind(device).first<Account & { granted_at: number | null }>()
  if (!row) {
    await db.prepare('INSERT OR IGNORE INTO accounts (id, device_hash, created_at, ip_hash) VALUES (?, ?, ?, ?)').bind(newId('acct'), device, now, input.ipHash).run()
    row = await db.prepare(select).bind(device).first<Account & { granted_at: number | null }>()
    if (!row) throw new HttpError(500, 'server_error', 'The account could not be created. Try again.')
  }
  // Otherwise anyone who learned the device hash could take over an account someone signed in to.
  if (row.email) throw new HttpError(403, 'sign_in_required', 'This Mac\'s Rolla account is linked to an email address. Sign in with it to keep using Rolla credit.')
  const freeCredit = row.granted_at === null ? await grantFreeCredit(db, row.id, input.ipHash, config, now) : 'already-given'
  const account = (await db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE id = ?`).bind(row.id).first<Account>())!

  // One session per device: an older token, from before a reinstall, stops working.
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL').bind(now, account.id).run()
  const token = await issueSession(db, account.id, input.ipHash, now)
  return { token, account, freeCredit }
}

/** The hash of the session token in a request's "Authorization: Bearer" header, or null. */
export async function requestTokenHash(request: Request): Promise<string | null> {
  const header = request.headers.get('Authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  return token.startsWith('rolla_') ? sha256(token) : null
}

/** The account a request belongs to, from its "Authorization: Bearer" header. Throws 401 otherwise. */
export async function authenticate(db: Database, request: Request, config: Config, now: number): Promise<Account> {
  // The code is the one OpenAI uses for a bad key, so the app treats both the same way.
  const refused = new HttpError(401, 'invalid_api_key', 'This session is no longer valid.')
  const tokenHash = await requestTokenHash(request)
  if (!tokenHash) throw refused
  const row = await db.prepare(`SELECT s.last_used_at, ${ACCOUNT_COLUMNS.split(', ').map(column => `a.${column}`).join(', ')} FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.revoked_at IS NULL`)
    .bind(tokenHash).first<Account & { last_used_at: number }>()
  if (!row) throw refused
  const { last_used_at, ...account } = row
  // Written now and then: enough to see which sessions are in use, without a write per request.
  if (now - last_used_at > config.sessionTouchMs) await db.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?').bind(now, tokenHash).run()
  return account
}
