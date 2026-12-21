// Every change to an account's balance goes through here, so the ledger always explains the
// balance. Each function runs as one transaction.
import { newId, type Database } from './db'
import type { TokenUsage } from './money'

/**
 * Adds credit to an account (or takes it away, with a negative amount). ref makes it happen once:
 * a second call with the same ref changes nothing and returns false.
 */
export async function adjust(db: Database, accountId: string, entry: { kind: string; deltaMicros: number; ref?: string; note?: string }, now: number): Promise<boolean> {
  const id = newId('led')
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO ledger (id, account_id, created_at, kind, delta_micros, ref, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, accountId, now, entry.kind, entry.deltaMicros, entry.ref ?? null, entry.note ?? null),
    // Applies only when the entry above was written, so a repeated ref cannot pay twice.
    db.prepare('UPDATE accounts SET credit_micros = credit_micros + ? WHERE id = ? AND EXISTS (SELECT 1 FROM ledger WHERE id = ?)')
      .bind(entry.deltaMicros, accountId, id)
  ])
  return (await db.prepare('SELECT 1 AS found FROM ledger WHERE id = ?').bind(id).first()) !== null
}

export type Admission = { admitted: true; holdId: string } | { admitted: false; reason: 'no-credit' | 'too-many-requests' }

/**
 * Lets a request through when the account has credit left and is not already running too many.
 * The hold it places is removed by charge() or release(). A hold that is still there when it
 * expires belongs to a request that never reported its usage, so the account is charged the hold's
 * reserve, the most that request could have cost, the next time it asks. Otherwise a request cut
 * off before it was charged would be free.
 */
export async function admit(db: Database, accountId: string, limits: { minBalanceMicros: number; maxConcurrent: number; holdMs: number; reserveMicros: number }, now: number): Promise<Admission> {
  await db.batch([
    db.prepare(`INSERT INTO ledger (id, account_id, created_at, kind, delta_micros, ref, note)
      SELECT 'led_' || lower(hex(randomblob(16))), h.account_id, ?, 'usage', -h.reserve_micros, 'unsettled:' || h.id, 'A request that never reported its usage'
      FROM holds h WHERE h.account_id = ? AND h.expires_at <= ? AND h.reserve_micros > 0`).bind(now, accountId, now),
    db.prepare('UPDATE accounts SET credit_micros = credit_micros - (SELECT COALESCE(SUM(reserve_micros), 0) FROM holds WHERE account_id = ? AND expires_at <= ?) WHERE id = ?').bind(accountId, now, accountId),
    // The request log says so too: such a request stays charged its reserve, whatever arrives later.
    db.prepare(`UPDATE requests SET unsettled = 1, outcome = CASE WHEN outcome = 'running' THEN 'unsettled' ELSE outcome END,
      charged_micros = (SELECT h.reserve_micros FROM holds h WHERE h.id = requests.hold_id)
      WHERE hold_id IN (SELECT id FROM holds WHERE account_id = ? AND expires_at <= ? AND reserve_micros > 0)`).bind(accountId, now),
    db.prepare('DELETE FROM holds WHERE account_id = ? AND expires_at <= ?').bind(accountId, now)
  ])
  const holdId = newId('hold')
  const placed = await db.prepare(
    `INSERT INTO holds (id, account_id, expires_at, reserve_micros)
     SELECT ?, a.id, ?, ? FROM accounts a
     WHERE a.id = ? AND a.credit_micros >= ?
       AND (SELECT COUNT(*) FROM holds h WHERE h.account_id = a.id AND h.expires_at > ?) < ?`
  ).bind(holdId, now + limits.holdMs, Math.max(Math.round(limits.reserveMicros), 0), accountId, limits.minBalanceMicros, now, limits.maxConcurrent).run()
  if (placed.meta.changes === 1) return { admitted: true, holdId }
  const account = await db.prepare('SELECT credit_micros FROM accounts WHERE id = ?').bind(accountId).first<{ credit_micros: number }>()
  return { admitted: false, reason: account && account.credit_micros >= limits.minBalanceMicros ? 'too-many-requests' : 'no-credit' }
}

/** Removes the hold of a request that cost nothing, such as one the provider refused. */
export async function release(db: Database, holdId: string): Promise<void> {
  await db.prepare('DELETE FROM holds WHERE id = ?').bind(holdId).run()
}

export interface Charge {
  holdId: string
  model: string
  usage: TokenUsage
  costMicros: number
  chargedMicros: number
  responseId: string | null
  estimated: boolean
  /** The row of the request log this charge belongs to. */
  requestId?: string
}

/**
 * Charges a finished request, records the usage and removes the hold. The balance may end below
 * zero, by the part of this one request that the credit did not cover. A request whose hold is
 * gone was already charged its reserve (see admit), and is not charged twice.
 */
export async function charge(db: Database, accountId: string, input: Charge, now: number): Promise<void> {
  const amount = Math.max(input.chargedMicros, 0)
  const usageId = newId('use')
  const held = 'EXISTS (SELECT 1 FROM holds WHERE id = ?)'
  await db.batch([
    db.prepare(`INSERT INTO ledger (id, account_id, created_at, kind, delta_micros, ref, note) SELECT ?, ?, ?, 'usage', ?, ?, ? WHERE ${held}`)
      .bind(newId('led'), accountId, now, -amount, `usage:${usageId}`, input.model, input.holdId),
    db.prepare(`UPDATE accounts SET credit_micros = credit_micros - ? WHERE id = ? AND ${held}`).bind(amount, accountId, input.holdId),
    db.prepare(`INSERT INTO usage (id, account_id, created_at, model, input_tokens, cached_tokens, output_tokens, cost_micros, charged_micros, response_id, estimated, request_id) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${held}`)
      .bind(usageId, accountId, now, input.model, input.usage.inputTokens, input.usage.cachedTokens, input.usage.outputTokens, input.costMicros, amount, input.responseId, input.estimated ? 1 : 0, input.requestId ?? null, input.holdId),
    db.prepare('DELETE FROM holds WHERE id = ?').bind(input.holdId)
  ])
}
