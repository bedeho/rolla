// The server's routes. Everything it needs from outside (database, settings, secrets, clock,
// network) comes in through Deps, so the same code runs on Cloudflare and in tests.
import { authenticate, offerFreeCredit, requestTokenHash, start, type FreeCredit, type FreeCreditWait } from './accounts'
import { alertOnce, noteInterest, type SendAlert } from './alerts'
import type { Config } from './config'
import { noteFeedback } from './feedback'
import { download, forgetUse, oursLink, oursPage, recordUse } from './counts'
import { accountById, HttpError, networkOf, readText, sha256, type Account, type Database } from './db'
import { listModels, openaiError, proxyResponses, type ProxyDeps } from './proxy'
import { sendCode, signOut, verifyCode, type SendEmail } from './sign-in'

export interface Deps {
  db: Database
  config: Config
  /** Our OpenAI key. It never leaves the server. */
  openaiKey: string
  openaiBaseUrl: string
  /** Mixed into network-address hashes, so the stored hashes cannot be turned back into addresses. */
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
    /** False when a request would be refused for lack of credit. */
    usable: account.credit_micros >= config.minBalanceMicros,
    /** True when the app should warn that the credit is running low. */
    low: account.granted_micros > 0 && remaining * 100 <= account.granted_micros * config.lowCreditPercent,
    /** The verified email address the account is linked to; null until the person signs in. */
    email: account.email,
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

/** Tells the owner that a new computer was given free credit, with how the day's budget stands. */
async function newAccountAlert(deps: Deps, account: Account, now: number): Promise<void> {
  const { db, config } = deps
  const today = await db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(delta_micros), 0) AS total FROM ledger WHERE kind = 'signup_grant' AND created_at > ?").bind(now - 24 * 3_600_000).first<{ count: number; total: number }>()
  const all = await db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE granted_at IS NOT NULL').first<{ count: number }>()
  const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`
  await alertOnce(db, `free-credit:${account.id}`, deps.sendAlert, 'Rolla: a new computer started on free credit', [
    'A new computer was given free Rolla credit.',
    '',
    `Account: ${account.id}`,
    `Credit given: ${usd(account.granted_micros)}`,
    `In the last 24 hours: ${today?.count ?? 0} new, ${usd(today?.total ?? 0)} of the ${usd(config.freeCreditDailyBudgetMicros)} budget`,
    `Computers given free credit so far: ${all?.count ?? 0}`,
    '',
    'If it is yours, open this to leave it out of the count of installs:',
    await oursLink(config.serverUrl, deps.ipHashSecret, account.id)
  ].join('\n'), now)
}

/** Tells the owner, after the reply, about free credit just given, or the day's budget running out. */
function noteOffer(deps: Deps, account: Account, freeCredit: FreeCredit, now: number): void {
  if (freeCredit === 'budget-reached') {
    // Sent once a day: the owner may want to raise the budget, or look for abuse.
    const day = new Date(now).toISOString().slice(0, 10)
    deps.waitUntil(alertOnce(deps.db, `free-credit-budget:${day}`, deps.sendAlert, 'Rolla: today\'s free credit is used up',
      `The free credit budget for a day (FREE_CREDIT_DAILY_BUDGET_USD) has been handed out. New devices get no free credit until older grants are more than 24 hours old. They are told when to expect it, and get it then.`, now))
  }
  if (freeCredit === 'granted') {
    // Once per account. The day's budget bounds how many of these there can be.
    deps.waitUntil(newAccountAlert(deps, account, now)
      .catch(error => console.error('[alert] The new account email failed:', error instanceof Error ? error.message : error)))
  }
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
  if (at === 'GET /computer' || at === 'POST /computer') return oursPage(request, db, deps.ipHashSecret)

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

  if (at === 'POST /start') {
    const input = await body(request, config.maxFormBytes)
    const result = await start(db, { device: input.device, ipHash: await ipHash(request, deps.ipHashSecret) }, config, now)
    noteOffer(deps, result.account, result.freeCredit, now)
    return json({ token: result.token, freeCredit: result.freeCredit, account: accountView(result.account, config, result.wait) })
  }

  if (at === 'POST /feedback') {
    const input = await body(request, config.maxFormBytes)
    await noteFeedback(db, { message: input.message, email: input.email, appVersion: input.appVersion, platform: input.platform, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendAlert, now)
    return json({ sent: true })
  }

  // Signing in works with or without a session: a Mac whose own account is linked to an email gets
  // none from /start. Codes are limited per address and per network instead.
  if (at === 'POST /sign-in/code') {
    const input = await body(request, config.maxFormBytes)
    return json(await sendCode(db, { email: input.email, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendEmail, now))
  }
  if (at === 'POST /sign-in/verify') {
    const input = await body(request, config.maxFormBytes)
    const tokenHash = await requestTokenHash(request)
    const current = tokenHash ? await authenticate(db, request, config, now).catch(() => null) : null
    const result = await verifyCode(db, current && tokenHash ? { account: current, tokenHash } : null, { email: input.email, code: input.code, ipHash: await ipHash(request, deps.ipHashSecret) }, config, now)
    return json({ token: result.token, account: accountView((await accountById(db, result.account.id)) ?? result.account, config) })
  }

  // Everything below needs a session.
  const known = ['GET /account', 'POST /sign-out', 'POST /plan/interest', 'GET /v1/models', 'POST /v1/responses']
  if (!known.includes(at)) throw new HttpError(404, 'not_found', 'There is nothing at this address.')
  const account = await authenticate(db, request, config, now)

  if (at === 'GET /account') {
    // An account that missed its free credit to a daily limit gets it here once there is room: the
    // app asks again when the wait is over. freeCreditGiven tells it the credit has just arrived.
    const offer = await offerFreeCredit(db, account.id, await ipHash(request, deps.ipHashSecret), config, now)
    const latest = (await accountById(db, account.id)) ?? account
    noteOffer(deps, latest, offer.freeCredit, now)
    return json({ ...accountView(latest, config, offer.wait), ...(offer.freeCredit === 'granted' ? { freeCreditGiven: true } : {}) })
  }
  if (at === 'POST /sign-out') {
    await signOut(db, (await requestTokenHash(request))!, now)
    return json({ signedOut: true })
  }
  if (at === 'POST /plan/interest') {
    const input = await body(request, config.maxFormBytes)
    await noteInterest(db, account, { email: input.email, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendAlert, now)
    return json({ noted: true })
  }
  const proxy: ProxyDeps = { db, config, openaiKey: deps.openaiKey, openaiBaseUrl: deps.openaiBaseUrl, fetch: deps.fetch, waitUntil: deps.waitUntil, now: deps.now, log: deps.log }
  if (at === 'GET /v1/models') return listModels(proxy)
  return proxyResponses(request, account, proxy)
}
