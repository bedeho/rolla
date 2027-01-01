import { creditWait, type CreditAccount, type CreditStatus } from '../shared/credit'
import { classifyOpenAIError } from '../shared/openai-failure'

type Fetch = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface CreditSession { baseURL: string; token: string }

/** What someone is told who asks for something free credit pays for, without an account to pay with. */
export const SIGNED_OUT = 'You are signed out of Rolla. Sign up or in to use free credit, or add your own API key.'

export interface RollaCreditOptions {
  /** The Rolla credits server. Null: this copy of Rolla has no accounts, and so no free credit. */
  url: string | null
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
 * What phone viewing knows of this computer's owner: null until the saved session has been read. The
 * phone server is told the session. email and handle: once the accounts server has answered.
 */
export type PhoneAccount = { needed: false } | { needed: true; session: string | null; email?: string; handle?: string } | null

/** The server's view of an account, which has no handle until its owner has chosen one. */
type ServerAccount = Omit<CreditAccount, 'handle'> & { handle: string | null }

const NOT_UNDERSTOOD = 'The Rolla server sent an answer the app does not understand.'

/**
 * The person's Rolla account on this computer, and the free credit that comes with it: signs them up
 * and in with a code sent by email, keeps the session's token, and keeps the credit left up to date
 * for the meter. The model requests themselves go through OpenAIAccess, which asks session() where to
 * send them. It has no Electron imports.
 */
export class RollaCredit {
  private status: CreditStatus
  private token: string | null = null
  private tokenLoaded = false
  private refreshing: Promise<CreditStatus> | null = null
  /** Handles set so far. What the server was asked before one says nothing about it. */
  private handlesSet = 0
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

  phoneAccount(): PhoneAccount {
    if (!this.url) return { needed: false }
    if (this.status.state === 'signed-out' || this.status.state === 'needs-handle') return { needed: true, session: null }
    if (!this.token) return null
    return { needed: true, session: this.token, ...(this.status.state === 'ready' ? { email: this.status.account.email, handle: this.status.account.handle } : {}) }
  }

  /** Ends another sign-in of this account, by what the server calls it. */
  async endSession(session: string): Promise<void> {
    const { token } = await this.session()
    await this.answer(() => this.request('POST', '/session/end', { session }, token))
  }
  /** Which of these sign-ins are no longer good for this account. */
  async endedAmong(sessions: string[]): Promise<string[]> {
    const { token } = await this.session()
    const { ended } = await this.answer<{ ended?: unknown }>(() => this.request('POST', '/session/ended', { sessions }, token))
    if (!Array.isArray(ended)) throw new Error('The accounts server did not say.')
    return sessions.filter(session => ended.includes(session))
  }

  private async savedToken(): Promise<string | null> {
    if (!this.tokenLoaded) {
      const token = await this.options.loadToken()
      if (!this.tokenLoaded) {
        this.token = token; this.tokenLoaded = true
        // Phones can connect from here on, also when the server takes long to answer.
        if (token) this.onChangeSafe(this.status)
      }
    }
    return this.token
  }
  private async keepToken(token: string | null): Promise<void> {
    this.token = token; this.tokenLoaded = true
    await this.options.saveToken(token)
  }

  /** Where model requests go and the token to send. Throws while signed out. */
  async session(): Promise<CreditSession> {
    if (!this.url) throw new Error('This copy of Rolla has no free credit.')
    const token = await this.savedToken()
    if (!token) throw new Error(SIGNED_OUT)
    return { baseURL: `${this.url}/v1`, token }
  }

  /**
   * Asks the server about the account and how much credit is left. Signed out, it asks nothing. Calls
   * made while one runs share it.
   */
  refresh(): Promise<CreditStatus> {
    if (!this.url) return Promise.resolve(this.status)
    if (this.refreshing) return this.refreshing
    this.refreshing = (async () => {
      const token = await this.savedToken()
      if (!token) { this.signedOut(); return this.status }
      const { handlesSet } = this
      // Signed out, in to another account, or given a handle, while this was being asked.
      const outdated = () => token !== this.token || handlesSet !== this.handlesSet
      try {
        const response = await this.request('GET', '/account', undefined, token)
        if (outdated()) return this.status
        // The session has ended: it was not used for months, or the account was deleted on another computer.
        if (response.status === 401) { await this.keepToken(null); this.signedOut(); return this.status }
        if (!response.ok) throw await serverError(response)
        const { freeCreditGiven, ...account } = await response.json() as ServerAccount & { freeCreditGiven?: boolean }
        if (!outdated()) this.signedIn(account, freeCreditGiven === true)
      } catch (error) {
        if (!outdated()) this.unreachable(error)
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
      this.signedIn({ ...this.status.account, remainingMicros: 0, usable: false, low: true })
    }
    this.noteRequest()
  }

  /** Emails a code to an address, to sign up or in with. */
  async requestSignInCode(email: string): Promise<void> {
    await this.answer(() => this.request('POST', '/sign-in/code', { email: email.trim() }))
  }

  /**
   * Signs in with the code from the email, to the account of the address. Someone new gets one that
   * needs a handle next.
   */
  async signIn(email: string, code: string): Promise<CreditStatus> {
    const before = await this.savedToken()
    const body = await this.answer<{ token?: unknown; account?: ServerAccount }>(() => this.request('POST', '/sign-in/verify', { email: email.trim(), code: code.trim() }, before ?? undefined))
    if (typeof body.token !== 'string' || !body.account) throw new Error(NOT_UNDERSTOOD)
    await this.keepToken(body.token)
    this.signedIn(body.account)
    // Signing in says nothing of credit that is on its way: ask.
    return this.status.state === 'ready' && !this.status.account.usable ? this.refresh() : this.status
  }

  /** Whether nobody else has this handle. */
  async handleFree(handle: string): Promise<boolean> {
    const { token } = await this.session()
    return (await this.answer<{ free?: unknown }>(() => this.request('GET', `/handle?name=${encodeURIComponent(handle)}`, undefined, token))).free === true
  }

  /** Sets or changes the handle. The first one finishes signing up, and brings the free credit. */
  async setHandle(handle: string): Promise<CreditStatus> {
    const { token } = await this.session()
    const account = await this.answer<ServerAccount>(() => this.request('POST', '/account/handle', { handle }, token))
    this.handlesSet++
    this.signedIn(account)
    return this.status
  }

  /** Signs out on this computer. */
  async signOut(): Promise<CreditStatus> {
    const token = await this.savedToken()
    if (!this.url || !token) return this.status
    await this.keepToken(null)
    this.signedOut()
    // Ended on the server if it can be reached; it is forgotten here either way.
    await this.request('POST', '/sign-out', undefined, token).catch(() => null)
    return this.status
  }

  /** Deletes the account for good, on every computer. Throws, with nothing deleted, when the server can't. */
  async deleteAccount(): Promise<CreditStatus> {
    const { token } = await this.session()
    await this.answer(() => this.request('POST', '/account/delete', {}, token))
    await this.keepToken(null)
    this.signedOut()
    return this.status
  }

  /** Tells the server this person wants the paid plan. */
  async askForPlan(): Promise<void> {
    const { token } = await this.session()
    await this.answer(() => this.request('POST', '/plan/interest', {}, token))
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

  /** What the server answers to something the person asked for. Throws in words they can be shown. */
  private async answer<T = unknown>(send: () => ReturnType<Fetch>): Promise<T> {
    if (!this.url) throw new Error('This copy of Rolla has no accounts.')
    let response: Awaited<ReturnType<Fetch>>
    try { response = await send() } catch {
      throw new Error('Rolla could not reach its server. Check your internet connection and try again.')
    }
    if (!response.ok) throw await serverError(response)
    return await response.json() as T
  }

  private request(method: string, path: string, body?: unknown, token?: string) {
    return this.fetch(`${this.url}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs)
    })
  }

  private signedOut(): void {
    this.failures = 0
    this.checkAgainIn(null)
    this.set({ state: 'signed-out' })
  }

  /**
   * A new answer from the server. Credit this account was waiting for counts as arrived when the
   * server says it just gave it, or when an account seen waiting now has some.
   */
  private signedIn(account: ServerAccount, given = false): void {
    this.failures = 0
    const { handle } = account
    if (!handle) { this.checkAgainIn(null); this.set({ state: 'needs-handle', email: account.email }); return }
    const before = this.status.state === 'ready' && this.status.account.email === account.email ? this.status.account : null
    const arrived = account.grantedMicros > 0 && (given || (before !== null && creditWait(before) !== null))
    this.set({ state: 'ready', account: { ...account, handle }, checkedAt: new Date().toISOString(), ...(arrived ? { arrived: true } : {}) })
    const wait = creditWait({ ...account, handle })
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
 * "off" means none. A test copy never uses the built-in address, which is the live server: an
 * account made by a test would be one there, and count as someone signing up.
 */
export function creditsServerUrl(override: string | undefined, builtIn: string | undefined, testCopy: boolean): string | null {
  if (override?.trim().toLowerCase() === 'off') return null
  return override || (testCopy ? null : builtIn) || null
}
