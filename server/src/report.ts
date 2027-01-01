// The daily job: emails the owner what the last 24 hours of requests cost and how they ended, and
// removes what has been kept long enough: request text, and sign-in codes. Everything in the email is
// read from the request log.
import { forgetOld } from './accounts'
import { alertOnce, type SendAlert } from './alerts'
import type { Config } from './config'
import type { Database } from './db'
import { pruneContent } from './request-log'

const DAY_MS = 86_400_000
/** Outcomes that mean something went wrong, for the person or for the server. */
const FAILURES = ['incomplete', 'failed', 'cut_off', 'unsettled', 'upstream_error', 'upstream_unreachable', 'service_unavailable', 'server_error', 'rejected']

const usd = (micros: number | null | undefined) => `$${((micros ?? 0) / 1_000_000).toFixed(4)}`
const seconds = (ms: number | null | undefined) => `${((ms ?? 0) / 1000).toFixed(1)} s`
const whole = (value: number | null | undefined) => Math.round(value ?? 0).toLocaleString('en-US')

/** The report's text for the 24 hours ending at `now`, or null when no request was made in them. */
export async function dailyReport(db: Database, config: Config, now: number): Promise<string | null> {
  const window = [now - DAY_MS, now]
  const during = 'created_at > ? AND created_at <= ?'
  const outcomes = (await db.prepare(`SELECT outcome, COUNT(*) AS count, COALESCE(SUM(cost_micros), 0) AS cost FROM requests WHERE ${during} GROUP BY outcome ORDER BY count DESC`).bind(...window).all<{ outcome: string; count: number; cost: number }>()).results
  const requests = outcomes.reduce((sum, row) => sum + row.count, 0)
  if (!requests) return null

  const totals = await db.prepare(
    `SELECT COUNT(DISTINCT account_id) AS accounts, COALESCE(SUM(cost_micros), 0) AS cost, COALESCE(SUM(charged_micros), 0) AS charged,
       COALESCE(SUM(input_tokens), 0) AS input, COALESCE(SUM(cached_tokens), 0) AS cached, COALESCE(SUM(output_tokens), 0) AS output,
       COALESCE(SUM(reasoning_tokens), 0) AS reasoning, COALESCE(SUM(estimated), 0) AS estimated, COALESCE(SUM(client_left), 0) AS hung_up,
       COALESCE(SUM(unsettled), 0) AS unsettled, COALESCE(SUM(CASE WHEN unsettled = 1 THEN charged_micros END), 0) AS reserve
     FROM requests WHERE ${during}`
  ).bind(...window).first<Record<string, number>>()
  const answered = `${during} AND outcome = 'completed' AND total_ms IS NOT NULL`
  const speed = await db.prepare(`SELECT COUNT(*) AS count, AVG(total_ms) AS total, AVG(first_output_ms) AS first, AVG(upstream_ms) AS upstream, MAX(total_ms) AS slowest FROM requests WHERE ${answered}`).bind(...window).first<Record<string, number | null>>()
  const p95 = speed?.count ? await db.prepare(`SELECT total_ms FROM requests WHERE ${answered} ORDER BY total_ms LIMIT 1 OFFSET ?`).bind(...window, Math.min(Math.floor(speed.count * 0.95), speed.count - 1)).first<{ total_ms: number }>() : null
  const errors = (await db.prepare(`SELECT outcome, COALESCE(error_code, incomplete_reason, '') AS code, COUNT(*) AS count FROM requests WHERE ${during} AND outcome IN (${FAILURES.map(() => '?').join(', ')}) GROUP BY outcome, code ORDER BY count DESC LIMIT 10`).bind(...window, ...FAILURES).all<{ outcome: string; code: string; count: number }>()).results
  const accounts = (await db.prepare(`SELECT account_id, COUNT(*) AS count, COALESCE(SUM(cost_micros), 0) AS cost FROM requests WHERE ${during} GROUP BY account_id ORDER BY cost DESC LIMIT 5`).bind(...window).all<{ account_id: string; count: number; cost: number }>()).results
  const prompts = (await db.prepare(`SELECT COALESCE(prompt_hash, 'none') AS hash, COUNT(*) AS count, COALESCE(SUM(cost_micros), 0) AS cost, AVG(input_tokens) AS input, AVG(output_tokens) AS output FROM requests WHERE ${during} AND cost_micros IS NOT NULL GROUP BY hash ORDER BY cost DESC LIMIT 5`).bind(...window).all<{ hash: string; count: number; cost: number; input: number; output: number }>()).results
  const dearest = (await db.prepare(`SELECT id, cost_micros, input_tokens, cached_tokens, output_tokens, total_ms FROM requests WHERE ${during} AND cost_micros IS NOT NULL ORDER BY cost_micros DESC LIMIT 3`).bind(...window).all<{ id: string; cost_micros: number; input_tokens: number; cached_tokens: number; output_tokens: number; total_ms: number | null }>()).results
  const grants = await db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(delta_micros), 0) AS total FROM ledger WHERE kind = 'signup_grant' AND created_at > ? AND created_at <= ?").bind(...window).first<{ count: number; total: number }>()
  const ever = await db.prepare('SELECT COALESCE(SUM(cost_micros), 0) AS cost FROM usage').first<{ cost: number }>()
  const everReserve = await db.prepare("SELECT COALESCE(-SUM(delta_micros), 0) AS total FROM ledger WHERE ref LIKE 'unsettled:%'").first<{ total: number }>()
  // Accounts without an address are from before they needed one: nobody can spend what is left on them.
  const owed = await db.prepare('SELECT COALESCE(SUM(MAX(credit_micros, 0)), 0) AS total FROM accounts WHERE email IS NOT NULL').first<{ total: number }>()

  const failed = outcomes.filter(row => FAILURES.includes(row.outcome)).reduce((sum, row) => sum + row.count, 0)
  const lines = [
    `Rolla credit, the 24 hours to ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
    '',
    `Spent at OpenAI: ${usd(totals?.cost)} over ${whole(requests)} requests from ${whole(totals?.accounts)} accounts (charged to accounts: ${usd(totals?.charged)}).`,
    `Tokens: ${whole(totals?.input)} input (${whole(totals?.cached)} cached), ${whole(totals?.output)} output (${whole(totals?.reasoning)} thinking).`,
    `Failed or refused: ${whole(failed)} of ${whole(requests)}.`,
    `Charged by estimate: ${whole(totals?.estimated)}. Charged the most they could have cost, because they never reported back: ${whole(totals?.unsettled)} (${usd(totals?.reserve)}; what OpenAI charged for these is not known). The app hung up early: ${whole(totals?.hung_up)}.`,
    '',
    'How requests ended:',
    ...outcomes.map(row => `  ${row.outcome}: ${whole(row.count)} (${usd(row.cost)})`),
    ''
  ]
  if (speed?.count) lines.push(`Completed answers took ${seconds(speed.total)} on average, ${seconds(p95?.total_ms)} at the 95th percentile, ${seconds(speed.slowest)} at most. OpenAI began to answer after ${seconds(speed.upstream)}; the first piece of a streamed reply came after ${seconds(speed.first)}.`, '')
  if (errors.length) lines.push('What went wrong:', ...errors.map(row => `  ${row.outcome}${row.code ? ` / ${row.code}` : ''}: ${whole(row.count)}`), '')
  lines.push('Cost by system prompt (hash in the prompts table):', ...prompts.map(row => `  ${row.hash.slice(0, 12)}: ${usd(row.cost)} over ${whole(row.count)} requests, ${whole(row.input)} input and ${whole(row.output)} output tokens each on average`), '')
  lines.push('Accounts that cost the most:', ...accounts.map(row => `  ${row.account_id}: ${usd(row.cost)} over ${whole(row.count)} requests`), '')
  lines.push('Dearest requests:', ...dearest.map(row => `  ${row.id}: ${usd(row.cost_micros)}, ${whole(row.input_tokens)} input (${whole(row.cached_tokens)} cached), ${whole(row.output_tokens)} output, ${seconds(row.total_ms)}`), '')
  lines.push(
    `Free credit given to new accounts: ${usd(grants?.total)} to ${whole(grants?.count)} (daily budget ${usd(config.freeCreditDailyBudgetMicros)}).`,
    `Free credit not yet used, across all accounts: ${usd(owed?.total)}.`,
    `Spent at OpenAI since the start: ${usd(ever?.cost)}, plus ${usd(everReserve?.total)} charged to accounts for requests whose real cost is not known.`
  )
  return lines.join('\n')
}

/** Run once a day by the Worker's cron trigger. */
export async function runDaily(db: Database, config: Config, send: SendAlert, now: number): Promise<void> {
  try {
    const text = await dailyReport(db, config, now)
    if (text) await alertOnce(db, `daily-report:${new Date(now).toISOString().slice(0, 10)}`, send, 'Rolla: yesterday\'s spend and failures', text, now)
  } catch (error) { console.error('[report] The daily report failed:', error instanceof Error ? error.message : error) }
  try { await pruneContent(db, config.requestContentDays, now) }
  catch (error) { console.error('[report] Old request text could not be removed:', error instanceof Error ? error.message : error) }
  try { await forgetOld(db, now) }
  catch (error) { console.error('[report] Old sign-in codes could not be removed:', error instanceof Error ? error.message : error) }
}
