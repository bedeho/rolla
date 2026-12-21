// Accounts need no sign-up: the app sends a hash that names the Mac it runs on and gets a session
// token back. A new device gets free credit, within limits that cap what giving it away can cost.
// Once an account is linked to an email address (sign-in.ts), the device hash alone no longer opens it.
import { ACCOUNT_COLUMNS, HttpError, newId, sha256, type Account, type Database } from './db'
import type { Config } from './config'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/**
 * granted: this call gave the account its free credit. already-given: it had it before.
 * unavailable: too many new accounts came from this network address today.
 * budget-reached: the day's free credit for everyone has been handed out.
 */
export type FreeCredit = 'granted' | 'already-given' | 'unavailable' | 'budget-reached'

/**
 * Why an account that has had no free credit yet is waiting for it, and the time (ms since the
 * epoch) from which it can be given: when enough of the last 24 hours' grants have grown older
 * than that. The app asks again then, and shows the person when to expect it.
 */
export interface FreeCreditWait { reason: 'daily-budget' | 'network-limit'; at: number }

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `rolla_${[...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}

async function grantFreeCredit(db: Database, accountId: string, ipHash: string | null, config: Config, now: number): Promise<FreeCredit> {
  if (config.freeCreditMicros <= 0) return 'unavailable'
  const ref = `signup:${accountId}`
  const id = newId('led')
  const fromAddress = 'SELECT COUNT(*) FROM accounts o WHERE o.ip_hash = ? AND o.granted_at > ?'
  const givenToday = "SELECT COALESCE(SUM(delta_micros), 0) FROM ledger WHERE kind = 'signup_grant' AND created_at > ?"
  // The limits are checked by the statement that writes the grant, and the batch is one
  // transaction, so requests arriving together cannot all pass a check made before any of them
  // wrote. The budget caps what free credit can cost in a day, however many accounts someone
  // makes; the ref gives each account its free credit at most once.
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO ledger (id, account_id, created_at, kind, delta_micros, ref, note)
      SELECT ?, a.id, ?, 'signup_grant', ?, ?, 'Free credit for a new device' FROM accounts a
      WHERE a.id = ? AND (? IS NULL OR (${fromAddress}) < ?) AND (${givenToday}) + ? <= ?`)
      .bind(id, now, config.freeCreditMicros, ref, accountId, ipHash, ipHash, now - DAY_MS, config.freeCreditPerIpPerDay, now - DAY_MS, config.freeCreditMicros, config.freeCreditDailyBudgetMicros),
    // Applies only when the grant above was written.
    db.prepare('UPDATE accounts SET credit_micros = credit_micros + ?, granted_micros = granted_micros + ?, granted_at = ?, ip_hash = ? WHERE id = ? AND EXISTS (SELECT 1 FROM ledger WHERE id = ?)')
      .bind(config.freeCreditMicros, config.freeCreditMicros, now, ipHash, accountId, id)
  ])
  if (await db.prepare('SELECT 1 AS found FROM ledger WHERE id = ?').bind(id).first()) return 'granted'
  // Not given: say why.
  if (await db.prepare('SELECT 1 AS found FROM ledger WHERE ref = ?').bind(ref).first()) return 'already-given'
  if (ipHash) {
    const count = await db.prepare(`${fromAddress.replace('COUNT(*)', 'COUNT(*) AS count')}`).bind(ipHash, now - DAY_MS).first<{ count: number }>()
    if ((count?.count ?? 0) >= config.freeCreditPerIpPerDay) return 'unavailable'
  }
  return 'budget-reached'
}

/**
 * When free credit could next be given from this network address: the later of the moments the
 * day's budget and the address's daily limit leave room for one more grant. Null when free credit
 * is off, or no grant could ever fit.
 */
export async function freeCreditWait(db: Database, ipHash: string | null, config: Config, now: number): Promise<FreeCreditWait | null> {
  const free = config.freeCreditMicros
  if (free <= 0 || free > config.freeCreditDailyBudgetMicros) return null
  const waits: FreeCreditWait[] = []
  const grants = (await db.prepare("SELECT created_at, delta_micros FROM ledger WHERE kind = 'signup_grant' AND created_at > ? ORDER BY created_at")
    .bind(now - DAY_MS).all<{ created_at: number; delta_micros: number }>()).results
  let total = grants.reduce((sum, grant) => sum + grant.delta_micros, 0)
  // Grants leave the window oldest first: the first one whose leaving makes room sets the time.
  if (total + free > config.freeCreditDailyBudgetMicros) {
    for (const grant of grants) {
      total -= grant.delta_micros
      if (total + free <= config.freeCreditDailyBudgetMicros) { waits.push({ reason: 'daily-budget', at: grant.created_at + DAY_MS }); break }
    }
  }
  if (ipHash) {
    if (config.freeCreditPerIpPerDay <= 0) return null
    const given = (await db.prepare('SELECT granted_at FROM accounts WHERE ip_hash = ? AND granted_at > ? ORDER BY granted_at')
      .bind(ipHash, now - DAY_MS).all<{ granted_at: number }>()).results
    if (given.length >= config.freeCreditPerIpPerDay) waits.push({ reason: 'network-limit', at: given[given.length - config.freeCreditPerIpPerDay].granted_at + DAY_MS })
  }
  // Refused, yet neither limit is reached now: a grant raced this one. Asking again soon will do.
  if (!waits.length) return { reason: 'daily-budget', at: now }
  return waits.reduce((later, wait) => (wait.at > later.at ? wait : later))
}

/**
 * For an account that has had no free credit yet, tries to give it, and when it still cannot be
 * given, says when it could be. An account that had it gets 'already-given' and no wait.
 */
export async function offerFreeCredit(db: Database, accountId: string, ipHash: string | null, config: Config, now: number): Promise<{ freeCredit: FreeCredit; wait: FreeCreditWait | null }> {
  const row = await db.prepare('SELECT granted_at FROM accounts WHERE id = ?').bind(accountId).first<{ granted_at: number | null }>()
  if (!row || row.granted_at !== null) return { freeCredit: 'already-given', wait: null }
  const freeCredit = await grantFreeCredit(db, accountId, ipHash, config, now)
  const waiting = freeCredit === 'unavailable' || freeCredit === 'budget-reached'
  return { freeCredit, wait: waiting ? await freeCreditWait(db, ipHash, config, now) : null }
}

/** Creates a session for an account and returns its token. The token is shown once: only its hash is stored. */
export async function issueSession(db: Database, accountId: string, ipHash: string | null, now: number): Promise<string> {
  return (await issueLimitedSession(db, accountId, ipHash, now, null))!
}

/**
 * issueSession, within a limit on sessions per network address in an hour, or null when the limit
 * is reached. The statement that writes the session counts them, so requests arriving together
 * cannot all pass a count made before any of them wrote.
 */
async function issueLimitedSession(db: Database, accountId: string, ipHash: string | null, now: number, perHour: number | null): Promise<string | null> {
  const token = randomToken()
  const limited = perHour !== null && ipHash !== null
  const written = await db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, last_used_at, ip_hash) SELECT ?, ?, ?, ?, ?
    WHERE ? = 0 OR (SELECT COUNT(*) FROM sessions WHERE ip_hash = ? AND created_at > ?) < ?`)
    .bind(await sha256(token), accountId, now, now, ipHash, limited ? 1 : 0, ipHash, now - HOUR_MS, perHour ?? 0).run()
  return written.meta.changes === 1 ? token : null
}

/**
 * Starts a session for a device, creating its account the first time, and returns a new token.
 * An account that got no free credit before, because a limit was reached that day, is offered it
 * again. An account linked to an email address is refused: the Mac has to sign in with the email.
 */
export async function start(db: Database, input: { device: unknown; ipHash: string | null }, config: Config, now: number): Promise<{ token: string; account: Account; freeCredit: FreeCredit; wait: FreeCreditWait | null }> {
  const device = typeof input.device === 'string' ? input.device : ''
  const tooManyStarts = new HttpError(429, 'rate_limit_exceeded', 'Too many sessions were started from this network. Try again in an hour.')
  if (!/^[0-9a-f]{64}$/.test(device)) throw new HttpError(400, 'invalid_device', 'The device id is not valid.')
  if (input.ipHash) {
    const recent = await db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE ip_hash = ? AND created_at > ?').bind(input.ipHash, now - HOUR_MS).first<{ count: number }>()
    if ((recent?.count ?? 0) >= config.startsPerIpPerHour) throw tooManyStarts
  }
  const select = `SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE device_hash = ?`
  let row = await db.prepare(select).bind(device).first<Account>()
  if (!row) {
    await db.prepare('INSERT OR IGNORE INTO accounts (id, device_hash, created_at, ip_hash) VALUES (?, ?, ?, ?)').bind(newId('acct'), device, now, input.ipHash).run()
    row = await db.prepare(select).bind(device).first<Account>()
    if (!row) throw new HttpError(500, 'server_error', 'The account could not be created. Try again.')
  }
  // Otherwise anyone who learned the device hash could take over an account someone signed in to.
  if (row.email) throw new HttpError(403, 'sign_in_required', 'This Mac\'s Rolla account is linked to an email address. Sign in with it to keep using Rolla credit.')
  const { freeCredit, wait } = await offerFreeCredit(db, row.id, input.ipHash, config, now)
  const account = (await db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE id = ?`).bind(row.id).first<Account>())!

  const token = await issueLimitedSession(db, account.id, input.ipHash, now, config.startsPerIpPerHour)
  if (!token) throw tooManyStarts
  // One session per device: an older token, from before a reinstall, stops working.
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL AND token_hash != ?').bind(now, account.id, await sha256(token)).run()
  return { token, account, freeCredit, wait }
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
  // A token left behind on a computer no one uses any more does not work for ever.
  if (now - last_used_at > config.sessionIdleMs) {
    await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').bind(now, tokenHash).run()
    throw refused
  }
  // Written now and then: enough to see which sessions are in use, without a write per request.
  if (now - last_used_at > config.sessionTouchMs) await db.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?').bind(now, tokenHash).run()
  return account
}
