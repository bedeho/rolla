// An account is an email address, proved with a code (sign-in.ts), and a handle (handles.ts). Once it
// has both it gets free credit, within limits that cap what giving it away can cost. Each computer
// signed in to it holds a session token of its own.
import { ACCOUNT_COLUMNS, HttpError, newId, sha256, type Account, type Database } from './db'
import type { Config } from './config'

const DAY_MS = 24 * 3_600_000

/**
 * granted: this call gave the account its free credit. already-given: the account, or an earlier one
 * with the same email address, had it before.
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

/** Who free credit is offered to, and what the limits on it count. */
export interface CreditClaim { accountId: string; email: string; ipHash: string | null }

/**
 * An email address as free credit counts it, scrambled with the server's secret. Every spelling that
 * reaches one inbox counts as one: what follows a + is left out, and so are the dots of a Gmail address.
 */
function creditEmailHash(secret: string, email: string): Promise<string> {
  const at = email.lastIndexOf('@')
  const name = email.slice(0, at).split('+')[0]
  const domain = email.slice(at + 1).replace(/^googlemail\.com$/, 'gmail.com')
  return sha256(`${secret}:email:${domain === 'gmail.com' ? name.replaceAll('.', '') : name}@${domain}`)
}

/**
 * Scrambles the addresses that migration 0007 put in free_credit_emails as they were. Done before
 * credit is given or an account is deleted, so that no address is missed. After the first time
 * there are none, and this is one look at the table's key.
 */
async function scrambleOldEmails(db: Database, secret: string): Promise<void> {
  const old = "email_hash >= 'email:' AND email_hash < 'email;'"
  const { results } = await db.prepare(`SELECT email_hash, given_at FROM free_credit_emails WHERE ${old}`).all<{ email_hash: string; given_at: number }>()
  if (!results.length) return
  const scrambled = await Promise.all(results.map(async row => [await creditEmailHash(secret, row.email_hash.slice('email:'.length)), row.given_at]))
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO free_credit_emails (email_hash, given_at) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)").bind(JSON.stringify(scrambled)),
    db.prepare(`DELETE FROM free_credit_emails WHERE ${old}`)
  ])
}

async function grantFreeCredit(db: Database, { accountId, ipHash }: CreditClaim, emailHash: string, config: Config, now: number): Promise<FreeCredit> {
  if (config.freeCreditMicros <= 0) return 'unavailable'
  const ref = `signup:${accountId}`
  const id = newId('led')
  const fromAddress = 'SELECT COUNT(*) FROM accounts o WHERE o.ip_hash = ? AND o.granted_at > ?'
  const givenToday = "SELECT COALESCE(SUM(delta_micros), 0) FROM ledger WHERE kind = 'signup_grant' AND created_at > ?"
  const hadIt = 'SELECT 1 FROM free_credit_emails WHERE email_hash = ?'
  // The limits are checked by the statement that writes the grant, and the batch is one
  // transaction, so requests arriving together cannot all pass a check made before any of them
  // wrote. The budget caps what free credit can cost in a day, however many accounts someone
  // makes; the ref gives each account its free credit at most once, and free_credit_emails each
  // email address.
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO ledger (id, account_id, created_at, kind, delta_micros, ref, note)
      SELECT ?, a.id, ?, 'signup_grant', ?, ?, 'Free credit for a new account' FROM accounts a
      WHERE a.id = ? AND NOT EXISTS (${hadIt}) AND (? IS NULL OR (${fromAddress}) < ?) AND (${givenToday}) + ? <= ?`)
      .bind(id, now, config.freeCreditMicros, ref, accountId, emailHash, ipHash, ipHash, now - DAY_MS, config.freeCreditPerIpPerDay, now - DAY_MS, config.freeCreditMicros, config.freeCreditDailyBudgetMicros),
    // These apply only when the grant above was written.
    db.prepare('UPDATE accounts SET credit_micros = credit_micros + ?, granted_micros = granted_micros + ?, granted_at = ?, ip_hash = ? WHERE id = ? AND EXISTS (SELECT 1 FROM ledger WHERE id = ?)')
      .bind(config.freeCreditMicros, config.freeCreditMicros, now, ipHash, accountId, id),
    db.prepare('INSERT OR IGNORE INTO free_credit_emails (email_hash, given_at) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM ledger WHERE id = ?)').bind(emailHash, now, id)
  ])
  if (await db.prepare('SELECT 1 AS found FROM ledger WHERE id = ?').bind(id).first()) return 'granted'
  // Not given: say why.
  if (await db.prepare('SELECT 1 AS found FROM ledger WHERE ref = ?').bind(ref).first()) return 'already-given'
  if (await db.prepare(hadIt.replace('SELECT 1', 'SELECT 1 AS found')).bind(emailHash).first()) return 'already-given'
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
export async function offerFreeCredit(db: Database, claim: CreditClaim, secret: string, config: Config, now: number): Promise<{ freeCredit: FreeCredit; wait: FreeCreditWait | null }> {
  const row = await db.prepare('SELECT granted_at FROM accounts WHERE id = ?').bind(claim.accountId).first<{ granted_at: number | null }>()
  if (!row || row.granted_at !== null) return { freeCredit: 'already-given', wait: null }
  await scrambleOldEmails(db, secret)
  const freeCredit = await grantFreeCredit(db, claim, await creditEmailHash(secret, claim.email), config, now)
  const waiting = freeCredit === 'unavailable' || freeCredit === 'budget-reached'
  return { freeCredit, wait: waiting ? await freeCreditWait(db, claim.ipHash, config, now) : null }
}

/** Creates a session for an account and returns its token. The token is shown once: only its hash is stored. */
export async function issueSession(db: Database, accountId: string, now: number): Promise<string> {
  const token = randomToken()
  await db.prepare('INSERT INTO sessions (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), accountId, now, now).run()
  return token
}

/** The system prompts only these accounts used: a chat's can name an instructional and its chapters. */
const promptsOnlyOf = (accounts: string) => `DELETE FROM prompts
  WHERE hash IN (SELECT prompt_hash FROM requests WHERE account_id IN (${accounts}))
    AND hash NOT IN (SELECT prompt_hash FROM requests WHERE prompt_hash IS NOT NULL AND account_id NOT IN (${accounts}))`

/**
 * Deletes an account: its email address, its handle, the credit left on it, its sessions, and the
 * text of its requests. What stays names nobody: the row, for what its requests cost, and that the
 * address has had its free credit, as a hash. The hash of the network it signed up from goes a day
 * later (forgetOld), so deleting accounts is no way around the day's limit for one network.
 */
export async function deleteAccount(db: Database, account: Account, secret: string, now: number): Promise<void> {
  const { id, email } = account
  await scrambleOldEmails(db, secret)
  const emailHash = await creditEmailHash(secret, email)
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO free_credit_emails (email_hash, given_at) SELECT ?, granted_at FROM accounts WHERE id = ? AND granted_at IS NOT NULL').bind(emailHash, id),
    db.prepare(`INSERT INTO ledger (id, account_id, created_at, kind, delta_micros, ref, note)
      SELECT ?, id, ?, 'account_deleted', -credit_micros, NULL, 'Credit left when the account was deleted' FROM accounts WHERE id = ? AND credit_micros != 0`).bind(newId('led'), now, id),
    db.prepare('UPDATE accounts SET email = NULL, email_verified_at = NULL, handle = NULL, credit_micros = 0, deleted_at = ? WHERE id = ?').bind(now, id),
    db.prepare('DELETE FROM sessions WHERE account_id = ?').bind(id),
    // Also what the same person asked for before accounts were by email, when it was kept by computer.
    db.prepare('DELETE FROM plan_interest WHERE account_id = ? OR LOWER(email) = ?').bind(id, email),
    // The rows stay for a day, without the address: they are what the limits on emails count.
    db.prepare("UPDATE email_codes SET email = '', code_hash = '', used_at = COALESCE(used_at, ?) WHERE email = ?").bind(now, email),
    db.prepare('UPDATE requests SET request_text = NULL, response_text = NULL WHERE account_id = ?').bind(id),
    db.prepare(promptsOnlyOf('?')).bind(id, id)
  ])
}

/** Accounts nobody finished within a day: an address that was proved, with no handle, and nothing that hangs on it. */
const UNFINISHED = `SELECT a.id FROM accounts a WHERE a.email IS NOT NULL AND a.handle IS NULL AND a.granted_at IS NULL AND a.created_at <= ?
  AND NOT EXISTS (SELECT 1 FROM ledger WHERE account_id = a.id) AND NOT EXISTS (SELECT 1 FROM requests WHERE account_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM plan_interest WHERE account_id = a.id) AND NOT EXISTS (SELECT 1 FROM usage WHERE account_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM holds WHERE account_id = a.id)`

/**
 * Run once a day: forgets what only the day's limits needed (the sign-in codes sent, and the networks
 * that deleted accounts signed up from), the addresses of people who never finished signing up, and
 * any text of a request that arrived just as its account was deleted.
 */
export async function forgetOld(db: Database, now: number): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM sessions WHERE account_id IN (${UNFINISHED})`).bind(now - DAY_MS),
    db.prepare(`DELETE FROM accounts WHERE id IN (${UNFINISHED})`).bind(now - DAY_MS),
    db.prepare(promptsOnlyOf('SELECT id FROM accounts WHERE deleted_at > ?')).bind(now - 2 * DAY_MS, now - 2 * DAY_MS),
    db.prepare('DELETE FROM email_codes WHERE created_at <= ?').bind(now - DAY_MS),
    db.prepare('UPDATE accounts SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND deleted_at IS NOT NULL AND (granted_at IS NULL OR granted_at <= ?)').bind(now - DAY_MS),
    db.prepare('UPDATE requests SET request_text = NULL, response_text = NULL WHERE (request_text IS NOT NULL OR response_text IS NOT NULL) AND account_id IN (SELECT id FROM accounts WHERE deleted_at IS NOT NULL)')
  ])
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
