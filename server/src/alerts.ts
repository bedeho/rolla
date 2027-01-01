// Emails to the person who runs the server, and the request for a paid plan that triggers one.
// The paid plan does not exist yet: asking for it only records the interest and sends the alert.
import type { Account, Database } from './db'
import type { Config } from './config'

/** replyTo makes the owner's reply go to someone else, such as the person who sent feedback. */
export type SendAlert = (subject: string, text: string, options?: { replyTo?: string }) => Promise<void>

const DAY_MS = 24 * 3_600_000

/** Sends an alert unless one with the same key went out before. A failed send is logged, never thrown. */
export async function alertOnce(db: Database, key: string, send: SendAlert, subject: string, text: string, now: number): Promise<void> {
  const first = await db.prepare('INSERT OR IGNORE INTO alerts (key, sent_at) VALUES (?, ?)').bind(key, now).run()
  if (first.meta.changes !== 1) return
  try { await send(subject, text) } catch (error) {
    console.error(`[alert] "${subject}" could not be sent:`, error instanceof Error ? error.message : error)
    // Forget the attempt, so the next occasion tries again.
    await db.prepare('DELETE FROM alerts WHERE key = ?').bind(key).run()
  }
}

const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`

/** Records that an account asked for the paid plan, and tells the owner: once per account. */
export async function noteInterest(db: Database, account: Account, ipHash: string | null, config: Config, send: SendAlert, now: number): Promise<void> {
  if (await db.prepare('SELECT 1 AS found FROM plan_interest WHERE account_id = ?').bind(account.id).first()) return
  if (ipHash) {
    const recent = await db.prepare('SELECT COUNT(*) AS count FROM plan_interest WHERE ip_hash = ? AND created_at > ?').bind(ipHash, now - DAY_MS).first<{ count: number }>()
    // Still answered as noted: there is nothing the person can do about it, and nothing is lost.
    if ((recent?.count ?? 0) >= config.planInterestPerIpPerDay) return
  }
  await db.prepare('INSERT OR IGNORE INTO plan_interest (account_id, created_at, email, ip_hash) VALUES (?, ?, ?, ?)').bind(account.id, now, account.email, ipHash).run()
  const total = (await db.prepare('SELECT COUNT(*) AS count FROM plan_interest').first<{ count: number }>())?.count ?? 0
  const used = account.granted_micros - account.credit_micros
  await alertOnce(db, `plan-interest:${account.id}`, send, 'Someone asked for the Rolla plan',
    [
      'A Rolla user asked for the paid plan.',
      '',
      `Email: ${account.email}`,
      `Handle: @${account.handle}`,
      `Account: ${account.id}`,
      `Free credit used: ${usd(Math.max(used, 0))} of ${usd(account.granted_micros)}`,
      `Using Rolla since: ${new Date(account.created_at).toISOString().slice(0, 10)}`,
      `People who have asked so far: ${total}`
    ].join('\n'), now)
}
