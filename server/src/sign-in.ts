// Signing up and signing in, which are the same thing: a one-time code sent to an email address. The
// first time an address is proved it gets an account (accounts.ts), and after that the code opens it,
// from any computer or phone. There are no passwords, and no other way in.
import { issueSession } from './accounts'
import type { Config } from './config'
import { ACCOUNT_COLUMNS, HttpError, newId, sha256, type Account, type Database } from './db'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** Sends one email to someone who uses Rolla. */
export type SendEmail = (to: string, subject: string, text: string) => Promise<void>

/**
 * A bare address and nothing around it. The email service also takes "Ada <ada@example.com>", so with
 * that let through, one inbox could prove any number of addresses, each with free credit of its own.
 */
const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/

/** A trimmed, lower-case email address. Throws when it does not look like one. */
export function normalizeEmail(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!email || email.length > 254 || !ADDRESS.test(email)) throw new HttpError(400, 'invalid_email', 'Enter a valid email address.')
  return email
}

function randomCode(): string {
  const [value] = crypto.getRandomValues(new Uint32Array(1))
  return String(value % 1_000_000).padStart(6, '0')
}

const codeHash = (email: string, code: string) => sha256(`${email}:${code}`)

/**
 * The code the check after a deploy signs in with (scripts/check-server.mjs), which cannot read the
 * email: made from the server's secret and the version deployed, so only the check can work it out.
 */
export async function checkCode(secret: string, version: string): Promise<string> {
  return String(parseInt((await sha256(`${secret}:check:${version}`)).slice(0, 8), 16) % 1_000_000).padStart(6, '0')
}

/** Emails a sign-in code to an address, within limits per address and per network address. check: the code for config.checkEmail. */
export async function sendCode(db: Database, input: { email: unknown; ipHash: string | null }, config: Config, send: SendEmail, now: number, check: () => Promise<string>): Promise<{ email: string }> {
  const email = normalizeEmail(input.email)
  const id = newId('code')
  const code = email === config.checkEmail ? await check() : randomCode()
  const toAddress = 'SELECT COUNT(*) FROM email_codes WHERE email = ? AND created_at > ?'
  const fromNetwork = 'SELECT COUNT(*) FROM email_codes WHERE ip_hash = ? AND created_at > ?'
  const today = 'SELECT COUNT(*) FROM email_codes WHERE created_at > ?'
  // The statement that writes the code checks the limits, so requests arriving together cannot
  // all pass a count made before any of them wrote. The limit for everyone in a day caps how many
  // emails a flood from many network addresses can make the server send.
  const written = await db.prepare(`INSERT INTO email_codes (id, email, code_hash, created_at, expires_at, ip_hash) SELECT ?, ?, ?, ?, ?, ?
    WHERE (${toAddress}) < ? AND (? IS NULL OR ((${fromNetwork}) < ? AND (${fromNetwork}) < ?)) AND (${today}) < ?`)
    .bind(id, email, await codeHash(email, code), now, now + config.emailCodeMs, input.ipHash,
      email, now - HOUR_MS, config.emailCodesPerAddressPerHour, input.ipHash, input.ipHash, now - HOUR_MS, config.emailCodesPerIpPerHour, input.ipHash, now - DAY_MS, config.emailCodesPerIpPerDay, now - DAY_MS, config.emailCodesPerDay).run()
  if (written.meta.changes !== 1) {
    const count = async (sql: string, ...values: unknown[]) => (await db.prepare(sql.replace('COUNT(*)', 'COUNT(*) AS count')).bind(...values).first<{ count: number }>())?.count ?? 0
    if (await count(toAddress, email, now - HOUR_MS) >= config.emailCodesPerAddressPerHour) throw new HttpError(429, 'rate_limit_exceeded', 'Several codes were sent to this address in the last hour. Use the latest one, or try again later.')
    if (input.ipHash && await count(fromNetwork, input.ipHash, now - HOUR_MS) >= config.emailCodesPerIpPerHour) throw new HttpError(429, 'rate_limit_exceeded', 'Too many sign-in codes were sent from this network. Try again in an hour.')
    if (input.ipHash && await count(fromNetwork, input.ipHash, now - DAY_MS) >= config.emailCodesPerIpPerDay) throw new HttpError(429, 'rate_limit_exceeded', 'Too many sign-in codes were sent from this network today. Try again tomorrow.')
    console.error('[sign-in] The limit on sign-in codes in a day (EMAIL_CODES_PER_DAY) was reached.')
    throw new HttpError(429, 'rate_limit_exceeded', 'Rolla cannot send more sign-in emails today. Try again tomorrow.')
  }
  // Only the latest code works, so an older email left open cannot be used instead.
  await db.prepare('UPDATE email_codes SET used_at = ? WHERE email = ? AND used_at IS NULL AND id != ?').bind(now, email, id).run()
  const minutes = Math.round(config.emailCodeMs / 60_000)
  try {
    await send(email, `Your Rolla code: ${code}`, [
      `Your Rolla code is ${code}`,
      '',
      `Type it into Rolla within ${minutes} minutes. It works once.`,
      '',
      'If you did not ask for it, you can ignore this email: no one can get in without the code.'
    ].join('\n'))
  } catch (error) {
    console.error('[sign-in] The code could not be emailed:', error instanceof Error ? error.message : error)
    // Not counted against the address: nothing was sent.
    await db.prepare('DELETE FROM email_codes WHERE id = ?').bind(id).run()
    throw new HttpError(503, 'email_not_sent', 'Rolla could not send the email just now. Try again in a few minutes.')
  }
  return { email }
}

/**
 * Checks a code and signs the computer in to the address's account, making one for an address that
 * has none. Ends the session the computer had, if any, and returns a new one. A new account has no
 * handle yet: the app asks for one next, and the free credit comes with it.
 */
export async function verifyCode(db: Database, tokenHash: string | null, input: { email: unknown; code: unknown }, config: Config, now: number): Promise<{ token: string; account: Account }> {
  const email = normalizeEmail(input.email)
  const code = typeof input.code === 'string' ? input.code.replace(/\s+/g, '') : ''
  const latest = await db.prepare('SELECT id, code_hash, attempts FROM email_codes WHERE email = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1')
    .bind(email, now).first<{ id: string; code_hash: string; attempts: number }>()
  if (!latest || latest.attempts >= config.emailCodeAttempts) throw new HttpError(400, 'code_expired', 'This code has expired. Ask for a new one.')
  // Every check takes one of the code's tries before the code is compared, in the statement that
  // counts it, so guesses sent together cannot all be checked against a count read before any of
  // them was counted.
  const tried = await db.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE id = ? AND attempts < ? AND used_at IS NULL').bind(latest.id, config.emailCodeAttempts).run()
  if (tried.meta.changes !== 1) throw new HttpError(400, 'code_expired', 'This code has expired. Ask for a new one.')
  if (!/^\d{6}$/.test(code) || await codeHash(email, code) !== latest.code_hash) {
    const left = config.emailCodeAttempts - latest.attempts - 1
    throw new HttpError(400, 'invalid_code', left > 0 ? 'That code is not right. Check the email and try again.' : 'That code is not right, and it can no longer be used. Ask for a new one.')
  }
  // Used once, even if two checks race: only the one that marks it goes on.
  const used = await db.prepare('UPDATE email_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(now, latest.id).run()
  if (used.meta.changes !== 1) throw new HttpError(400, 'code_expired', 'This code was already used. Ask for a new one.')

  await db.prepare('INSERT OR IGNORE INTO accounts (id, created_at, email, email_verified_at) VALUES (?, ?, ?, ?)').bind(newId('acct'), now, email, now).run()
  const account = (await db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE email = ?`).bind(email).first<Account>())!
  if (tokenHash) await signOut(db, tokenHash, now)
  return { token: await issueSession(db, account.id, now), account }
}

/** Ends this session. */
export async function signOut(db: Database, tokenHash: string, now: number): Promise<void> {
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').bind(now, tokenHash).run()
}

/** A session by its hash, which is all the computers and the phone server know of another's. */
const isSessionName = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
/** How many sessions may be asked about at once: far more phones than one computer has. */
const MAX_ASKED = 100

/** Which of these sessions are no longer good for this account: ended, or never of it. */
export async function endedSessions(db: Database, accountId: string, names: unknown): Promise<string[]> {
  if (!Array.isArray(names) || names.length > MAX_ASKED || !names.every(isSessionName)) throw new HttpError(400, 'invalid_request_error', 'Say which sessions to look up.')
  // One value for all of them: D1 takes no more than 100 in a statement.
  const { results } = await db.prepare('SELECT token_hash FROM sessions WHERE account_id = ? AND revoked_at IS NULL AND token_hash IN (SELECT value FROM json_each(?))')
    .bind(accountId, JSON.stringify(names)).all<{ token_hash: string }>()
  const good = new Set(results.map(row => row.token_hash))
  return names.filter(name => !good.has(name))
}

/** Ends another session of the same account, named by its hash: a phone that was removed on the computer. */
export async function endSession(db: Database, accountId: string, tokenHash: unknown, now: number): Promise<void> {
  if (!isSessionName(tokenHash)) throw new HttpError(400, 'invalid_request_error', 'Say which session to end.')
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND account_id = ? AND revoked_at IS NULL').bind(now, tokenHash, accountId).run()
}
