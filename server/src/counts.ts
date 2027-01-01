// Counts the people who download Rolla, sign up and keep using it, and emails the owner the numbers
// once a week. A sign-up is an account that got as far as a handle, less the owner's own, and it still
// counts when it was deleted later. Test copies of the app never call this server, so they are in none
// of the numbers (src/main/rolla-credit.ts).
import { APP_NAME, REPOSITORY_URL } from '../../src/shared/app-config'
import { alertOnce, type SendAlert } from './alerts'
import type { Config } from './config'
import { HttpError, sha256, type Database } from './db'

const DAY_MS = 86_400_000
const RELEASES = `${REPOSITORY_URL}/releases`
/** How the installers' names begin, as scripts/lib/app-config.mjs names them. */
const FILES = APP_NAME.replace(/ /g, '-')
/** The installers the website links to, by how their file names end. */
const INSTALLERS: Record<string, string> = {
  'mac-arm64.dmg': 'Mac, Apple Silicon',
  'mac-x64.dmg': 'Mac, Intel',
  'windows-x64-setup.exe': 'Windows',
  'linux-amd64.deb': 'Linux, .deb',
  'linux-x86_64.AppImage': 'Linux, AppImage'
}
const PLATFORMS: Record<string, string> = { mac: 'Mac', windows: 'Windows', linux: 'Linux', other: 'Other' }

/** A time's day in UTC, such as 2026-12-24. */
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// ---------- Downloads from the website ----------

/** A browser following a link someone clicked: not a crawler, a script, a preload or a download picking up where it stopped. */
function isClick(request: Request): boolean {
  const header = (name: string) => request.headers.get(name) ?? ''
  return header('Sec-Fetch-Mode') === 'navigate' && !header('Range') &&
    !/prefetch|prerender|preview/i.test(`${header('Sec-Purpose')} ${header('Purpose')}`) &&
    !/bot|crawl|spider|slurp|headless|preview/i.test(header('User-Agent'))
}

/**
 * GET /download/Rolla-1.2.3-mac-arm64.dmg: sends the browser on to that file on GitHub, and adds one
 * to the day's count. The download never waits for the count, or fails with it. Any other name goes
 * to the page of the latest release.
 */
export function download(request: Request, name: string, deps: { db: Database; waitUntil(work: Promise<unknown>): void }, now: number): Response {
  const [, app, version, kind] = /^(.+?)-(\d+\.\d+\.\d+)-(.+)$/.exec(name) ?? []
  const known = app === FILES && Object.hasOwn(INSTALLERS, kind)
  if (known && isClick(request)) {
    deps.waitUntil(deps.db.prepare('INSERT INTO downloads (day, kind, count) VALUES (?, ?, 1) ON CONFLICT (day, kind) DO UPDATE SET count = count + 1')
      .bind(dayOf(now), kind).run()
      .catch(error => console.error('[counts] A download was not counted:', error instanceof Error ? error.message : error)))
  }
  // Not cached: each click has to come back here.
  return new Response(null, { status: 302, headers: { Location: known ? `${RELEASES}/download/v${version}/${name}` : `${RELEASES}/latest`, 'Cache-Control': 'no-store' } })
}

// ---------- The days Rolla is opened, from people who share them ----------

function sharedId(id: unknown): string {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new HttpError(400, 'invalid_id', 'The id is not valid.')
  return id
}

/** Records that Rolla was opened today. The day's limit bounds what made-up ids can add to the table. */
export async function recordUse(db: Database, input: { id: unknown; version: unknown; platform: unknown }, config: Config, now: number): Promise<void> {
  const id = sharedId(input.id)
  if (typeof input.version !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(input.version)) throw new HttpError(400, 'invalid_version', 'The version is not valid.')
  if (typeof input.platform !== 'string' || !Object.hasOwn(PLATFORMS, input.platform)) throw new HttpError(400, 'invalid_platform', 'The platform is not valid.')
  const day = dayOf(now)
  await db.prepare('INSERT OR IGNORE INTO shared_days (id, day, version, platform) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM shared_days WHERE day = ?) < ?')
    .bind(id, day, input.version, input.platform, day, config.sharedUsePerDay).run()
}

/** Someone stopped sharing: everything they shared is deleted. */
export async function forgetUse(db: Database, input: { id: unknown }): Promise<void> {
  await db.prepare('DELETE FROM shared_days WHERE id = ?').bind(sharedId(input.id)).run()
}

// ---------- The owner's own accounts ----------

const oursKey = (secret: string, accountId: string) => sha256(`${secret}:ours:${accountId}`)

/** The page where the owner says whether an account is their own. Only the owner's emails hold its address, which the key keeps from being guessed. */
export async function oursLink(serverUrl: string, secret: string, accountId: string): Promise<string> {
  return `${serverUrl}/ours?account=${accountId}&key=${await oursKey(secret, accountId)}`
}

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
}

/**
 * GET shows the page and POST changes the answer, so a mail program that opens links to check them
 * changes nothing.
 */
export async function oursPage(request: Request, db: Database, secret: string): Promise<Response> {
  const query = new URL(request.url).searchParams
  const id = query.get('account') ?? ''
  const row = query.get('key') === await oursKey(secret, id)
    ? await db.prepare('SELECT created_at, ours FROM accounts WHERE id = ?').bind(id).first<{ created_at: number; ours: number }>()
    : null
  if (!row) throw new HttpError(404, 'not_found', 'There is nothing at this address.')
  let ours = row.ours === 1
  if (request.method === 'POST') {
    ours = !ours
    await db.prepare('UPDATE accounts SET ours = ? WHERE id = ?').bind(ours ? 1 : 0, id).run()
  }
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rolla: an account</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111512;color:#eff1ed;font:16px/1.6 system-ui,sans-serif}main{max-width:420px;padding:24px}h1{margin:0 0 8px;font-size:22px}p{margin:0 0 20px;color:#aeb7ad}button{padding:11px 16px;border:1px solid #4a5747;border-radius:9px;background:none;color:#dfe7dc;font:700 15px system-ui,sans-serif;cursor:pointer}</style></head>
<body><main><h1>${ours ? 'This account is yours' : 'This account counts as a sign-up'}</h1>
<p>It was made on ${stamp(row.created_at)} UTC. ${ours ? 'It is left out of the count of sign-ups.' : 'If it is yours or a tester\'s, leave it out of the count.'}</p>
<form method="post"><button>${ours ? 'Count it after all' : 'It\'s mine, leave it out'}</button></form></main></body></html>`, { headers: PAGE_HEADERS })
}

// ---------- The weekly email ----------

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const date = (ms: number) => { const at = new Date(ms); return `${WEEKDAYS[at.getUTCDay()]} ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}` }
const stamp = (ms: number) => `${date(ms)} at ${new Date(ms).toISOString().slice(11, 16)}`
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
/** The last Monday at 00:00 UTC, today's included. */
const monday = (now: number) => { const today = Math.floor(now / DAY_MS) * DAY_MS; return today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS }
/** New accounts listed one by one in the email. */
const LISTED = 25

/** The numbers of the week that ended at `end`, a Monday at 00:00 UTC. */
export async function weeklyNumbers(db: Database, end: number, link: (accountId: string) => Promise<string>): Promise<{ subject: string; text: string }> {
  const start = end - 7 * DAY_MS
  const before = start - 7 * DAY_MS
  const count = async (sql: string, ...values: unknown[]) => (await db.prepare(sql).bind(...values).first<{ count: number }>())?.count ?? 0

  const downloads = (await db.prepare('SELECT kind, SUM(count) AS count FROM downloads WHERE day >= ? AND day < ? GROUP BY kind ORDER BY count DESC').bind(dayOf(start), dayOf(end)).all<{ kind: string; count: number }>()).results
  const downloaded = downloads.reduce((sum, row) => sum + row.count, 0)
  const downloadedBefore = await count('SELECT COALESCE(SUM(count), 0) AS count FROM downloads WHERE day >= ? AND day < ?', dayOf(before), dayOf(start))

  const person = '(handle IS NOT NULL OR deleted_at IS NOT NULL)'
  const signUps = `SELECT COUNT(*) AS count FROM accounts WHERE ours = 0 AND ${person} AND created_at >= ? AND created_at < ?`
  const signedUp = await count(signUps, start, end)
  const signedUpBefore = await count(signUps, before, start)
  const signedUpEver = await count(signUps, 0, end)
  const own = await count(`SELECT COUNT(*) AS count FROM accounts WHERE ours = 1 AND ${person}`)
  const accounts = (await db.prepare(`SELECT id, created_at, handle, (SELECT COUNT(*) FROM requests r WHERE r.account_id = accounts.id) AS asked
    FROM accounts WHERE ours = 0 AND ${person} AND created_at >= ? AND created_at < ? ORDER BY created_at DESC LIMIT ?`).bind(start, end, LISTED).all<{ id: string; created_at: number; handle: string | null; asked: number }>()).results

  // One row per computer that shared this week, with whether it had shared an earlier day too.
  const sharing = (await db.prepare(`SELECT platform, MAX(day) AS day, (SELECT COUNT(*) FROM shared_days e WHERE e.id = s.id AND e.day < ?) AS days
    FROM shared_days s WHERE day >= ? AND day < ? GROUP BY id`).bind(dayOf(end), dayOf(start), dayOf(end)).all<{ platform: string; day: string; days: number }>()).results
  const cameBack = sharing.filter(row => row.days > 1).length
  const platforms = Object.entries(PLATFORMS).map(([key, name]) => ({ name, count: sharing.filter(row => row.platform === key).length })).filter(row => row.count)

  const lines = [
    `Rolla, ${date(start)} to ${date(end - DAY_MS)}.`,
    '',
    `Downloads from the website: ${downloaded} (the week before: ${downloadedBefore})`,
    ...downloads.map(row => `  ${INSTALLERS[row.kind] ?? row.kind}: ${row.count}`),
    '',
    `New sign-ups: ${signedUp} (the week before: ${signedUpBefore}). ${signedUpEver} so far.`,
    ...(own ? [`  Left out: ${plural(own, 'account')} of yours.`] : []),
    '',
    `Opened Rolla, of the people who share it: ${plural(sharing.length, 'computer')}${platforms.length ? ` (${platforms.map(row => `${row.name} ${row.count}`).join(', ')})` : ''}`,
    `  Came back, having opened it on more than one day: ${cameBack}`
  ]
  if (accounts.length) {
    lines.push('', 'The new accounts, by when they signed up (UTC). Open the address of one that is yours to leave it out.')
    for (const row of accounts) lines.push(`  ${row.handle ? `@${row.handle}` : 'Deleted since'}, ${stamp(row.created_at)}, ${row.asked ? plural(row.asked, 'AI request') : 'no AI requests'}`, `    ${await link(row.id)}`)
    if (signedUp > accounts.length) lines.push(`  And ${signedUp - accounts.length} more.`)
  }
  return { subject: `Rolla: ${plural(downloaded, 'download')} and ${plural(signedUp, 'new sign-up')} last week`, text: lines.join('\n') }
}

/** Run once a day by the Worker's cron trigger: deletes shared days kept long enough, and on Mondays emails last week's numbers. */
export async function runCounts(db: Database, config: Config, send: SendAlert, secret: string, now: number): Promise<void> {
  try { await db.prepare('DELETE FROM shared_days WHERE day < ?').bind(dayOf(now - config.sharedUseKeptDays * DAY_MS)).run() }
  catch (error) { console.error('[counts] Old shared days could not be removed:', error instanceof Error ? error.message : error) }
  const end = monday(now)
  // On Tuesday too, for a Monday whose email failed. alertOnce sends each week's only once.
  if (now - end >= 2 * DAY_MS) return
  try {
    const { subject, text } = await weeklyNumbers(db, end, id => oursLink(config.serverUrl, secret, id))
    await alertOnce(db, `weekly-numbers:${dayOf(end)}`, send, subject, text, now)
  } catch (error) { console.error('[counts] The weekly numbers failed:', error instanceof Error ? error.message : error) }
}
