import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { creditWait, type CreditAccount, type CreditStatus } from '../shared/credit'
import { classifyOpenAIError } from '../shared/openai-failure'

type Fetch = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface CreditSession { baseURL: string; token: string }

export interface RollaCreditOptions {
  /** The Rolla credits server. Null turns free credit off. */
  url: string | null
  /** A hash that names this Mac, the same after a reinstall. */
  device: () => Promise<string>
  /** The saved session token, kept encrypted by the caller. */
  loadToken: () => Promise<string | null>
  saveToken: (token: string | null) => Promise<void>
  onChange: (status: CreditStatus) => void
  /** Whether credit is still needed: with a key saved, a server that cannot be reached is left alone. */
  wanted?: () => boolean
  fetch?: Fetch
  timeoutMs?: number
}

/** While waiting for free credit: the least and most time before asking the server again. */
const WAIT_CHECK_MIN_MS = 60_000
const WAIT_CHECK_MAX_MS = 3_600_000
/** Asked a little after the wait ends, so the server's clock has surely passed it. */
const WAIT_CHECK_SLACK_MS = 30_000
/** After a check the server answered with an error. */
const REFUSED_RETRY_MS = 10 * 60_000
/** After each try that got no answer. The first few come quickly, and only then has it failed (see `retrying`). */
const QUICK_RETRY_MS = [3_000, 6_000]
const LATER_RETRY_MS = [30_000, 60_000, 5 * 60_000]

/** The server's error message, or a plain one with the status. */
async function serverError(response: { status: number; json(): Promise<unknown> }): Promise<Error & { status: number; code?: string }> {
  const body = await response.json().catch(() => null) as { error?: { message?: unknown; code?: unknown } } | null
  const error = new Error(typeof body?.error?.message === 'string' ? body.error.message : `The Rolla server answered HTTP ${response.status}.`) as Error & { status: number; code?: string }
  error.status = response.status
  if (typeof body?.error?.code === 'string') error.code = body.error.code
  return error
}

/**
 * Free Rolla credit for this Mac: starts a session with the Rolla server, keeps its token, and
 * keeps the credit left up to date for the meter. The model requests themselves go through
 * OpenAIAccess, which asks session() where to send them. It has no Electron imports.
 */
export class RollaCredit {
  private status: CreditStatus
  private token: string | null = null
  private tokenLoaded = false
  private starting: Promise<CreditSession> | null = null
  private refreshing: Promise<CreditStatus> | null = null
  private waitTimer: ReturnType<typeof setTimeout> | null = null
  /** Tries in a row that got no credit status from the server. */
  private failures = 0
  private readonly fetch: Fetch
  private readonly timeoutMs: number
  private readonly url: string | null

  constructor(private options: RollaCreditOptions) {
    this.url = options.url ? options.url.replace(/\/+$/, '') : null
    this.status = this.url ? { state: 'starting' } : { state: 'off' }
    this.fetch = options.fetch ?? (fetch as unknown as Fetch)
    this.timeoutMs = options.timeoutMs ?? 15_000
  }

  enabled(): boolean { return this.url !== null }
  current(): CreditStatus { return this.status }

  /** Where model requests go and the token to send, starting a session the first time. */
  async session(): Promise<CreditSession> {
    if (!this.url) throw new Error('This copy of Rolla has no free credit.')
    if (!this.tokenLoaded) { this.token = await this.options.loadToken(); this.tokenLoaded = true }
    if (this.token) return { baseURL: `${this.url}/v1`, token: this.token }
    // Asking again would be refused the same way until the person signs in.
    if (this.status.state === 'sign-in-required') throw new Error(this.status.message)
    return this.start()
  }

  /** Starts a new session, replacing a token the server no longer accepts. */
  restart(): Promise<CreditSession> {
    this.token = null; this.tokenLoaded = true
    return this.start()
  }

  private start(): Promise<CreditSession> {
    if (this.starting) return this.starting
    this.starting = (async () => {
      // Another try after one that failed goes on quietly, so what the app offers doesn't flicker.
      if (this.status.state !== 'ready' && this.status.state !== 'unreachable') this.set({ state: 'starting' })
      try {
        const response = await this.request('POST', '/start', { device: await this.options.device() })
        if (!response.ok) {
          const error = await serverError(response)
          if (error.code === 'sign_in_required') this.set({ state: 'sign-in-required', message: error.message })
          throw error
        }
        const body = await response.json() as { token?: unknown; account?: CreditAccount }
        if (typeof body.token !== 'string' || !body.account) throw new Error('The Rolla server sent an answer the app does not understand.')
        this.token = body.token
        await this.options.saveToken(body.token)
        this.ready(body.account)
        return { baseURL: `${this.url}/v1`, token: body.token }
      } catch (error) {
        if (this.status.state !== 'sign-in-required') this.unreachable(error)
        throw error
      }
    })().finally(() => { this.starting = null })
    return this.starting
  }

  /** Asks the server how much credit is left. Calls made while one runs share it. */
  refresh(): Promise<CreditStatus> {
    if (!this.url) return Promise.resolve(this.status)
    if (this.refreshing) return this.refreshing
    this.refreshing = (async () => {
      const failuresBefore = this.failures
      try {
        const { token } = await this.session()
        let response = await this.request('GET', '/account', undefined, token)
        if (response.status === 401) response = await this.request('GET', '/account', undefined, (await this.restart()).token)
        if (!response.ok) throw await serverError(response)
        const { freeCreditGiven, ...account } = await response.json() as CreditAccount & { freeCreditGiven?: boolean }
        this.ready(account, freeCreditGiven === true)
      } catch (error) {
        // A session that failed to start has already said why.
        if (this.failures === failuresBefore && this.status.state !== 'sign-in-required') this.unreachable(error)
      }
      return this.status
    })().finally(() => { this.refreshing = null })
    return this.refreshing
  }

  /** After a model request through the server: updates the meter. */
  noteRequest(): void { if (this.url && this.token) void this.refresh() }

  /** After a failed model request: a used-up credit becomes the status at once. */
  noteFailure(error: unknown): void {
    if (this.status.state === 'ready' && classifyOpenAIError(error).kind === 'credit-used-up') {
      this.ready({ ...this.status.account, remainingMicros: 0, usable: false, low: true })
    }
    this.noteRequest()
  }

  /** Emails a sign-in code to an address. Sent with the current session if there is one. */
  async requestSignInCode(email: string): Promise<void> {
    if (!this.url) throw new Error('This copy of Rolla cannot sign in.')
    const response = await this.reach(() => this.request('POST', '/sign-in/code', { email: email.trim() }, this.token ?? undefined))
    if (!response.ok) throw await serverError(response)
  }

  /**
   * Signs this Mac in with the code from the email. The server links its account to the address,
   * or moves it onto the account the address is linked to, and returns a new session.
   */
  async signIn(email: string, code: string): Promise<CreditStatus> {
    if (!this.url) throw new Error('This copy of Rolla cannot sign in.')
    if (!this.tokenLoaded) { this.token = await this.options.loadToken(); this.tokenLoaded = true }
    const response = await this.reach(() => this.request('POST', '/sign-in/verify', { email: email.trim(), code: code.trim() }, this.token ?? undefined))
    if (!response.ok) throw await serverError(response)
    const body = await response.json() as { token?: unknown; account?: CreditAccount }
    if (typeof body.token !== 'string' || !body.account) throw new Error('The Rolla server sent an answer the app does not understand.')
    this.token = body.token
    await this.options.saveToken(body.token)
    this.ready(body.account)
    return this.status
  }

  /** Signs this Mac out. It goes back to its own account, or must sign in if that is linked to an email. */
  async signOut(): Promise<CreditStatus> {
    if (!this.url || !this.token) return this.status
    // Ended on the server if it can be reached; forgotten here either way.
    await this.request('POST', '/sign-out', undefined, this.token).catch(() => null)
    this.token = null; this.tokenLoaded = true
    await this.options.saveToken(null)
    this.set({ state: 'starting' })
    await this.start().catch(() => null)
    return this.status
  }

  /** Tells the server this person wants the paid plan, with an email address if they gave one. */
  async askForPlan(email: string): Promise<void> {
    const { token } = await this.session()
    let response = await this.request('POST', '/plan/interest', { email: email.trim() }, token)
    if (response.status === 401) response = await this.request('POST', '/plan/interest', { email: email.trim() }, (await this.restart()).token)
    if (!response.ok) throw await serverError(response)
  }

  /** Sends feedback written in the app to the Rolla team. Needs no session. */
  async sendFeedback(input: { message: string; email: string; appVersion: string; platform: string }): Promise<void> {
    if (!this.url) throw new Error('This copy of Rolla cannot send feedback. Tell us on Discord instead.')
    let response: Awaited<ReturnType<Fetch>>
    try {
      response = await this.request('POST', '/feedback', { message: input.message.trim(), email: input.email.trim(), appVersion: input.appVersion, platform: input.platform })
    } catch {
      throw new Error('Rolla could not reach its server to send your feedback. Check your internet connection and try again.')
    }
    if (!response.ok) throw await serverError(response)
  }

  /** A request whose failure to connect gets a plain message. */
  private async reach<T>(send: () => Promise<T>): Promise<T> {
    try { return await send() } catch {
      throw new Error('Rolla could not reach its server. Check your internet connection and try again.')
    }
  }

  private request(method: string, path: string, body?: unknown, token?: string) {
    return this.fetch(`${this.url}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs)
    })
  }

  /**
   * A new answer from the server. Credit this Mac was waiting for counts as arrived when the
   * server says it just gave it, or when an account seen waiting now has some.
   */
  private ready(account: CreditAccount, given = false): void {
    const before = this.status.state === 'ready' ? this.status.account : null
    const arrived = account.grantedMicros > 0 && (given || (before !== null && creditWait(before) !== null))
    this.failures = 0
    this.set({ state: 'ready', account, checkedAt: new Date().toISOString(), ...(arrived ? { arrived: true } : {}) })
    const wait = creditWait(account)
    this.checkAgainIn(wait ? Math.min(WAIT_CHECK_MAX_MS, Math.max(WAIT_CHECK_MIN_MS, wait.at - Date.now() + WAIT_CHECK_SLACK_MS)) : null)
  }

  /**
   * Asks the server again after a delay: while free credit is on its way, when it should be there
   * and at least hourly; and after a check that failed. Null stops asking.
   */
  private checkAgainIn(delay: number | null): void {
    if (this.waitTimer) clearTimeout(this.waitTimer)
    this.waitTimer = null
    if (delay === null) return
    this.waitTimer = setTimeout(() => { this.waitTimer = null; if (this.options.wanted?.() ?? true) void this.refresh() }, delay)
    // A timer of its own must not keep the app running.
    this.waitTimer.unref?.()
  }

  /** A try that failed. Another follows by itself: soon when nothing answered, later when the server refused. */
  private unreachable(error: unknown): void {
    this.failures++
    const value = error as { status?: unknown; name?: unknown } | null
    if (typeof value?.status === 'number') {
      this.set({ state: 'unreachable', message: error instanceof Error ? error.message : `The Rolla server answered HTTP ${value.status}.`, refused: true })
      return this.checkAgainIn(REFUSED_RETRY_MS)
    }
    // A try that timed out has already kept the person waiting as long as the quick ones take together.
    const quick = value?.name === 'TimeoutError' ? undefined : QUICK_RETRY_MS[this.failures - 1]
    this.set({ state: 'unreachable', message: 'Rolla could not reach its server for free credit. Check your internet connection.', ...(quick === undefined ? {} : { retrying: true }) })
    this.checkAgainIn(quick ?? LATER_RETRY_MS[Math.min(Math.max(0, this.failures - QUICK_RETRY_MS.length - 1), LATER_RETRY_MS.length - 1)])
  }

  private set(status: CreditStatus): void { this.status = status; this.onChangeSafe(status) }
  private onChangeSafe(status: CreditStatus): void { try { this.options.onChange(status) } catch (error) { console.error('[credit] Status listener failed:', error) } }
}

/**
 * Whether this copy of Rolla was started to build or test it, rather than by someone using it: it
 * runs from source, in CI, or with its data in a folder of its own, as every script that launches the
 * app gives it (scripts/smoke-app.mjs, scripts/update-test.mjs).
 */
export function isTestCopy(packaged: boolean, env: NodeJS.ProcessEnv): boolean {
  return !packaged || Boolean(env.CI && env.CI !== 'false') || Boolean(env.ROLLA_USER_DATA_DIR)
}

/**
 * The credits server the app uses: ROLLA_CREDITS_URL when set, else the address built into the app.
 * "off" means none. A test copy never uses the built-in address, which is the live server: each
 * would make an account there, and count as someone installing Rolla.
 */
export function creditsServerUrl(override: string | undefined, builtIn: string | undefined, testCopy: boolean): string | null {
  if (override?.trim().toLowerCase() === 'off') return null
  return override || (testCopy ? null : builtIn) || null
}

/**
 * A hash that names this Mac: its hardware UUID on macOS, else an id saved on first run. Only the
 * hash leaves the Mac, mixed with Rolla's name so it matches no other app's.
 */
export async function deviceHash(fallbackId: () => string): Promise<string> {
  const uuid = await new Promise<string | null>(resolve => {
    if (process.platform !== 'darwin') { resolve(null); return }
    execFile('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { timeout: 5000 }, (error, stdout) => {
      resolve(error ? null : /"IOPlatformUUID" = "([0-9A-Fa-f-]{36})"/.exec(stdout)?.[1] ?? null)
    })
  })
  return createHash('sha256').update(`rolla-device:${uuid ?? fallbackId()}`).digest('hex')
}
