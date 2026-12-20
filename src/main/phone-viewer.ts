// Watching the library from a phone: the side on the computer running Rolla (macOS, Windows or Linux).
//
// When it's on, Rolla opens a hidden window (src/renderer/phone-host.html) that stays connected to
// a signaling room and answers phones paired with this computer over WebRTC. The window does the WebRTC
// work, because Chromium has it built in; this module gives it the library, the bytes of videos and
// covers, and the pairing secret, and reports what it does to Rolla's window.
//
// The computer must be awake for a phone to reach it, so while phone viewing is on Rolla can keep
// it from sleeping when idle (the display may still turn off). A laptop with its lid closed usually
// still sleeps.
import { BrowserWindow, ipcMain, powerSaveBlocker, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { AppDatabase } from './database'
import type { PhoneHostConfig, PhoneHostReport, PhoneViewerStatus } from '../shared/types'
import { isPlaybackQuality, type PlaybackOptions, type PlaybackQuality } from '../shared/playback-quality'
import { FAILURE_CAUSES, hostPlatform, type FailureCause } from '../shared/phone-outcome'

/** What phone viewing keeps in Rolla's settings file. */
interface PhoneSettings { enabled: boolean; keepAwake: boolean; secret: string | null }

export interface PhoneViewerOptions {
  db: AppDatabase
  /** The phone page and signaling server, such as https://rolla-phone.example.workers.dev. Null: the feature is off in this build. */
  phoneUrl: string | null
  /**
   * A video's playback stream from a position, at a quality or the closest this computer can make. Its
   * X-Rolla-Start-Ms and X-Rolla-Quality headers say where it really starts and at what quality.
   */
  playback(videoId: string, startMs: number, signal: AbortSignal, quality: PlaybackQuality): Promise<Response>
  /** The qualities this computer can send of a video. */
  playbackOptions(videoId: string): Promise<PlaybackOptions>
  /** A file's bytes, for covers. */
  file(path: string, signal: AbortSignal): Promise<Response>
  readSettings(): Record<string, unknown>
  writeSettings(patch: Record<string, unknown>): void
  /** Sends the status to Rolla's window. */
  onStatus(status: PhoneViewerStatus): void
  /** The hidden window's page and preload. */
  hostPage: { url: string } | { file: string }
  preloadPath: string
}

const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/
const READ_BYTES = 256 * 1024

interface OpenStream { reader: ReadableStreamDefaultReader<Uint8Array>; abort: AbortController; pending: Uint8Array | null }

export class PhoneViewer {
  private settings: PhoneSettings
  private host: BrowserWindow | null = null
  private blocker: number | null = null
  private report: PhoneHostReport = { signaling: 'connecting', phones: [], error: null }
  private streams = new Map<number, OpenStream>()
  private nextStream = 1

  constructor(private readonly options: PhoneViewerOptions) {
    const saved = options.readSettings().phoneViewer as Partial<PhoneSettings> | undefined
    this.settings = {
      enabled: saved?.enabled === true,
      keepAwake: saved?.keepAwake !== false,
      secret: typeof saved?.secret === 'string' && SECRET_PATTERN.test(saved.secret) ? saved.secret : null,
    }
    this.registerHostIpc()
    this.apply()
  }

  status(): PhoneViewerStatus {
    const { phoneUrl } = this.options
    const on = Boolean(phoneUrl && this.settings.enabled && this.settings.secret)
    return {
      available: Boolean(phoneUrl),
      enabled: this.settings.enabled,
      keepAwake: this.settings.keepAwake,
      awake: this.blocker !== null && powerSaveBlocker.isStarted(this.blocker),
      pairingUrl: on ? `${phoneUrl!.replace(/\/+$/, '')}/#k=${this.settings.secret}` : null,
      signaling: on ? this.report.signaling : 'off',
      phones: on ? this.report.phones : [],
      error: on ? this.report.error : null,
    }
  }

  setEnabled(enabled: boolean): PhoneViewerStatus {
    this.settings.enabled = enabled
    if (enabled && !this.settings.secret) this.settings.secret = newSecret()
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

  /** Forgets every paired phone: they need the new QR code to connect again. */
  resetPairing(): PhoneViewerStatus {
    this.settings.secret = newSecret()
    this.save()
    this.closeHost()
    this.apply()
    return this.status()
  }

  /** Whether a window is the hidden phone connection window. */
  isHostWindow(window: BrowserWindow): boolean { return window === this.host }

  stop(): void {
    this.closeHost()
    this.setAwake(false)
  }

  private save(): void {
    this.options.writeSettings({ phoneViewer: { ...this.settings } })
  }

  private apply(): void {
    const on = Boolean(this.options.phoneUrl && this.settings.enabled && this.settings.secret)
    this.setAwake(on && this.settings.keepAwake)
    if (on) this.openHost()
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
      if (!phoneUrl || !this.settings.secret) return null
      return { phoneUrl, secret: this.settings.secret, hostName: hostName(), platform: hostPlatform(process.platform) }
    })
    handle('phone-host:report', (_, report) => {
      this.report = sanitizeReport(report)
      this.emit()
    })
    handle('phone-host:rpc', (_, method, params) => this.rpc(String(method), params))
    handle('phone-host:open', (_, request) => this.openStream(request))
    handle('phone-host:read', (_, id) => this.readStream(Number(id)))
    handle('phone-host:close', (_, id) => { this.closeStream(Number(id)) })
  }

  // ---------- Requests from a phone ----------

  private rpc(method: string, params: unknown): unknown {
    const { db } = this.options
    const input = (params ?? {}) as Record<string, unknown>
    if (method === 'library') {
      const videos = db.listVideos()
      const favourites = new Set(db.favouriteInstructionals())
      const watched = db.watchedByVideo()
      const byInstructional = new Map<string, { count: number; durationMs: number; watchedMs: number }>()
      for (const video of videos) {
        const entry = byInstructional.get(video.instructionalId) ?? { count: 0, durationMs: 0, watchedMs: 0 }
        entry.count += 1
        entry.durationMs += video.durationMs ?? 0
        entry.watchedMs += watched[video.id] ?? 0
        byInstructional.set(video.instructionalId, entry)
      }
      const instructionals = db.listInstructionals()
        .filter(item => byInstructional.has(item.id))
        .map(item => {
          const entry = byInstructional.get(item.id)!
          return { id: item.id, title: item.title, videoCount: entry.count, durationMs: entry.durationMs, hasCover: Boolean(item.coverThumbnailPath ?? item.coverPath), favourite: favourites.has(item.id), watchedMs: entry.watchedMs }
        })
        .sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }))
      return { instructionals, hostName: hostName(), platform: hostPlatform(process.platform) }
    }
    if (method === 'instructional') {
      const id = String(input.id ?? '')
      const instructional = db.listInstructionals().find(item => item.id === id)
      if (!instructional) throw new Error('That instructional is no longer in the library.')
      const ranges = db.watchRanges(id)
      // A video can have chapters from more than one source; use the fullest list.
      const chaptersBySource = new Map<string, Map<string, Array<{ title: string; startMs: number }>>>()
      for (const chapter of db.instructionalChapters(id)) {
        const sources = chaptersBySource.get(chapter.videoId) ?? new Map<string, Array<{ title: string; startMs: number }>>()
        const list = sources.get(chapter.source) ?? []
        list.push({ title: chapter.title, startMs: chapter.startMs })
        sources.set(chapter.source, list)
        chaptersBySource.set(chapter.videoId, sources)
      }
      const videos = db.listVideosInChapterOrder()
        .filter(video => video.instructionalId === id)
        .map(video => {
          const lists = [...(chaptersBySource.get(video.id)?.values() ?? [])].sort((a, b) => b.length - a.length)
          return { id: video.id, title: video.title, durationMs: video.durationMs, chapters: lists[0] ?? [], watched: ranges[video.id] ?? [] }
        })
      return { id, title: instructional.title, videos }
    }
    if (method === 'playback') {
      const videoId = String(input.videoId ?? '')
      if (!db.getVideo(videoId)) throw new Error('Not a video in the library.')
      return this.options.playbackOptions(videoId)
    }
    if (method === 'record') {
      const videoId = String(input.videoId ?? '')
      const startMs = Number(input.startMs)
      const endMs = Number(input.endMs)
      if (!db.getVideo(videoId) || !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs) throw new Error('Not a stretch of a video in the library.')
      db.recordWatched(videoId, Math.round(startMs), Math.round(endMs))
      return { ok: true }
    }
    throw new Error(`Unknown request: ${method}`)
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

function newSecret(): string { return randomBytes(32).toString('base64url') }

/** This computer's name, as a phone shows it: on a Mac, without the .local Bonjour adds. */
function hostName(): string { return hostname().replace(/\.local$/i, '') }

function sanitizeReport(value: unknown): PhoneHostReport {
  const input = (value ?? {}) as Partial<PhoneHostReport>
  const signaling = input.signaling === 'online' || input.signaling === 'offline' || input.signaling === 'connecting' ? input.signaling : 'connecting'
  const phones = Array.isArray(input.phones) ? input.phones.slice(0, 16).map(phone => ({
    id: String(phone?.id ?? '').slice(0, 64),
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
