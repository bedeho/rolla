// Watching the library from a phone: the side on the computer running Rolla (macOS, Windows or Linux).
//
// When it's on, Rolla opens a hidden window (src/renderer/phone-host.html) that stays connected to
// a signaling room and answers phones paired with this computer over WebRTC. The window does the WebRTC
// work, because Chromium has it built in; this module gives it the library, the bytes of videos and
// covers, and the phones' keys (phone-devices.ts), and reports what it does to Rolla's window.
//
// The computer must be awake and Rolla open for a phone to reach it. "Always reachable" keeps it from
// sleeping when idle (the display may still turn off) and opens Rolla as the person logs in. A laptop
// with its lid closed usually still sleeps. When it does, or Rolla closes, the phones' rooms are told
// first, so that a phone can say which it was.
//
// Phones connect only while someone is signed in to a Rolla account on this computer. Signed out, the
// phones let in so far are kept, and connect again by themselves after the next sign-in.
import { BrowserWindow, ipcMain, powerSaveBlocker, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { AppDatabase } from './database'
import type { PendingDevice, PhoneAsker, PhoneHostConfig, PhoneHostReport, PhoneViewerStatus, WatchChange } from '../shared/types'
import { phoneRpc } from './phone-rpc'
import { PhoneDevices, readSavedPhones, type SavedPhones } from './phone-devices'
import type { WatchQuizService } from './watch-quiz-service'
import type { WatchState } from './watch-state'
import type { LabelLibrary } from '../shared/labels'
import { isPlaybackQuality, type PlaybackOptions, type PlaybackQuality } from '../shared/playback-quality'
import { readPreviewRequest, type PreviewRequest } from '../shared/timeline-preview'
import { FAILURE_CAUSES, hostPlatform, type FailureCause } from '../shared/phone-outcome'
import { NO_PHONE_APPS, readPhoneApps, type PhoneApps } from '../shared/phone-apps'
import { roomForSecret, type CodeOffer } from '../shared/phone-pairing'
import type { AwayReason } from '../shared/phone-signal'
import type { Question } from '../shared/question'
import type { LoginItem } from './login-item'
import type { PhoneAccount } from './rolla-credit'

/**
 * What phone viewing keeps in Rolla's settings file. atLogin: whether Rolla opens as the person logs in;
 * null until they have said, and then nothing is changed on the computer.
 */
interface PhoneSettings { enabled: boolean; keepAwake: boolean; atLogin: boolean | null }

/** Why the phones' rooms are left. signed-out: the computer no longer belongs to the account, whose room forgets it. forgotten: no phone is known any more, and every room does. */
type Goodbye = Exclude<AwayReason, 'offline'> | 'signed-out' | 'forgotten'
/** How long the page gets to tell the rooms. The computer may be about to sleep, or Rolla to quit. */
const GOODBYE_MS = 1000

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
  /** What is known of the account may be out of date: the phone server refused its session, or a phone signed out of it or deleted it. */
  onRefused(): void
  /** Ends another sign-in of the account: that of a phone that was removed. */
  endSession(session: string): Promise<void>
  /** Which of these sign-ins are no longer good for the account. */
  endedAmong(sessions: string[]): Promise<string[]>
  /** Whether Rolla opens as the person logs in. Null: it can't be set here, as when running from source. */
  atLogin: LoginItem | null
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
const REMOVED = 'This phone was removed on the computer.'
/** How long the phone server's word on the stores is good for before it is asked again. */
const APPS_FRESH_MS = 10 * 60_000
/** How long after the accounts server couldn't be asked about phones it is asked again. */
const ASK_AGAIN_MS = 60_000
/** What the log says of the connection to the phone server. */
const SIGNALING: Readonly<Record<PhoneHostReport['signaling'], string>> = {
  connecting: 'Connecting to the phone server.', online: 'Phones can connect.', offline: 'Phones can’t connect.', 'needs-account': 'Phones can’t connect until someone signs in to Rolla.',
}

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
  /** Whether Rolla opens as the person logs in, as last seen: they can also change it in the computer's own settings. */
  private opensAtLogin: boolean
  private askAgain: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  /** Pages that are telling the rooms goodbye, and what waits for them. */
  private readonly goodbyes = new Map<WebContents, () => void>()

  constructor(private readonly options: PhoneViewerOptions) {
    const saved = options.readSettings().phoneViewer as (Partial<PhoneSettings> & Partial<SavedPhones>) | undefined
    this.settings = {
      enabled: saved?.enabled === true, keepAwake: saved?.keepAwake !== false, atLogin: typeof saved?.atLogin === 'boolean' ? saved.atLogin : null,
    }
    this.phones = readSavedPhones(saved)
    this.account = options.account()
    this.devices = new PhoneDevices(this.phones, {
      phoneUrl: options.phoneUrl,
      hostName,
      save: () => this.save(),
      onChange: () => this.emit(),
      onCodes: codes => this.toHost('phone-host:codes', codes),
      onDeviceRooms: rooms => this.toHost('phone-host:device-rooms', rooms),
      endSession: session => options.endSession(session),
      onEndedRooms: rooms => this.toHost('phone-host:ended-rooms', rooms),
      onEnded: sessions => this.toHost('phone-host:ended-sessions', sessions),
      endedAmong: sessions => options.endedAmong(sessions),
      onHangUp: device => this.toHost('phone-host:hang-up', device),
    })
    if (this.settings.atLogin) options.atLogin?.renew()
    this.opensAtLogin = options.atLogin?.get() ?? false
    this.registerHostIpc()
    this.apply()
  }

  /**
   * Ends the sign-ins of phones that were removed here, and lets go of phones that are signed in to this
   * computer's account no more, as when another computer removed them while this one slept. The accounts
   * server is asked until it answers.
   */
  private async checkSignIns(): Promise<void> {
    if (this.askAgain) clearTimeout(this.askAgain)
    this.askAgain = null
    if (!this.on || !this.account?.needed) return
    const answered = await Promise.all([this.devices.endOldSessions(), this.devices.dropSignedOut()])
    if (answered.every(Boolean) || this.askAgain || this.stopped) return
    this.askAgain = setTimeout(() => void this.checkSignIns(), ASK_AGAIN_MS)
    this.askAgain.unref?.()
  }

  /** Has the computer open Rolla at login while phones may always reach it, and no longer when they may not. */
  private setAtLogin(): void {
    const { atLogin } = this.options
    if (!atLogin || this.settings.atLogin === null) return
    const on = this.settings.atLogin && this.settings.enabled
    if (atLogin.get() !== on) atLogin.set(on)
    this.opensAtLogin = atLogin.get()
  }

  private get needsAccount(): boolean { return this.account?.needed === true && !this.account.session }
  /** Whether phones can connect: this build knows a server, phone viewing is on, and someone is signed in. */
  private get on(): boolean { return Boolean(this.options.phoneUrl && this.settings.enabled && this.account && !this.needsAccount) }
  /** Nobody is signed in, and a phone was let in before: the page goes to its room all the same, so that the phone can say why nothing plays. */
  private get waiting(): boolean { return Boolean(this.options.phoneUrl && this.settings.enabled && this.needsAccount && (this.devices.list().length || this.devices.sharedLink)) }

  status(): PhoneViewerStatus {
    const { on } = this
    return {
      available: Boolean(this.options.phoneUrl),
      page: this.options.phoneUrl,
      apps: this.apps,
      enabled: this.settings.enabled,
      needsAccount: this.needsAccount,
      alwaysReachable: this.settings.keepAwake && this.settings.atLogin === true && (this.opensAtLogin || !this.options.atLogin),
      canOpenAtLogin: this.options.atLogin !== null,
      keepsAwake: this.settings.keepAwake,
      email: (this.account?.needed && this.account.email) || null,
      devices: this.devices.list(),
      pending: this.devices.pending(),
      sharedLink: this.devices.sharedLink,
      signaling: on ? this.report.signaling : 'off',
      phones: on ? this.report.phones : [],
      error: on ? this.report.error : null,
    }
  }

  setEnabled(enabled: boolean): PhoneViewerStatus {
    this.settings.enabled = enabled
    this.save()
    this.setAtLogin()
    this.apply()
    return this.status()
  }

  setAlwaysReachable(on: boolean): PhoneViewerStatus {
    this.settings.keepAwake = on
    this.settings.atLogin = on
    this.save()
    this.setAtLogin()
    this.apply()
    if (on && this.options.atLogin && !this.opensAtLogin) throw new Error('This computer doesn’t let Rolla open when you log in. Allow it in its own settings for what opens at login, then try again.')
    return this.status()
  }

  /** What to ask before Rolla quits: null when there is no phone that could connect. One that isn't connected now is cut off too, and only notices once away from here. */
  quitQuestion(): Question | null {
    if (!this.on || !(this.devices.list().length || this.devices.sharedLink)) return null
    const playing = new Set(this.report.phones.filter(phone => phone.state === 'connected' && phone.watching).map(phone => phone.device))
    const [name, ...others] = this.devices.list().filter(device => playing.has(device.id)).sort((a, b) => Number(a.shares) - Number(b.shares)).map(device => device.name)
    const watching = !name ? '' : !others.length ? `${name} is watching. ` : `${name} and ${others.length === 1 ? others[0] : `${others.length} others`} are watching. `
    return {
      title: 'Quit Rolla?', detail: `${watching}Your devices can’t connect until you open Rolla again.`,
      confirm: 'Keep it open', cancel: 'Quit', yesWhenLeft: true,
    }
  }

  /**
   * Someone signed in or out. The page starts again with the new session, which also ends the
   * connections of the phones that were watching.
   */
  accountChanged(): void {
    const before = this.account, now = this.options.account()
    this.account = now
    const session = (account: PhoneAccount) => (account?.needed ? account.session : null)
    if (Boolean(before) === Boolean(now) && session(before) === session(now)) {
      if (before?.needed && now?.needed && before.email !== now.email) this.emit()
      return
    }
    void this.closeHost('signed-out')
    this.apply()
  }

  addDevice(device: object): PendingDevice {
    if (!this.on) throw new Error('Turn on phone viewing first.')
    return this.devices.addDevice(device)
  }
  editDevice(id: string, device: object): PhoneViewerStatus { this.devices.edit(id, device); return this.status() }
  removeDevice(id: string): PhoneViewerStatus { this.devices.remove(id); this.apply(); return this.status() }
  noticed(id: string): PhoneViewerStatus { this.devices.noticed(id); return this.status() }

  /** Forgets every phone and code. The room changes with the secret, so the page starts again. */
  resetPairing(): PhoneViewerStatus {
    this.devices.removeAll()
    void this.closeHost('forgotten')
    this.apply()
    return this.status()
  }

  /**
   * Asks the phone server which stores the phone app is in, and the computer whether Rolla still opens
   * at login. Only when Rolla is about to show it, and the server is told nothing about the person. With no
   * answer, what was known stays.
   */
  async refreshApps(): Promise<PhoneViewerStatus> {
    const { phoneUrl, atLogin } = this.options
    if (atLogin) this.opensAtLogin = atLogin.get()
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

  /** The computer is about to sleep, or has woken up. */
  asleep(asleep: boolean): void {
    if (this.on) console.info(`[phone] The computer ${asleep ? 'goes to sleep: phones can’t connect' : 'woke up'}.`)
    this.toHost('phone-host:away', asleep ? 'asleep' : null)
  }

  /** Rolla is quitting. Resolves once the phones' rooms know. */
  async stop(): Promise<void> {
    this.stopped = true
    if (this.askAgain) clearTimeout(this.askAgain)
    this.devices.stop()
    this.setAwake(false)
    await this.closeHost('closed')
  }

  private save(): void {
    this.options.writeSettings({ phoneViewer: { ...this.settings, ...this.phones } })
  }

  private apply(): void {
    const { on } = this
    this.stayAwake()
    if (on || this.waiting) this.openHost()
    else void this.closeHost('off')
    void this.checkSignIns()
    this.emit()
  }

  private emit(): void { this.options.onStatus(this.status()) }

  /** Keeps the computer from sleeping if that was asked for, and while a phone plays something in any case. */
  private stayAwake(): void { this.setAwake(this.on && (this.settings.keepAwake || this.report.phones.some(phone => phone.watching))) }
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

  /** Closes the page, once it has told the phones' rooms why. */
  private async closeHost(reason: Goodbye): Promise<void> {
    const host = this.host
    this.host = null
    this.closeStreams()
    if (!host || host.isDestroyed()) return
    const page = host.webContents
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, GOODBYE_MS)
      this.goodbyes.set(page, () => { clearTimeout(timer); resolve() })
      page.send('phone-host:away', reason)
    })
    this.goodbyes.delete(page)
    if (!host.isDestroyed()) host.destroy()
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
    handle('phone-host:config', async (): Promise<PhoneHostConfig | null> => {
      const { phoneUrl } = this.options
      if (!phoneUrl) return null
      return { phoneUrl, session: this.account?.needed ? this.account.session : null, room: await roomForSecret(this.devices.secret()), platform: hostPlatform(process.platform) }
    })
    handle('phone-host:report', (_, report) => {
      const { signaling: before } = this.report
      const refused = before === 'needs-account'
      this.report = sanitizeReport(report)
      // So that the log tells when phones couldn't connect, and why.
      if (this.report.signaling !== before) console.info(`[phone] ${SIGNALING[this.report.signaling]}${this.report.signaling === 'offline' && this.report.error ? ` ${this.report.error}` : ''}`)
      if (this.on && !refused && this.report.signaling === 'needs-account') this.options.onRefused()
      // Note when each phone was last here as it comes and as it goes.
      const now = new Set(this.report.phones.flatMap(phone => (phone.state === 'connected' && phone.device ? [phone.device] : [])))
      const changed = [...now, ...this.connected].filter(id => now.has(id) !== this.connected.has(id))
      this.connected = now
      if (changed.length) this.devices.seen(changed)
      this.stayAwake()
      this.emit()
    })
    ipcMain.handle('phone-host:away-told', event => this.goodbyes.get(event.sender)?.())
    // What a phone says it is comes through as it said it: only the exact id of one that was let in counts.
    handle('phone-host:access', (_, id) => this.devices.access(id))
    handle('phone-host:device-rooms', () => this.devices.deviceRooms())
    handle('phone-host:codes', () => (this.on ? this.devices.codes() : []))
    handle('phone-host:ended-rooms', () => this.devices.endedRooms())
    handle('phone-host:room-ended', (_, room) => { this.devices.roomEnded(room) })
    handle('phone-host:signed-in', async (_, phone) => {
      const passage = await this.devices.signedIn({ name: null, kind: null, session: null, device: null, proved: false, ...(phone as object) })
      // The phone server asked about the sign-in when the phone came, which may be a while ago.
      void this.checkSignIns()
      return passage
    })
    // Asked each time the page comes into the account's room: what happened while this computer was away isn't told again.
    handle('phone-host:ended-sessions', () => { void this.checkSignIns(); return this.devices.endedSessions() })
    handle('phone-host:offer', (_, code) => this.offer(code))
    handle('phone-host:accept', (_, phone) => this.devices.accept({ code: null, kind: null, older: null, ...(phone as object) }))
    handle('phone-host:account-touched', () => { this.options.onRefused(); void this.checkSignIns() })
    handle('phone-host:rpc', (_, device, method, params) => this.rpc(device, String(method), params))
    handle('phone-host:open', (_, asker, request) => this.openStream(asker, request))
    handle('phone-host:read', (_, id) => this.readStream(Number(id)))
    handle('phone-host:close', (_, id) => { this.closeStream(Number(id)) })
  }

  /** What a code opens: how much there is, and a few covers of it. Null for one that no longer works. */
  private offer(code: unknown): CodeOffer | null {
    const device = this.devices.pending().find(item => item.code === code)
    if (!device) return null
    const filled = new Set(this.options.db.listVideosInChapterOrder().map(video => video.instructionalId))
    const instructionals = this.options.db.listInstructionals().filter(item => filled.has(item.id))
    return { kind: 'device', computer: hostName(), instructionals: instructionals.length, covers: instructionals.filter(item => item.coverThumbnailPath ?? item.coverPath).slice(0, 3).map(item => item.id), shares: device.shares }
  }

  // ---------- Requests from a phone ----------

  private rpc(device: unknown, method: string, params: unknown): unknown {
    const { db, state } = this.options
    const access = this.devices.access(device)
    if (!access) throw new Error(REMOVED)
    if (method === 'unpair') {
      // After the answer has gone out: removing a phone ends its connections.
      if (typeof device === 'string') setTimeout(() => this.devices.remove(device, true), 500)
      return { ok: true }
    }
    if (method === 'hello') this.devices.heardApp(device, (params as { protocol?: unknown } | null)?.protocol)
    return phoneRpc({ shares: access.shares, db, state, quiz: this.options.quiz(), labels: () => this.options.labels(), playbackOptions: videoId => this.options.playbackOptions(videoId), hostName: hostName(), platform: hostPlatform(process.platform), version: this.options.version }, method, params)
  }

  /** Tells every connected phone that the shared watch state changed (phone-host.ts passes it on). */
  changed(change: WatchChange): void { this.toHost('phone-host:changed', change) }

  private toHost(channel: string, value: unknown): void {
    const host = this.host
    if (host && !host.isDestroyed() && !host.webContents.isDestroyed()) host.webContents.send(channel, value)
  }

  // ---------- Bytes for the host page to send to a phone ----------

  /** Whether a phone may have this: one that was let in anything, and someone looking at what a code opens the covers shown with it. */
  private mayOpen(asker: PhoneAsker | null, input: Record<string, unknown>): boolean {
    if (!asker) return false
    if (!('code' in asker)) return this.devices.access(asker.device) !== null
    const offer = this.offer(asker.code)
    return offer?.kind === 'device' && input.kind === 'cover' && offer.covers.includes(String(input.instructionalId))
  }

  private async openStream(asker: unknown, request: unknown): Promise<{ id: number; startMs?: number; quality?: PlaybackQuality } | { error: string; retryAfterMs?: number }> {
    const input = (request ?? {}) as Record<string, unknown>
    if (!this.mayOpen(asker as PhoneAsker | null, input)) return { error: REMOVED }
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
/** What a Mac is called in its settings. Its network name is made from that, with hyphens. Left out: the number a Mac adds when another on the network has its name. */
let macName = ''
if (process.platform === 'darwin') execFile('/usr/sbin/scutil', ['--get', 'ComputerName'], (error, name) => { if (!error) macName = name.trim().replace(/ \(\d+\)$/, '') })
/** What phones call this computer. */
function hostName(): string { return macName || hostname().replace(/\.local$/i, '') }

function sanitizeReport(value: unknown): PhoneHostReport {
  const input = (value ?? {}) as Partial<PhoneHostReport>
  const signaling = input.signaling === 'online' || input.signaling === 'offline' || input.signaling === 'needs-account' ? input.signaling : 'connecting'
  const phones = Array.isArray(input.phones) ? input.phones.slice(0, 32).map(phone => ({
    id: String(phone?.id ?? '').slice(0, 64),
    device: typeof phone?.device === 'string' ? phone.device.slice(0, 64) : null,
    state: String(phone?.state ?? 'new').slice(0, 20),
    route: phone?.route === 'local-network' || phone?.route === 'direct' || phone?.route === 'relay' ? phone.route : 'unknown' as const,
    rttMs: typeof phone?.rttMs === 'number' && Number.isFinite(phone.rttMs) ? Math.round(phone.rttMs) : null,
    cause: FAILURE_CAUSES.includes(phone?.cause as FailureCause) ? phone.cause : null,
    watching: phone?.watching === true,
  })) : []
  return { signaling, phones, error: typeof input.error === 'string' ? input.error.slice(0, 500) : null }
}

/** The hidden window's page: the dev server's address, or the built file. */
export function phoneHostPage(rendererUrl: string | undefined, outDir: string): { url: string } | { file: string } {
  return rendererUrl ? { url: `${rendererUrl.replace(/\/+$/, '')}/phone-host.html` } : { file: join(outDir, '../renderer/phone-host.html') }
}
