// Watching the library from a phone: the side on the computer running Rolla (macOS, Windows or Linux).
//
// When it's on, Rolla opens a hidden window (src/renderer/phone-host.html) that stays connected to
// a signaling room and answers phones paired with this computer over WebRTC. The window does the WebRTC
// work, because Chromium has it built in; this module gives it the library, the bytes of videos and
// covers, and the phones' keys (phone-devices.ts), and reports what it does to Rolla's window.
//
// The computer must be awake for a phone to reach it, so while phone viewing is on Rolla can keep
// it from sleeping when idle (the display may still turn off). A laptop with its lid closed usually
// still sleeps.
//
// Phones connect only while someone is signed in to a Rolla account on this computer. Signed out, the
// paired phones are kept, and connect again by themselves after the next sign-in.
import { BrowserWindow, ipcMain, powerSaveBlocker, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { AppDatabase } from './database'
import type { PhoneHostConfig, PhoneHostReport, PhoneViewerStatus, WatchChange } from '../shared/types'
import { phoneRpc } from './phone-rpc'
import { PhoneDevices, readSavedPhones, type SavedPhones } from './phone-devices'
import type { WatchQuizService } from './watch-quiz-service'
import type { WatchState } from './watch-state'
import type { LabelLibrary } from '../shared/labels'
import { isPlaybackQuality, type PlaybackOptions, type PlaybackQuality } from '../shared/playback-quality'
import { readPreviewRequest, type PreviewRequest } from '../shared/timeline-preview'
import { FAILURE_CAUSES, hostPlatform, type FailureCause } from '../shared/phone-outcome'
import { NO_PHONE_APPS, readPhoneApps, type PhoneApps } from '../shared/phone-apps'
import type { PhoneAccount } from './rolla-credit'

/** What phone viewing keeps in Rolla's settings file. */
interface PhoneSettings { enabled: boolean; keepAwake: boolean }

export interface PhoneViewerOptions {
  db: AppDatabase
  /** The watch state shared with Rolla's window: phones change it through this, so the window hears of it. */
  state: WatchState
  /** Quizzes while watching; set once Rolla has started its model access. */
  quiz(): WatchQuizService
  /** The labels the library is sorted by, and what each is on. */
  labels(): LabelLibrary
  /** The phone page and signaling server, such as https://rolla-phone.example.workers.dev. Null: the feature is off in this build. */
  phoneUrl: string | null
  /** Whose computer this is, as far as is known. accountChanged() says when to ask again. */
  account(): PhoneAccount
  /** The phone server refused the account's session, so what is known of it may be out of date. */
  onRefused(): void
  /** Rolla's version, which phones are told. */
  version: string
  /**
   * A video's playback stream from a position, at a quality or the closest this computer can make. Its
   * X-Rolla-Start-Ms and X-Rolla-Quality headers say where it really starts and at what quality.
   */
  playback(videoId: string, startMs: number, signal: AbortSignal, quality: PlaybackQuality): Promise<Response>
  /** The qualities this computer can send of a video. */
  playbackOptions(videoId: string): Promise<PlaybackOptions>
  /** A file's bytes, for covers. */
  file(path: string, signal: AbortSignal): Promise<Response>
  /** A small picture of a video at a moment (chapter-stills.ts). */
  still(videoId: string, atMs: number): Promise<Response>
  /** Pictures along a video's timeline (preview-sheets.ts). */
  preview(videoId: string, request: PreviewRequest): Promise<Response>
  readSettings(): Record<string, unknown>
  writeSettings(patch: Record<string, unknown>): void
  /** Sends the status to Rolla's window. */
  onStatus(status: PhoneViewerStatus): void
  /** The hidden window's page and preload. */
  hostPage: { url: string } | { file: string }
  preloadPath: string
}

const READ_BYTES = 256 * 1024
/** How long the phone server's word on the stores is good for before it is asked again. */
const APPS_FRESH_MS = 10 * 60_000

interface OpenStream { reader: ReadableStreamDefaultReader<Uint8Array>; abort: AbortController; pending: Uint8Array | null }

export class PhoneViewer {
  private settings: PhoneSettings
  private devices: PhoneDevices
  private phones: SavedPhones
  private account: PhoneAccount
  /** The paired phones connected at the last report. */
  private connected = new Set<string>()
  private host: BrowserWindow | null = null
  private blocker: number | null = null
  private report: PhoneHostReport = { signaling: 'connecting', phones: [], error: null }
  private streams = new Map<number, OpenStream>()
  private nextStream = 1
  private apps: PhoneApps = NO_PHONE_APPS
  private appsAt = 0
  private askingApps: Promise<void> | null = null

  constructor(private readonly options: PhoneViewerOptions) {
    const saved = options.readSettings().phoneViewer as (Partial<PhoneSettings> & Partial<SavedPhones>) | undefined
    this.settings = { enabled: saved?.enabled === true, keepAwake: saved?.keepAwake !== false }
    this.phones = readSavedPhones(saved)
    this.account = options.account()
    this.devices = new PhoneDevices(this.phones, {
      phoneUrl: options.phoneUrl,
      hostName,
      save: () => this.save(),
      onChange: () => this.emit(),
      onPairing: pairing => this.toHost('phone-host:pairing', pairing),
      onRemoved: device => { if (device) this.toHost('phone-host:removed', device) },
    })
    this.registerHostIpc()
    this.apply()
  }

  private get needsAccount(): boolean { return this.account?.needed === true && !this.account.session }
  /** Whether phones can connect: this build knows a server, phone viewing is on, and someone is signed in. */
  private get on(): boolean { return Boolean(this.options.phoneUrl && this.settings.enabled && this.account && !this.needsAccount) }
  /** Nobody is signed in, and a phone is paired: the page goes to its room all the same, so that the phone can say why nothing plays. */
  private get waiting(): boolean { return Boolean(this.options.phoneUrl && this.settings.enabled && this.needsAccount && (this.devices.list().length || this.devices.sharedLink)) }

  status(): PhoneViewerStatus {
    const { on } = this
    return {
      available: Boolean(this.options.phoneUrl),
      page: this.options.phoneUrl,
      apps: this.apps,
      enabled: this.settings.enabled,
      needsAccount: this.needsAccount,
      keepAwake: this.settings.keepAwake,
      awake: this.blocker !== null && powerSaveBlocker.isStarted(this.blocker),
      devices: this.devices.list(),
      sharedLink: this.devices.sharedLink,
      pairing: on ? this.devices.status() : null,
      paired: on ? this.devices.paired() : null,
      signaling: on ? this.report.signaling : 'off',
      phones: on ? this.report.phones : [],
      error: on ? this.report.error : null,
    }
  }

  setEnabled(enabled: boolean): PhoneViewerStatus {
    this.settings.enabled = enabled
    if (!enabled) this.devices.stopPairing()
    this.save()
    this.apply()
    return this.status()
  }

  setKeepAwake(keepAwake: boolean): PhoneViewerStatus {
    this.settings.keepAwake = keepAwake
    this.save()
    this.apply()
    return this.status()
  }

  /**
   * Someone signed in or out. The page starts again with the new session, which also ends the
   * connections of the phones that were watching.
   */
  accountChanged(): void {
    const before = this.account, now = this.options.account()
    this.account = now
    const session = (account: PhoneAccount) => (account?.needed ? account.session : null)
    if (Boolean(before) === Boolean(now) && session(before) === session(now)) return
    if (!this.on) this.devices.stopPairing()
    this.closeHost()
    this.apply()
  }

  startPairing(): PhoneViewerStatus {
    if (this.on) this.devices.startPairing()
    return this.status()
  }

  stopPairing(): PhoneViewerStatus { this.devices.stopPairing(); return this.status() }
  confirmPairing(accept: boolean): PhoneViewerStatus { this.devices.confirm(accept); return this.status() }
  removeDevice(id: string): PhoneViewerStatus { this.devices.remove(id); this.apply(); return this.status() }

  /** Forgets every paired phone. The room changes with the secret, so the page starts again. */
  resetPairing(): PhoneViewerStatus {
    this.devices.removeAll()
    this.closeHost()
    this.apply()
    return this.status()
  }

  /**
   * Asks the phone server which stores the phone app is in. Only when Rolla is about to show it, and
   * without anything about the person. With no answer, what was known stays.
   */
  async refreshApps(): Promise<PhoneViewerStatus> {
    const { phoneUrl } = this.options
    if (phoneUrl && Date.now() - this.appsAt > APPS_FRESH_MS) {
      this.askingApps ??= this.askApps(phoneUrl).finally(() => { this.askingApps = null })
      await this.askingApps
    }
    return this.status()
  }

  private async askApps(phoneUrl: string): Promise<void> {
    try {
      const answer = await fetch(new URL('/status', phoneUrl), { signal: AbortSignal.timeout(8000) })
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`)
      const apps = readPhoneApps(await answer.json())
      this.appsAt = Date.now()
      if (apps.ios === this.apps.ios && apps.android === this.apps.android) return
      this.apps = apps
      this.emit()
    } catch (error) {
      console.warn("[phone] Couldn't ask which stores the app is in:", error instanceof Error ? error.message : error)
    }
  }

  stop(): void {
    this.devices.stopPairing()
    this.closeHost()
    this.setAwake(false)
  }

  private save(): void {
    this.options.writeSettings({ phoneViewer: { ...this.settings, ...this.phones } })
  }

  private apply(): void {
    const { on } = this
    this.setAwake(on && this.settings.keepAwake)
    if (on || this.waiting) this.openHost()
    else this.closeHost()
    this.emit()
  }

  private emit(): void { this.options.onStatus(this.status()) }

  private setAwake(awake: boolean): void {
    if (awake && this.blocker === null) this.blocker = powerSaveBlocker.start('prevent-app-suspension')
    if (!awake && this.blocker !== null) {
      powerSaveBlocker.stop(this.blocker)
      this.blocker = null
    }
  }

  private openHost(): void {
    if (this.host && !this.host.isDestroyed()) return
    this.report = { signaling: 'connecting', phones: [], error: null }
    this.connected.clear()
    const host = new BrowserWindow({
      show: false,
      webPreferences: { preload: this.options.preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    })
    this.host = host
    host.on('closed', () => {
      if (this.host === host) this.host = null
      this.closeStreams()
    })
    // A crashed host page is opened again, so phones can reconnect.
    host.webContents.on('render-process-gone', () => {
      if (this.host !== host) return
      this.host = null
      host.destroy()
      setTimeout(() => this.apply(), 2000)
    })
    const page = this.options.hostPage
    void ('url' in page ? host.loadURL(page.url) : host.loadFile(page.file)).catch(error => {
      this.report = { ...this.report, signaling: 'offline', error: `The phone connection page didn't load: ${error instanceof Error ? error.message : String(error)}` }
      this.emit()
    })
  }

  private closeHost(): void {
    const host = this.host
    this.host = null
    this.closeStreams()
    if (host && !host.isDestroyed()) host.destroy()
  }

  private closeStreams(): void {
    for (const stream of this.streams.values()) stream.abort.abort()
    this.streams.clear()
  }

  private fromHost(event: IpcMainInvokeEvent): boolean {
    return Boolean(this.host && !this.host.isDestroyed() && event.sender === this.host.webContents)
  }

  private registerHostIpc(): void {
    const handle = (channel: string, handler: (sender: WebContents, ...args: unknown[]) => unknown) =>
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        if (!this.fromHost(event)) throw new Error('Only the phone connection page may ask this.')
        return handler(event.sender, ...args)
      })
    handle('phone-host:config', (): PhoneHostConfig | null => {
      const { phoneUrl } = this.options
      if (!phoneUrl) return null
      return { phoneUrl, session: this.account?.needed ? this.account.session : null, secret: this.devices.secret(), sharedLink: this.devices.sharedLink, platform: hostPlatform(process.platform) }
    })
    handle('phone-host:report', (_, report) => {
      const refused = this.report.signaling === 'needs-account'
      this.report = sanitizeReport(report)
      if (this.on && !refused && this.report.signaling === 'needs-account') this.options.onRefused()
      // Note when each phone was last here as it comes and as it goes.
      const now = new Set(this.report.phones.flatMap(phone => (phone.state === 'connected' && phone.device ? [phone.device] : [])))
      const changed = [...now, ...this.connected].filter(id => now.has(id) !== this.connected.has(id))
      this.connected = now
      if (changed.length) this.devices.seen(changed)
      this.emit()
    })
    handle('phone-host:device-key', (_, id) => this.devices.keyOf(String(id)))
    handle('phone-host:current-pairing', () => this.devices.current())
    handle('phone-host:pair', (_, phone) => this.devices.pair({ name: null, kind: null, number: null, ...(phone as object) }))
    handle('phone-host:pair-left', () => { this.devices.left() })
    handle('phone-host:rpc', (_, device, method, params) => this.rpc(typeof device === 'string' ? device : null, String(method), params))
    handle('phone-host:open', (_, request) => this.openStream(request))
    handle('phone-host:read', (_, id) => this.readStream(Number(id)))
    handle('phone-host:close', (_, id) => { this.closeStream(Number(id)) })
  }

  // ---------- Requests from a phone ----------

  private rpc(device: string | null, method: string, params: unknown): unknown {
    const { db, state } = this.options
    if (method === 'unpair') {
      // After the answer has gone out: removing a phone ends its connections.
      if (device) setTimeout(() => this.devices.remove(device), 500)
      return { ok: true }
    }
    return phoneRpc({ db, state, quiz: this.options.quiz(), labels: () => this.options.labels(), playbackOptions: videoId => this.options.playbackOptions(videoId), hostName: hostName(), platform: hostPlatform(process.platform), version: this.options.version }, method, params)
  }

  /** Tells every connected phone that the shared watch state changed (phone-host.ts passes it on). */
  changed(change: WatchChange): void { this.toHost('phone-host:changed', change) }

  private toHost(channel: string, value: unknown): void {
    const host = this.host
    if (host && !host.isDestroyed() && !host.webContents.isDestroyed()) host.webContents.send(channel, value)
  }

  // ---------- Bytes for the host page to send to a phone ----------

  private async openStream(request: unknown): Promise<{ id: number; startMs?: number; quality?: PlaybackQuality } | { error: string; retryAfterMs?: number }> {
    const input = (request ?? {}) as Record<string, unknown>
    const abort = new AbortController()
    let response: Response
    if (input.kind === 'play' && typeof input.videoId === 'string' && Number.isSafeInteger(input.startMs)) {
      response = await this.options.playback(input.videoId, input.startMs as number, abort.signal, isPlaybackQuality(input.quality) ? input.quality : '720p')
    } else if (input.kind === 'cover' && typeof input.instructionalId === 'string') {
      const instructional = this.options.db.listInstructionals().find(item => item.id === input.instructionalId)
      const path = instructional?.coverThumbnailPath ?? instructional?.coverPath
      if (!path) return { error: 'No cover' }
      response = await this.options.file(path, abort.signal)
    } else if (input.kind === 'still' && typeof input.videoId === 'string' && Number.isSafeInteger(input.atMs)) {
      response = await this.options.still(input.videoId, input.atMs as number)
    } else if (input.kind === 'preview' && typeof input.videoId === 'string' && readPreviewRequest(input)) {
      response = await this.options.preview(input.videoId, readPreviewRequest(input)!)
    } else {
      return { error: 'Unknown media request' }
    }
    if (!response.ok || !response.body) {
      const retry = Number(response.headers.get('Retry-After'))
      return { error: (await response.text().catch(() => '')) || `HTTP ${response.status}`, ...(retry > 0 ? { retryAfterMs: retry * 1000 } : {}) }
    }
    const id = this.nextStream++
    this.streams.set(id, { reader: response.body.getReader(), abort, pending: null })
    const startMs = Number(response.headers.get('X-Rolla-Start-Ms'))
    const quality = response.headers.get('X-Rolla-Quality')
    return { id, ...(Number.isSafeInteger(startMs) && isPlaybackQuality(quality) ? { startMs, quality } : {}) }
  }

  /** The next bytes of a stream, at most READ_BYTES of them, or null at its end. */
  private async readStream(id: number): Promise<Uint8Array | null> {
    const stream = this.streams.get(id)
    if (!stream) return null
    let chunk = stream.pending
    stream.pending = null
    if (!chunk) {
      const { value, done } = await stream.reader.read()
      if (done || !value) { this.closeStream(id); return null }
      chunk = value
    }
    if (chunk.byteLength > READ_BYTES) {
      stream.pending = chunk.subarray(READ_BYTES)
      chunk = chunk.subarray(0, READ_BYTES)
    }
    return chunk
  }

  private closeStream(id: number): void {
    const stream = this.streams.get(id)
    if (!stream) return
    this.streams.delete(id)
    stream.abort.abort()
    void stream.reader.cancel().catch(() => undefined)
  }
}

/** This computer's name, as a phone shows it: on a Mac, without the .local Bonjour adds. */
function hostName(): string { return hostname().replace(/\.local$/i, '') }

function sanitizeReport(value: unknown): PhoneHostReport {
  const input = (value ?? {}) as Partial<PhoneHostReport>
  const signaling = input.signaling === 'online' || input.signaling === 'offline' || input.signaling === 'needs-account' ? input.signaling : 'connecting'
  const phones = Array.isArray(input.phones) ? input.phones.slice(0, 16).map(phone => ({
    id: String(phone?.id ?? '').slice(0, 64),
    device: typeof phone?.device === 'string' ? phone.device.slice(0, 64) : null,
    state: String(phone?.state ?? 'new').slice(0, 20),
    route: phone?.route === 'local-network' || phone?.route === 'direct' || phone?.route === 'relay' ? phone.route : 'unknown' as const,
    rttMs: typeof phone?.rttMs === 'number' && Number.isFinite(phone.rttMs) ? Math.round(phone.rttMs) : null,
    cause: FAILURE_CAUSES.includes(phone?.cause as FailureCause) ? phone.cause : null,
  })) : []
  return { signaling, phones, error: typeof input.error === 'string' ? input.error.slice(0, 500) : null }
}

/** The hidden window's page: the dev server's address, or the built file. */
export function phoneHostPage(rendererUrl: string | undefined, outDir: string): { url: string } | { file: string } {
  return rendererUrl ? { url: `${rendererUrl.replace(/\/+$/, '')}/phone-host.html` } : { file: join(outDir, '../renderer/phone-host.html') }
}
