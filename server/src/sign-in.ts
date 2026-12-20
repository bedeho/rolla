// Email sign-in with a one-time code. A Mac starts on its own account with no sign-up (accounts.ts).
// Verifying an email address links that account to it, or, when another Mac linked the address
// first, moves this Mac onto that account. Signed in, credit and a future plan follow the person
// from Mac to Mac, the account cannot be taken over by someone who learns the Mac's device hash,
// and the owner has a verified address to write to.
import { issueSession } from './accounts'
import type { Config } from './config'
import { ACCOUNT_COLUMNS, HttpError, newId, sha256, type Account, type Database } from './db'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** Sends one email to someone who uses Rolla. */
export type SendEmail = (to: string, subject: string, text: string) => Promise<void>

/** A trimmed, lower-case email address. Throws when it does not look like one. */
export function normalizeEmail(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'invalid_email', 'Enter a valid email address.')
  return email
}

function randomCode(): string {
  const [value] = crypto.getRandomValues(new Uint32Array(1))
  return String(value % 1_000_000).padStart(6, '0')
}

const codeHash = (email: string, code: string) => sha256(`${email}:${code}`)

/** Emails a sign-in code to an address, within limits per address and per network address. */
export async function sendCode(db: Database, input: { email: unknown; ipHash: string | null }, config: Config, send: SendEmail, now: number): Promise<{ email: string }> {
  const email = normalizeEmail(input.email)
  const id = newId('code')
  const code = randomCode()
  const toAddress = 'SELECT COUNT(*) FROM email_codes WHERE email = ? AND created_at > ?'
  const fromNetwork = 'SELECT COUNT(*) FROM email_codes WHERE ip_hash = ? AND created_at > ?'
  const today = 'SELECT COUNT(*) FROM email_codes WHERE created_at > ?'
  // The statement that writes the code checks the limits, so requests arriving together cannot
  // all pass a count made before any of them wrote. The limit for everyone in a day caps how many
  // emails a flood from many network addresses can make the server send.
  const written = await db.prepare(`INSERT INTO email_codes (id, email, code_hash, created_at, expires_at, ip_hash) SELECT ?, ?, ?, ?, ?, ?
    WHERE (${toAddress}) < ? AND (? IS NULL OR (${fromNetwork}) < ?) AND (${today}) < ?`)
    .bind(id, email, await codeHash(email, code), now, now + config.emailCodeMs, input.ipHash,
      email, now - HOUR_MS, config.emailCodesPerAddressPerHour, input.ipHash, input.ipHash, now - HOUR_MS, config.emailCodesPerIpPerHour, now - DAY_MS, config.emailCodesPerDay).run()
  if (written.meta.changes !== 1) {
    const count = async (sql: string, ...values: unknown[]) => (await db.prepare(sql.replace('COUNT(*)', 'COUNT(*) AS count')).bind(...values).first<{ count: number }>())?.count ?? 0
    if (await count(toAddress, email, now - HOUR_MS) >= config.emailCodesPerAddressPerHour) throw new HttpError(429, 'rate_limit_exceeded', 'Several codes were sent to this address in the last hour. Use the latest one, or try again later.')
    if (input.ipHash && await count(fromNetwork, input.ipHash, now - HOUR_MS) >= config.emailCodesPerIpPerHour) throw new HttpError(429, 'rate_limit_exceeded', 'Too many sign-in codes were sent from this network. Try again in an hour.')
    console.error('[sign-in] The limit on sign-in codes in a day (EMAIL_CODES_PER_DAY) was reached.')
    throw new HttpError(429, 'rate_limit_exceeded', 'Rolla cannot send more sign-in emails today. Try again tomorrow.')
  }
  // Only the latest code works, so an older email left open cannot be used instead.
  await db.prepare('UPDATE email_codes SET used_at = ? WHERE email = ? AND used_at IS NULL AND id != ?').bind(now, email, id).run()
  const minutes = Math.round(config.emailCodeMs / 60_000)
  try {
    await send(email, `Your Rolla sign-in code: ${code}`, [
      `Your code to sign in to Rolla is ${code}`,
      '',
      `Type it into Rolla within ${minutes} minutes. It works once.`,
      '',
      'If you did not ask to sign in, you can ignore this email: no one can sign in without the code.'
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
 * Checks a code and signs the Mac in to the account linked to the address: the one another Mac
 * linked it to, or, for a new address, the account of the session the code was checked from. Ends
 * that session and returns a new one. A Mac without a session (its own account is linked to an
 * email, and it signed out) can sign in only to an address that is linked already.
 */
export async function verifyCode(db: Database, session: { account: Account; tokenHash: string } | null, input: { email: unknown; code: unknown; ipHash: string | null }, config: Config, now: number): Promise<{ token: string; account: Account }> {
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

  const owner = await db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE email = ?`).bind(email).first<Account>()
  let target: Account
  if (owner) target = owner
  else if (session) {
    // A new address: link it to this account, replacing any address it had (a change of email).
    await db.prepare('UPDATE accounts SET email = ?, email_verified_at = ? WHERE id = ?').bind(email, now, session.account.id).run()
    target = { ...session.account, email }
  } else throw new HttpError(404, 'no_account', 'No Rolla account is linked to this address. Sign in with the address you used before.')
  if (session) await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').bind(now, session.tokenHash).run()
  const token = await issueSession(db, target.id, input.ipHash, now)
  return { token, account: target }
}

/** Ends this session. The Mac then starts again on its own account, or must sign in if that is linked to an email. */
export async function signOut(db: Database, tokenHash: string, now: number): Promise<void> {
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').bind(now, tokenHash).run()
}
