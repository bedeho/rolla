// The server's routes. Everything it needs from outside (database, settings, secrets, clock,
// network) comes in through Deps, so the same code runs on Cloudflare and in tests.
import { authenticate, deleteAccount, offerFreeCredit, requestTokenHash, type FreeCredit, type FreeCreditWait } from './accounts'
import { alertOnce, noteInterest, type SendAlert } from './alerts'
import type { Config } from './config'
import { noteFeedback } from './feedback'
import { download, forgetUse, oursLink, oursPage, recordUse } from './counts'
import { accountById, HttpError, networkOf, readText, sha256, type Account, type Database } from './db'
import { handleFree, readHandle, takeHandle } from './handles'
import { listModels, openaiError, proxyResponses, type ProxyDeps } from './proxy'
import { checkCode, endedSessions, endSession, sendCode, signOut, verifyCode, type SendEmail } from './sign-in'

export interface Deps {
  db: Database
  config: Config
  /** Our OpenAI key. It never leaves the server. */
  openaiKey: string
  openaiBaseUrl: string
  /** Mixed into the hashes of network and email addresses, so the stored hashes cannot be turned back into addresses. */
  ipHashSecret: string
  /** Emails the person who runs the server. */
  sendAlert: SendAlert
  /** Emails someone who uses Rolla: their sign-in code. */
  sendEmail: SendEmail
  fetch: (url: string, init: RequestInit) => Promise<Response>
  waitUntil: (work: Promise<unknown>) => void
  now: () => number
  /** This deploy's version, which /health gives so that the check after a deploy knows it is asking the new one. */
  version?: string
  /** Receives one line of JSON per finished model request, for the server's own log. */
  log?: (line: string) => void
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })


async function body(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const text = await readText(request, maxBytes)
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch { /* Refused below. */ }
  throw new HttpError(400, 'invalid_request_error', 'The request body must be a JSON object.')
}

/** What the app shows about an account. Amounts are micro-dollars of model cost. */
export function accountView(account: Account, config: Config, wait: FreeCreditWait | null = null) {
  const remaining = Math.max(account.credit_micros, 0)
  return {
    /** Free credit left, never below zero. */
    remainingMicros: remaining,
    /** All the free credit the account was given: the full length of the app's meter. */
    grantedMicros: account.granted_micros,
    /** False when a request would be refused: for lack of credit, or because there is no handle yet. */
    usable: account.handle !== null && account.credit_micros >= config.minBalanceMicros,
    /** True when the app should warn that the credit is running low. */
    low: account.granted_micros > 0 && remaining * 100 <= account.granted_micros * config.lowCreditPercent,
    /** The verified email address. */
    email: account.email,
    /** The name the person chose, without the @; null until they have, which is the app's next question. */
    handle: account.handle,
    /**
     * For an account that has had no free credit yet because a daily limit was reached: why, and
     * from when (ms since the epoch) it can be given. The app asks again then. Null otherwise.
     */
    freeCreditWait: wait
  }
}

async function ipHash(request: Request, secret: string): Promise<string | null> {
  const ip = request.headers.get('CF-Connecting-IP')
  return ip ? sha256(`${secret}:${networkOf(ip.trim())}`) : null
}

/** Tells the owner that someone signed up and was given free credit, with how the day's budget stands. */
async function newAccountAlert(deps: Deps, account: Account, now: number): Promise<void> {
  const { db, config } = deps
  const today = await db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(delta_micros), 0) AS total FROM ledger WHERE kind = 'signup_grant' AND created_at > ?").bind(now - 24 * 3_600_000).first<{ count: number; total: number }>()
  const all = await db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE granted_at IS NOT NULL').first<{ count: number }>()
  const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`
  await alertOnce(db, `free-credit:${account.id}`, deps.sendAlert, `Rolla: @${account.handle} signed up`, [
    'Someone signed up and was given free Rolla credit.',
    '',
    `Handle: @${account.handle}`,
    `Account: ${account.id}`,
    `Credit given: ${usd(account.granted_micros)}`,
    `In the last 24 hours: ${today?.count ?? 0} new, ${usd(today?.total ?? 0)} of the ${usd(config.freeCreditDailyBudgetMicros)} budget`,
    `Accounts given free credit so far: ${all?.count ?? 0}`,
    '',
    'If it is yours or a tester\'s, open this to leave it out of the count of sign-ups:',
    await oursLink(config.serverUrl, deps.ipHashSecret, account.id)
  ].join('\n'), now)
}

/** Tells the owner, after the reply, about free credit just given, or the day's budget running out. */
function noteOffer(deps: Deps, account: Account, freeCredit: FreeCredit, now: number): void {
  if (freeCredit === 'budget-reached') {
    // Sent once a day: the owner may want to raise the budget, or look for abuse.
    const day = new Date(now).toISOString().slice(0, 10)
    deps.waitUntil(alertOnce(deps.db, `free-credit-budget:${day}`, deps.sendAlert, 'Rolla: today\'s free credit is used up',
      `The free credit budget for a day (FREE_CREDIT_DAILY_BUDGET_USD) has been handed out. New accounts get no free credit until older grants are more than 24 hours old. They are told when to expect it, and get it then.`, now))
  }
  if (freeCredit === 'granted') {
    // Once per account. The day's budget bounds how many of these there can be.
    deps.waitUntil(newAccountAlert(deps, account, now)
      .catch(error => console.error('[alert] The new account email failed:', error instanceof Error ? error.message : error)))
  }
}

/** What the phone server calls an account and this session of it. */
async function introduction(account: Account, request: Request, secret: string): Promise<{ account: string; session: string }> {
  return { account: await sha256(`${secret}:phones:${account.id}`), session: (await requestTokenHash(request))! }
}

/** Errors use OpenAI's shape, so the app reads ours and OpenAI's the same way. */
export async function handle(request: Request, deps: Deps): Promise<Response> {
  try {
    return await route(request, deps)
  } catch (error) {
    if (error instanceof HttpError) return openaiError(error.status, error.code, error.message)
    console.error('[server] Unhandled error:', error)
    return openaiError(500, 'server_error', 'Something went wrong on the Rolla server. Try again in a moment.')
  }
}

async function route(request: Request, deps: Deps): Promise<Response> {
  const { db, config } = deps
  const path = new URL(request.url).pathname
  const at = `${request.method} ${path}`
  const now = deps.now()

  if (at === 'GET /health') return json({ ok: true, version: deps.version })
  if (request.method === 'GET' && path.startsWith('/download/')) return download(request, path.slice('/download/'.length), deps, now)
  if (at === 'GET /ours' || at === 'POST /ours') return oursPage(request, db, deps.ipHashSecret)

  // Only from people who chose to share which days they open Rolla. Neither keeps, or even hashes,
  // the address it came from.
  if (at === 'POST /usage') {
    const input = await body(request, config.maxFormBytes)
    await recordUse(db, { id: input.id, version: input.version, platform: input.platform }, config, now)
    return json({ recorded: true })
  }
  if (at === 'POST /usage/stop') {
    await forgetUse(db, { id: (await body(request, config.maxFormBytes)).id })
    return json({ deleted: true })
  }

  // Rolla 0.3.17 and older start here, without an account, and show this message as it is.
  if (at === 'POST /start') throw new HttpError(403, 'sign_in_required', 'Free credit now comes with a Rolla account. Update Rolla, then sign up with your email.')

  if (at === 'POST /feedback') {
    const input = await body(request, config.maxFormBytes)
    await noteFeedback(db, { message: input.message, email: input.email, appVersion: input.appVersion, platform: input.platform, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendAlert, now)
    return json({ sent: true })
  }

  // Signing up and signing in, for an address that has an account and one that has none alike: the
  // reply to /sign-in/code never says which, so nobody can look up who uses Rolla.
  if (at === 'POST /sign-in/code') {
    const input = await body(request, config.maxFormBytes)
    return json(await sendCode(db, { email: input.email, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendEmail, now, () => checkCode(deps.ipHashSecret, deps.version ?? '')))
  }
  if (at === 'POST /sign-in/verify') {
    const input = await body(request, config.maxFormBytes)
    const result = await verifyCode(db, await requestTokenHash(request), { email: input.email, code: input.code }, config, now)
    return json({ token: result.token, account: accountView(result.account, config) })
  }

  // Everything below needs a session.
  const known = ['GET /session', 'GET /phone-session', 'POST /session/end', 'POST /session/ended', 'GET /account', 'GET /handle', 'POST /account/handle', 'POST /account/delete', 'POST /sign-out', 'POST /plan/interest', 'GET /v1/models', 'POST /v1/responses']
  if (!known.includes(at)) throw new HttpError(404, 'not_found', 'There is nothing at this address.')
  const account = await authenticate(db, request, config, now)
  /** The account as it is now. One that has not had its free credit gets it here, or is told when it will. */
  const withCredit = async () => {
    const offer = await offerFreeCredit(db, { accountId: account.id, email: account.email, ipHash: await ipHash(request, deps.ipHashSecret) }, deps.ipHashSecret, config, now)
    const latest = (await accountById(db, account.id)) ?? account
    noteOffer(deps, latest, offer.freeCredit, now)
    return { view: accountView(latest, config, offer.wait), given: offer.freeCredit === 'granted' }
  }

  if (at === 'POST /sign-out') {
    await signOut(db, (await requestTokenHash(request))!, now)
    return json({ signedOut: true })
  }
  if (at === 'POST /account/delete') {
    await deleteAccount(db, account, deps.ipHashSecret, now)
    return json({ deleted: true })
  }
  // For the phone server (phone/src/worker.ts), which brings an account's phones and computers together: a
  // name for the account, which says nothing of whose it is, and the session's hash, by which a computer
  // can end it below. A phone may ask before the account has a handle, which is chosen on the computer.
  if (at === 'GET /phone-session') return json(await introduction(account, request, deps.ipHashSecret))
  // Whether a name is free, as it is typed.
  if (at === 'GET /handle') {
    const handle = readHandle(new URL(request.url).searchParams.get('name'))
    return json({ handle, free: await handleFree(db, account.id, handle) })
  }
  if (at === 'POST /account/handle') {
    await takeHandle(db, account.id, readHandle((await body(request, config.maxFormBytes)).handle))
    return json((await withCredit()).view)
  }
  // An account without a handle is not finished: it has no credit, and nothing but the above is for it.
  if (at === 'GET /account') {
    if (account.handle === null) return json(accountView(account, config))
    // An account that missed its free credit to a daily limit gets it here once there is room: the
    // app asks again when the wait is over. freeCreditGiven tells it the credit has just arrived.
    const { view, given } = await withCredit()
    return json({ ...view, ...(given ? { freeCreditGiven: true } : {}) })
  }
  if (account.handle === null) throw new HttpError(403, 'handle_required', 'Your Rolla account needs a handle. Update Rolla, then choose one.')
  // The same for a computer, which may connect phones once the account is finished.
  if (at === 'GET /session') return json({ ok: true, ...await introduction(account, request, deps.ipHashSecret) })
  // A phone removed on the computer must not get back in with the sign-in it still has.
  if (at === 'POST /session/end') {
    await endSession(db, account.id, (await body(request, config.maxFormBytes)).session, now)
    return json({ ended: true })
  }
  // And one that signed out, or was removed on another computer, is let go of on this one.
  if (at === 'POST /session/ended') return json({ ended: await endedSessions(db, account.id, (await body(request, config.maxFormBytes)).sessions) })
  if (at === 'POST /plan/interest') {
    await noteInterest(db, account, await ipHash(request, deps.ipHashSecret), config, deps.sendAlert, now)
    return json({ noted: true })
  }
  const proxy: ProxyDeps = { db, config, openaiKey: deps.openaiKey, openaiBaseUrl: deps.openaiBaseUrl, fetch: deps.fetch, waitUntil: deps.waitUntil, now: deps.now, log: deps.log }
  if (at === 'GET /v1/models') return listModels(proxy)
  return proxyResponses(request, account, proxy)
}
