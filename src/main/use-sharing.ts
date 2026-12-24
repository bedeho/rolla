// Tells the Rolla server which days Rolla was opened, only for people who chose to share that. They
// are asked once (sharing-question.tsx) and can change their answer in the Feedback dialog. What is
// sent: a random id made when they say yes, Rolla's version, and Mac, Windows or Linux. The id is on
// nothing else Rolla sends, so it leads to no account. It has no Electron imports.
import { randomUUID } from 'node:crypto'
import type { HostPlatform } from '../shared/phone-outcome'
import type { SharingStatus } from '../shared/types'

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>

/** What the settings file keeps, once the person has answered. */
export interface SavedSharing {
  share: boolean
  /** The random id, while sharing. */
  id?: string
  /** The last day (UTC) sent under it. */
  sent?: string
  /** Ids shared before, whose days the server has not yet confirmed deleting. */
  forget?: string[]
}

export interface UseSharingOptions {
  /** The Rolla credits server. Null: nothing can be shared, and nobody is asked. */
  url: string | null
  version: string
  platform: HostPlatform
  read: () => unknown
  write: (saved: SavedSharing) => void
  fetch?: Fetch
  now?: () => number
}

/** After a try that failed, the least time before the next. The window can be opened many times a minute. */
const RETRY_MS = 10 * 60_000
const TIMEOUT_MS = 15_000

function saved(value: unknown): SavedSharing | null {
  const found = value as Partial<SavedSharing> | null | undefined
  if (!found || typeof found !== 'object' || typeof found.share !== 'boolean') return null
  return {
    share: found.share,
    ...(typeof found.id === 'string' ? { id: found.id } : {}),
    ...(typeof found.sent === 'string' ? { sent: found.sent } : {}),
    ...(Array.isArray(found.forget) && found.forget.length ? { forget: found.forget.filter(id => typeof id === 'string') } : {})
  }
}

/**
 * Where the days are sent. From a test copy (isTestCopy), only to a server running on this computer,
 * so none is ever counted as someone using Rolla, even when it was given the live server.
 */
export function sharingServerUrl(creditsUrl: string | null, testCopy: boolean): string | null {
  if (!creditsUrl || !testCopy) return creditsUrl
  return ['127.0.0.1', 'localhost'].includes(new URL(creditsUrl).hostname) ? creditsUrl : null
}

export class UseSharing {
  private readonly url: string | null
  private readonly fetch: Fetch
  private readonly now: () => number
  /** Messages go one at a time, so a day sent just before someone stops is deleted too. */
  private work: Promise<void> = Promise.resolve()
  private queued = false
  private failedAt = -Infinity

  constructor(private options: UseSharingOptions) {
    this.url = options.url ? options.url.replace(/\/+$/, '') : null
    this.fetch = options.fetch ?? (fetch as unknown as Fetch)
    this.now = options.now ?? Date.now
  }

  status(): SharingStatus { return { available: this.url !== null, share: saved(this.options.read())?.share ?? null } }

  /** Saves the person's answer. Stopping also deletes what was shared, from the server too. */
  answer(share: boolean): SharingStatus {
    const before = saved(this.options.read())
    if (before?.share !== share) {
      const forget = [...(before?.forget ?? []), ...(!share && before?.id ? [before.id] : [])]
      this.options.write({ share, ...(share ? { id: randomUUID() } : {}), ...(forget.length ? { forget } : {}) })
      this.failedAt = -Infinity
      void this.opened()
    }
    return this.status()
  }

  /** Rolla's window came to the front: tells the server, the first time in a day. Never throws. */
  opened(): Promise<void> {
    if (!this.url || this.queued || this.now() - this.failedAt < RETRY_MS || !this.due()) return this.work
    this.queued = true
    this.work = this.work.then(async () => {
      this.queued = false
      try { await this.send() } catch { this.failedAt = this.now() }
    })
    return this.work
  }

  private today(): string { return new Date(this.now()).toISOString().slice(0, 10) }

  private due(): boolean {
    const state = saved(this.options.read())
    return Boolean(state && (state.forget?.length || (state.share && state.sent !== this.today())))
  }

  private async send(): Promise<void> {
    for (const id of saved(this.options.read())?.forget ?? []) {
      await this.post('/usage/stop', { id })
      this.change(state => { const forget = state.forget?.filter(other => other !== id); return { ...state, forget: forget?.length ? forget : undefined } })
    }
    const state = saved(this.options.read())
    const today = this.today()
    if (!state?.share || !state.id || state.sent === today) return
    await this.post('/usage', { id: state.id, version: this.options.version, platform: this.options.platform })
    // The answer may have changed meanwhile.
    this.change(latest => (latest.id === state.id ? { ...latest, sent: today } : latest))
  }

  private change(update: (state: SavedSharing) => SavedSharing): void {
    const state = saved(this.options.read())
    if (state) this.options.write(update(state))
  }

  private async post(path: string, body: Record<string, string>): Promise<void> {
    const response = await this.fetch(`${this.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) throw new Error(`The Rolla server answered HTTP ${response.status}.`)
  }
}
