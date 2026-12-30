// The Cloudflare Worker entry point: reads the settings, secrets and bindings, then hands over to app.ts.
// Errors go to Sentry when SENTRY_DSN is set: see src/shared/worker-sentry.ts for what is sent.
import * as Sentry from '@sentry/cloudflare'
import { workerSentryOptions } from '../../src/shared/worker-sentry'
import type { SendAlert } from './alerts'
import { handle } from './app'
import { loadConfig, type Config, type ConfigEnv } from './config'
import { runCounts } from './counts'
import type { Database } from './db'
import { runDaily } from './report'

interface Env extends ConfigEnv {
  DB: Database
  /** The OpenAI key that pays for everyone's requests. */
  OPENAI_API_KEY: string
  /** Any long random text. */
  IP_HASH_SECRET: string
  /** Where OpenAI is reached. */
  OPENAI_BASE_URL: string
  /** Where alerts for the owner are sent, and through which Resend account. EMAIL_FROM and
   * RESEND_API_KEY also send sign-in codes. */
  ALERT_EMAIL?: string
  EMAIL_FROM?: string
  RESEND_API_KEY?: string
  /** Where error reports go: a Sentry project's DSN. Unset or empty: none are sent. */
  SENTRY_DSN?: string
  /** This deploy's version (wrangler.toml), which names the release in Sentry and is in what /health answers. */
  CF_VERSION_METADATA?: { id: string }
}

// The settings are read once, when the first request arrives, and kept for the life of the server.
let loaded: { env: Env; config: Config } | null = null
function configFor(env: Env): Config {
  if (loaded?.env !== env) loaded = { env, config: loadConfig(env) }
  return loaded.config
}

async function sendAlert(env: Env, subject: string, text: string, options?: { replyTo?: string }): Promise<void> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !env.ALERT_EMAIL) {
    console.log(`[alert, not emailed: RESEND_API_KEY, EMAIL_FROM or ALERT_EMAIL is not set] ${subject}\n${text}`)
    return
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [env.ALERT_EMAIL], subject, text, ...(options?.replyTo ? { reply_to: options.replyTo } : {}) })
  })
  if (!response.ok) throw new Error(`Resend refused the email (HTTP ${response.status}): ${(await response.text()).slice(0, 300)}`)
}

async function sendEmail(env: Env, to: string, subject: string, text: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    // For local development: the code shows in the server's log instead.
    console.log(`[email, not sent: RESEND_API_KEY or EMAIL_FROM is not set] To ${to}: ${subject}\n${text}`)
    return
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text })
  })
  if (!response.ok) throw new Error(`Resend refused the email (HTTP ${response.status}): ${(await response.text()).slice(0, 300)}`)
}

const worker = {
  async fetch(request: Request, env: Env, context: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
    let config: Config
    try { config = configFor(env) } catch (error) {
      console.error('[server]', error instanceof Error ? error.message : error)
      return new Response(JSON.stringify({ error: { message: 'The Rolla server is not set up correctly.', type: 'server_error', code: 'server_error', param: null } }), { status: 500, headers: { 'Content-Type': 'application/json' } })
    }
    return handle(request, {
      db: env.DB,
      config,
      openaiKey: env.OPENAI_API_KEY,
      openaiBaseUrl: env.OPENAI_BASE_URL,
      ipHashSecret: env.IP_HASH_SECRET,
      sendAlert: (subject, text, options) => sendAlert(env, subject, text, options),
      sendEmail: (to, subject, text) => sendEmail(env, to, subject, text),
      fetch: (url, init) => fetch(url, init),
      waitUntil: work => context.waitUntil(work),
      now: () => Date.now(),
      version: env.CF_VERSION_METADATA?.id,
      log: line => console.log(line)
    })
  },

  /** The cron trigger in wrangler.toml: the daily report, removing old request text and shared days, and Monday's numbers. */
  async scheduled(_event: unknown, env: Env, context: { waitUntil(work: Promise<unknown>): void }): Promise<void> {
    let config: Config
    try { config = configFor(env) } catch (error) { console.error('[server]', error instanceof Error ? error.message : error); return }
    const send: SendAlert = (subject, text, options) => sendAlert(env, subject, text, options)
    context.waitUntil(runDaily(env.DB, config, send, Date.now()))
    context.waitUntil(runCounts(env.DB, config, send, env.IP_HASH_SECRET, Date.now()))
  }
}

export default Sentry.withSentry((env: Env) => workerSentryOptions({ worker: 'credits', dsn: env.SENTRY_DSN }), worker)
