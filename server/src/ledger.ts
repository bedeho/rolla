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
 * The hold it places is removed by charge() or release(), or expires by itself after holdMs.
 */
export async function admit(db: Database, accountId: string, limits: { minBalanceMicros: number; maxConcurrent: number; holdMs: number }, now: number): Promise<Admission> {
  const holdId = newId('hold')
  const placed = await db.prepare(
    `INSERT INTO holds (id, account_id, expires_at)
     SELECT ?, a.id, ? FROM accounts a
     WHERE a.id = ? AND a.credit_micros >= ?
       AND (SELECT COUNT(*) FROM holds h WHERE h.account_id = a.id AND h.expires_at > ?) < ?`
  ).bind(holdId, now + limits.holdMs, accountId, limits.minBalanceMicros, now, limits.maxConcurrent).run()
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
}

/**
 * Charges a finished request, records the usage and removes the hold. The balance may end below
 * zero, by the part of this one request that the credit did not cover.
 */
export async function charge(db: Database, accountId: string, input: Charge, now: number): Promise<void> {
  const amount = Math.max(input.chargedMicros, 0)
  const usageId = newId('use')
  await db.batch([
    db.prepare("INSERT INTO ledger (id, account_id, created_at, kind, delta_micros, ref, note) VALUES (?, ?, ?, 'usage', ?, ?, ?)")
      .bind(newId('led'), accountId, now, -amount, `usage:${usageId}`, input.model),
    db.prepare('UPDATE accounts SET credit_micros = credit_micros - ? WHERE id = ?').bind(amount, accountId),
    db.prepare('INSERT INTO usage (id, account_id, created_at, model, input_tokens, cached_tokens, cache_write_tokens, output_tokens, cost_micros, charged_micros, response_id, estimated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(usageId, accountId, now, input.model, input.usage.inputTokens, input.usage.cachedTokens, input.usage.cacheWriteTokens, input.usage.outputTokens, input.costMicros, amount, input.responseId, input.estimated ? 1 : 0),
    db.prepare('DELETE FROM holds WHERE id = ?').bind(input.holdId)
  ])
}
