// The server's routes. Everything it needs from outside (database, settings, secrets, clock,
// network) comes in through Deps, so the same code runs on Cloudflare and in tests.
import { authenticate, requestTokenHash, start } from './accounts'
import { alertOnce, noteInterest, type SendAlert } from './alerts'
import { catalogRoute, type CatalogDeps } from './catalog'
import type { Config } from './config'
import { noteFeedback } from './feedback'
import { accountById, HttpError, sha256, type Account, type Database } from './db'
import { anthropicError, listModels, openaiError, proxyMessages, proxyResponses, type ProxyDeps } from './proxy'
import { sendCode, signOut, verifyCode, type SendEmail } from './sign-in'

export interface Deps {
  db: Database
  config: Config
  /** Our OpenAI key. It never leaves the server. */
  openaiKey: string
  openaiBaseUrl: string
  /** Our Anthropic key, which never leaves the server either. Null when Claude is not offered with credit. */
  anthropicKey: string | null
  anthropicBaseUrl: string
  /** Mixed into network-address hashes, so the stored hashes cannot be turned back into addresses. */
  ipHashSecret: string
  /** Emails the person who runs the server. */
  sendAlert: SendAlert
  /** Emails someone who uses Rolla: their sign-in code. */
  sendEmail: SendEmail
  /** Where the store catalogue is kept. Without it, /catalog/ answers that there is none. */
  catalog?: CatalogDeps
  fetch: (url: string, init: RequestInit) => Promise<Response>
  waitUntil: (work: Promise<unknown>) => void
  now: () => number
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/**
 * Errors use OpenAI's shape, so the app reads ours and OpenAI's the same way; on /v1/messages they
 * use Anthropic's, which the app's Anthropic client reads there.
 */
const errorResponse = (request: Request, status: number, code: string, message: string) =>
  (new URL(request.url).pathname === '/v1/messages' ? anthropicError : openaiError)(status, code, message)

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await request.json()
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch { /* Refused below. */ }
  throw new HttpError(400, 'invalid_request_error', 'The request body must be a JSON object.')
}

/** What the app shows about an account. Amounts are micro-dollars of model cost. */
export function accountView(account: Account, config: Config) {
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
    email: account.email
  }
}

async function ipHash(request: Request, secret: string): Promise<string | null> {
  const ip = request.headers.get('CF-Connecting-IP')
  return ip ? sha256(`${secret}:${ip}`) : null
}

export async function handle(request: Request, deps: Deps): Promise<Response> {
  try {
    return await route(request, deps)
  } catch (error) {
    if (error instanceof HttpError) return errorResponse(request, error.status, error.code, error.message)
    console.error('[server] Unhandled error:', error instanceof Error ? error.stack ?? error.message : error)
    return errorResponse(request, 500, 'server_error', 'Something went wrong on the Rolla server. Try again in a moment.')
  }
}

async function route(request: Request, deps: Deps): Promise<Response> {
  const { db, config } = deps
  const path = new URL(request.url).pathname
  const at = `${request.method} ${path}`
  const now = deps.now()

  if (at === 'GET /health') return json({ ok: true })
  if (path.startsWith('/catalog/')) return catalogRoute(request, deps.catalog)

  if (at === 'POST /start') {
    const input = await body(request)
    const result = await start(db, { device: input.device, ipHash: await ipHash(request, deps.ipHashSecret) }, config, now)
    if (result.freeCredit === 'budget-reached') {
      // Sent once a day, after the reply: the owner may want to raise the budget, or look for abuse.
      const day = new Date(now).toISOString().slice(0, 10)
      deps.waitUntil(alertOnce(db, `free-credit-budget:${day}`, deps.sendAlert, 'Rolla: today\'s free credit is used up',
        `The free credit budget for a day (FREE_CREDIT_DAILY_BUDGET_USD) has been handed out. New devices get no free credit until older grants are more than 24 hours old.`, now))
    }
    return json({ token: result.token, freeCredit: result.freeCredit, account: accountView(result.account, config) })
  }

  if (at === 'POST /feedback') {
    const input = await body(request)
    await noteFeedback(db, { message: input.message, email: input.email, appVersion: input.appVersion, platform: input.platform, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendAlert, now)
    return json({ sent: true })
  }

  // Signing in works with or without a session: a Mac whose own account is linked to an email gets
  // none from /start. Codes are limited per address and per network instead.
  if (at === 'POST /sign-in/code') {
    const input = await body(request)
    return json(await sendCode(db, { email: input.email, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendEmail, now))
  }
  if (at === 'POST /sign-in/verify') {
    const input = await body(request)
    const tokenHash = await requestTokenHash(request)
    const current = tokenHash ? await authenticate(db, request, config, now).catch(() => null) : null
    const result = await verifyCode(db, current && tokenHash ? { account: current, tokenHash } : null, { email: input.email, code: input.code, ipHash: await ipHash(request, deps.ipHashSecret) }, config, now)
    return json({ token: result.token, account: accountView((await accountById(db, result.account.id)) ?? result.account, config) })
  }

  // Everything below needs a session.
  const known = ['GET /account', 'POST /sign-out', 'POST /plan/interest', 'GET /v1/models', 'POST /v1/responses', 'POST /v1/messages']
  if (!known.includes(at)) throw new HttpError(404, 'not_found', 'There is nothing at this address.')
  const account = await authenticate(db, request, config, now)

  if (at === 'GET /account') return json(accountView((await accountById(db, account.id)) ?? account, config))
  if (at === 'POST /sign-out') {
    await signOut(db, (await requestTokenHash(request))!, now)
    return json({ signedOut: true })
  }
  if (at === 'POST /plan/interest') {
    const input = await body(request)
    await noteInterest(db, account, { email: input.email, ipHash: await ipHash(request, deps.ipHashSecret) }, config, deps.sendAlert, now)
    return json({ noted: true })
  }
  const proxy: ProxyDeps = { db, config, openaiKey: deps.openaiKey, openaiBaseUrl: deps.openaiBaseUrl, anthropicKey: deps.anthropicKey, anthropicBaseUrl: deps.anthropicBaseUrl, fetch: deps.fetch, waitUntil: deps.waitUntil, now: deps.now }
  if (at === 'GET /v1/models') return listModels(proxy)
  if (at === 'POST /v1/messages') return proxyMessages(request, account, proxy)
  return proxyResponses(request, account, proxy)
}
