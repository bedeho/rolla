// Adds YouTube playlists and videos to the library: looks a link up, then downloads its videos one
// at a time in the background and hands each to the normal processing as it arrives.
//
// Built to be interrupted. What is left to do is in the database, never in memory only, and each
// step can be repeated: yt-dlp carries on from a part-downloaded file, a finished file is moved into
// place before it is added, and adding it and marking it done is one database transaction. So after
// a crash, a power cut or a lost connection, starting again simply does what isn't done.
//
// A problem either belongs to one video, which is passed over so the rest carry on, or to all of
// them (no connection, no disk space, YouTube refusing, a downloader YouTube has outrun). Those stop
// the queue, are shown, and are tried again at growing intervals rather than video after video.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import type { AppDatabase, YouTubeImportRow, YouTubeItemRow } from './database'
import type { YouTubeFailure, YouTubeFailureKind, YouTubeImport, YouTubePreview, YouTubeResult, YouTubeSource } from '../shared/youtube'
import { resolveYouTubeLink } from '../shared/youtube'
import type { Video } from '../shared/types'
import { scrub } from './bjjfanatics-api'
import type { YouTubeProblem } from './youtube-report'
import { problemOf, videoInfo, YtdlpError, type Progress, type VideoInfo, type Ytdlp } from './ytdlp'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** How long to wait before trying again after each kind of problem that stops everything; the last repeats. */
const RETRY_AFTER: Partial<Record<YouTubeFailureKind, number[]>> = {
  offline: [10 * SECOND, 30 * SECOND, MINUTE, 2 * MINUTE, 5 * MINUTE],
  limited: [15 * MINUTE, 30 * MINUTE, 60 * MINUTE, 120 * MINUTE, 240 * MINUTE],
  disk: [10 * MINUTE],
  files: [10 * MINUTE],
  outdated: [360 * MINUTE],
  unknown: [10 * MINUTE],
}
/** Tries per video for problems that may be the video's own. YouTube's download addresses expire, so a second try often works. */
const TRIES = 3
/** This many videos in a row failing for no reason of their own means the downloader is what's broken. */
const BROKEN_STREAK = 2
const PARTIAL = '.partial'

export interface YouTubeDeps {
  db: AppDatabase
  ytdlp: Pick<Ytdlp, 'version' | 'video' | 'playlist' | 'download'>
  /** Where downloads are kept. Videos are played from there, so they stay. */
  root: () => string
  appVersion: string
  fetch: (url: string, init: { signal: AbortSignal }) => Promise<Response>
  /** False only when the computer surely has no connection. */
  online: () => boolean
  emit: (imports: YouTubeImport[]) => void
  /** A video was added to the library: process it. */
  onVideo: (video: Video) => void
  /** An instructional was added, or got its cover. */
  onInstructional: (instructionalId: string, change: 'added' | 'cover') => void
  /** The downloader needs replacing: look for a new version of Rolla. */
  checkForUpdate: () => void
  log: (message: string) => void
  /** A problem was met: tell the Rolla team if it is one for them (youtube-report.ts). */
  report: (problem: YouTubeProblem) => void
  /** Free bytes on the disk holding a folder. */
  freeBytes?: (folder: string) => Promise<number>
  /** Shorter waits for tests. */
  waits?: { betweenVideos?: () => number; betweenTries?: number; onlineCheck?: number; retryAfter?: typeof RETRY_AFTER }
}

interface Active { importId: string; youtubeId: string; controller: AbortController; progress: Progress }
interface Hold { problem: YouTubeFailure; retryAt: number | null }

export class YouTubeService {
  /** What each lookup found, and the addresses its cover may be at. */
  private previews = new Map<string, { preview: YouTubePreview; covers: string[] }>()
  private looking: AbortController | null = null
  private active: Active | null = null
  /** Covers being fetched for imports that were just added. */
  private covering = new Map<string, AbortController>()
  private hold: Hold | null = null
  private holdTimer: NodeJS.Timeout | undefined
  /** How often each kind of problem has stopped the queue since a download last worked. */
  private holds = new Map<YouTubeFailureKind, number>()
  /** Videos that failed in a row with nothing wrong with them, as far as anyone can tell. */
  private streak: Array<{ importId: string; youtubeId: string }> = []
  private loop: Promise<void> | null = null
  private wake: (() => void) | null = null
  private closed = false

  constructor(private deps: YouTubeDeps) {}

  /** Carries on with what an earlier run left. */
  recover(): void {
    const version = this.deps.ytdlp.version
    // A new Rolla may bring a downloader that gets what the last one couldn't.
    for (const row of this.deps.db.youtubeImports()) for (const item of this.deps.db.youtubeItems(row.id))
      if (item.status === 'failed' && item.downloader !== version && (item.problem?.kind === 'outdated' || item.problem?.kind === 'unknown')) this.deps.db.updateYouTubeItem(row.id, item.youtubeId, 'queued')
    this.start()
  }

  // ---------- What the window asks for ----------

  async preview(source: YouTubeSource, link: string): Promise<YouTubeResult<YouTubePreview>> {
    this.looking?.abort(new Error('Replaced by a newer lookup.'))
    const controller = this.looking = new AbortController()
    try {
      const resolved = resolveYouTubeLink(source, link)
      if ('problem' in resolved) return { ok: false, error: { kind: 'link', message: resolved.problem, report: '' } }
      if (!this.deps.online()) throw problemOf('offline')
      return { ok: true, value: await this.look(source, resolved.id, controller.signal) }
    } catch (error) {
      const failure = this.failure(error, `Looking up a ${source}`, LOOKUP_FAILED)
      this.tell(error, failure, `Looking up a ${source}`, false, [link.trim()])
      if (failure.kind === 'outdated') this.deps.checkForUpdate()
      return { ok: false, error: failure }
    } finally {
      if (this.looking === controller) this.looking = null
    }
  }

  private async look(source: YouTubeSource, id: string, signal: AbortSignal): Promise<YouTubePreview> {
    let found: Pick<YouTubePreview, 'title' | 'channel' | 'videos' | 'unavailable'>
    let covers: string[]
    if (source === 'playlist') {
      const playlist = await this.deps.ytdlp.playlist(id, signal)
      if (!playlist.videos.length) throw new YtdlpError('unavailable', 'There are no videos in that playlist that Rolla can download.')
      found = { title: playlist.title, channel: playlist.channel, videos: playlist.videos, unavailable: playlist.unavailable }
      covers = playlist.thumbnails
    } else {
      const video = await this.deps.ytdlp.video(id, signal)
      if (video.live) throw new YtdlpError('unavailable', 'This is a live stream. It can be added once YouTube has the recording.')
      found = { title: video.title, channel: video.channel, videos: [{ id: video.id, title: video.title, durationMs: video.durationMs }], unavailable: 0 }
      covers = video.thumbnails
    }
    // The window may show pictures from YouTube's image server only, and can't try one after another
    // as the cover does: every video has a small one, while a missing large one is a grey picture.
    const thumbnailUrl = covers.find(url => url.startsWith('https://i.ytimg.com/') && !/\/(?:maxresdefault|hq720)\.jpg$/.test(url)) ?? null
    const existing = this.existing(source, id)
    const status = new Map(existing ? this.deps.db.youtubeItems(existing.id).map(item => [item.youtubeId, item.status]) : [])
    const having = (state: string) => found.videos.filter(video => status.get(video.id) === state).length
    const preview: YouTubePreview = { ...found, source, sourceId: id, thumbnailUrl, durationMs: found.videos.reduce((total, video) => total + (video.durationMs ?? 0), 0), instructionalId: existing?.instructionalId ?? null, queued: having('queued'), missing: found.videos.length - having('done') - having('queued') }
    this.previews.set(`${source}:${id}`, { preview, covers })
    return preview
  }

  private existing(source: YouTubeSource, id: string): YouTubeImportRow | undefined { return this.deps.db.youtubeImports().find(row => row.source === source && row.sourceId === id) }

  async add(source: YouTubeSource, id: string): Promise<YouTubeResult<{ instructionalId: string }>> {
    try {
      if (!this.previews.has(`${source}:${id}`)) await this.look(source, id, new AbortController().signal)
      const { preview: found, covers } = this.previews.get(`${source}:${id}`)!
      let row = this.existing(source, id)
      // Adding a playlist again gets what is new in it, and what was left out before.
      if (row) this.deps.db.queueYouTubeVideos(row.id, found.videos)
      else {
        // The id keeps two playlists of the same name apart, and finds the files again if it is deleted and added anew.
        row = this.deps.db.createYouTubeImport({ source, sourceId: id, title: found.title, folder: `${safeName(found.title, 50)} [${id}]`, covers, videos: found.videos })
        this.deps.log(`Added from YouTube: ${row.title} (${found.videos.length} ${found.videos.length === 1 ? 'video' : 'videos'})`)
        this.deps.onInstructional(row.instructionalId, 'added')
        // At once, so that it has its cover while other downloads go first.
        if (this.deps.online()) void this.coverNow(row)
      }
      this.previews.delete(`${source}:${id}`)
      this.start()
      return { ok: true, value: { instructionalId: row.instructionalId } }
    } catch (error) {
      const failure = this.failure(error, `Adding a ${source}`, LOOKUP_FAILED)
      this.tell(error, failure, `Adding a ${source}`, false, [id])
      return { ok: false, error: failure }
    }
  }

  imports(): YouTubeImport[] {
    // Between two videos nothing is active, but the queue is at work on the first import with any left.
    const working = this.active?.importId ?? (this.loop && !this.hold ? this.next()?.row.id : undefined)
    return this.deps.db.youtubeImports().flatMap(row => {
      const items = this.deps.db.youtubeItems(row.id).filter(item => item.status !== 'skipped')
      const failed = items.filter(item => item.status === 'failed')
      const queued = items.filter(item => item.status === 'queued')
      if (!failed.length && !queued.length) return []
      const active = this.active?.importId === row.id ? this.active : null
      const item = active && items.find(candidate => candidate.youtubeId === active.youtubeId)
      const problem = queued.length ? this.hold?.problem ?? null : null
      return [{
        id: row.id, instructionalId: row.instructionalId, source: row.source, sourceId: row.sourceId, title: row.title,
        state: !queued.length ? 'finished' : problem ? (problem.kind === 'offline' || problem.kind === 'limited' ? 'waiting' : 'stopped') : working === row.id ? 'downloading' : 'queued',
        total: items.length, done: items.filter(candidate => candidate.status === 'done').length,
        current: active && item ? { title: item.title, position: item.position, ...active.progress } : null,
        problem, retryAt: problem ? this.hold!.retryAt : null,
        failed: failed.map(candidate => ({ title: candidate.title, position: candidate.position, problem: candidate.problem ?? { kind: 'unknown', message: 'The download didn’t work.', report: '' } })),
      } satisfies YouTubeImport]
    })
  }

  retry(importId: string): void {
    for (const item of this.deps.db.youtubeItems(importId)) if (item.status === 'failed') this.deps.db.updateYouTubeItem(importId, item.youtubeId, 'queued')
    this.streak = []
    this.release()
  }

  async cancel(importId: string): Promise<void> {
    const row = this.deps.db.youtubeImports().find(item => item.id === importId)
    if (!row) return
    for (const item of this.deps.db.youtubeItems(importId)) if (item.status !== 'done') this.deps.db.updateYouTubeItem(importId, item.youtubeId, 'skipped')
    await this.abandon(row)
    this.removeEmpty(row)
    this.changed()
  }

  dismiss(importId: string): void {
    const row = this.deps.db.youtubeImports().find(item => item.id === importId)
    if (!row) return
    const items = this.deps.db.youtubeItems(importId)
    for (const item of items) if (item.status === 'failed') this.deps.db.updateYouTubeItem(importId, item.youtubeId, 'skipped')
    if (!items.some(item => item.status === 'queued')) this.removeEmpty(row)
    this.changed()
  }

  /** Nothing came of an import: leave no empty instructional behind. One that videos were added to by hand stays. */
  private removeEmpty(row: YouTubeImportRow): void {
    if (this.deps.db.listVideos().some(video => video.instructionalId === row.instructionalId)) return
    this.covering.get(row.id)?.abort()
    const cover = this.deps.db.listInstructionals().find(item => item.id === row.instructionalId)?.coverPath
    this.deps.db.deleteInstructional(row.instructionalId)
    if (cover?.startsWith(this.folder(row))) rmSync(cover, { force: true })
    try { rmdirSync(this.folder(row)) } catch { /* not there, or it still holds videos */ }
  }

  /** An instructional is about to be deleted: stop downloading into it. */
  async removeInstructional(instructionalId: string): Promise<void> {
    const row = this.deps.db.youtubeImports().find(item => item.instructionalId === instructionalId)
    if (!row) return
    for (const item of this.deps.db.youtubeItems(row.id)) if (item.status === 'queued') this.deps.db.updateYouTubeItem(row.id, item.youtubeId, 'skipped')
    await this.abandon(row)
    this.changed()
  }

  /** Stops a download of this import and throws away what is half done. */
  private async abandon(row: YouTubeImportRow): Promise<void> {
    this.covering.get(row.id)?.abort()
    if (this.active?.importId === row.id) {
      const loop = this.loop
      this.active.controller.abort(new Error('Cancelled.'))
      // The queue moves on to other imports; only this one's files matter here.
      while (this.active?.importId === row.id && this.loop === loop) await new Promise(resolve => setTimeout(resolve, 20))
    }
    rmSync(join(this.folder(row), PARTIAL), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  /** The computer woke up or came back online: don't sit out the rest of a wait for it. */
  connectionMayBeBack(): void {
    if (this.hold && (this.hold.problem.kind === 'offline' || (this.hold.retryAt !== null && this.hold.retryAt <= Date.now()))) this.release()
  }

  async shutdown(): Promise<void> {
    this.closed = true
    clearTimeout(this.holdTimer)
    this.looking?.abort(new Error('Rolla is closing.'))
    this.active?.controller.abort(new Error('Rolla is closing.'))
    for (const controller of this.covering.values()) controller.abort()
    this.wake?.()
    await this.loop
  }

  // ---------- The queue ----------

  private start(): void {
    this.loop ??= this.work()
      // Not one video's problem but the queue's own, such as a library that can't be written.
      .catch(error => { const failure = this.failure(error, 'Running the downloads'); this.tell(error, failure, 'Running the downloads', true); this.stop(failure) })
      .then(() => {
        this.loop = null
        this.changed()
        // Something may have been added while the last round was ending.
        if (!this.closed && !this.hold && this.next()) this.start()
      })
    this.changed()
  }

  private next(): { row: YouTubeImportRow; item: YouTubeItemRow } | null {
    for (const row of this.deps.db.youtubeImports()) {
      const item = this.deps.db.youtubeItems(row.id).find(candidate => candidate.status === 'queued')
      if (item) return { row, item }
    }
    return null
  }

  private async work(): Promise<void> {
    while (!this.closed && !this.hold) {
      const next = this.next()
      if (!next) return
      const downloaded = await this.video(next.row, next.item)
      // A steady pace, like someone going through a playlist: YouTube turns away connections that rush.
      if (downloaded && this.next()) await this.sleep(this.deps.waits?.betweenVideos?.() ?? 2 * SECOND + Math.random() * 4 * SECOND)
    }
  }

  /** Gets one video into the library, or records why not. True if it was downloaded. */
  private async video(row: YouTubeImportRow, item: YouTubeItemRow): Promise<boolean> {
    const controller = new AbortController()
    const active: Active = this.active = { importId: row.id, youtubeId: item.youtubeId, controller, progress: { step: 'starting', progress: null, bytesPerSecond: null } }
    this.changed()
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const downloaded = await this.fetchVideo(row, item, active)
          this.streak = []
          this.holds.clear()
          return downloaded
        } catch (error) {
          if (controller.signal.aborted) return false
          const failure = this.failure(error, DOWNLOADING)
          this.deps.log(`${item.title}: ${failure.message}`)
          if (failure.report) console.warn(`[youtube] ${failure.report}`)
          if (failure.kind === 'unavailable') { this.deps.db.updateYouTubeItem(row.id, item.youtubeId, 'failed', failure, this.deps.ytdlp.version); return false }
          if (failure.kind !== 'outdated' && failure.kind !== 'unknown') { this.tell(error, failure, DOWNLOADING, true, this.names(row, item)); this.stop(failure); return false }
          if (attempt < TRIES) {
            active.progress = { step: 'starting', progress: null, bytesPerSecond: null }
            await this.sleep((this.deps.waits?.betweenTries ?? 10 * SECOND) * attempt, controller.signal)
            if (controller.signal.aborted) return false
            continue
          }
          this.deps.db.updateYouTubeItem(row.id, item.youtubeId, 'failed', failure, this.deps.ytdlp.version)
          this.tell(error, failure, DOWNLOADING, false, this.names(row, item))
          if (this.broken(row, item, failure)) this.tell(error, { ...failure, kind: 'outdated' }, DOWNLOADING, true, this.names(row, item))
          return false
        }
      }
    } finally {
      this.active = null
      this.changed()
    }
  }

  /** A video failed for no reason of its own. After a few in a row the downloader is to blame, not the videos: true once it is. */
  private broken(row: YouTubeImportRow, item: YouTubeItemRow, failure: YouTubeFailure): boolean {
    this.deps.checkForUpdate()
    this.streak.push({ importId: row.id, youtubeId: item.youtubeId })
    if (this.streak.length < BROKEN_STREAK) return false
    // They weren't at fault, so they are downloaded when it works again.
    for (const { importId, youtubeId } of this.streak) this.deps.db.updateYouTubeItem(importId, youtubeId, 'queued')
    this.streak = []
    this.stop({ kind: 'outdated', message: 'Most likely YouTube changed something. A Rolla update will fix it, and the downloads then carry on by themselves.', report: failure.report })
    return true
  }

  /** Stops every download over a problem they would all meet, until it is time to try again. */
  private stop(problem: YouTubeFailure): void {
    const seen = this.holds.get(problem.kind) ?? 0
    this.holds.set(problem.kind, seen + 1)
    const waits = (this.deps.waits?.retryAfter ?? RETRY_AFTER)[problem.kind]
    const wait = waits ? waits[Math.min(seen, waits.length - 1)] : null
    this.hold = { problem, retryAt: wait === null ? null : Date.now() + wait }
    this.watch()
  }

  private watch(): void {
    clearTimeout(this.holdTimer)
    const hold = this.hold
    if (!hold || hold.retryAt === null || this.closed) return
    const wasOnline = this.deps.online()
    // Checked in short steps: a long timer runs late after the computer has slept, and a connection
    // that comes back is worth trying at once.
    this.holdTimer = setTimeout(() => {
      if (this.hold !== hold) return
      const online = this.deps.online()
      if (online && (hold.retryAt! <= Date.now() || (hold.problem.kind === 'offline' && !wasOnline))) this.release()
      else this.watch()
    }, Math.min(this.deps.waits?.onlineCheck ?? 5 * SECOND, Math.max(0, hold.retryAt - Date.now()) || Infinity))
  }

  private release(): void {
    clearTimeout(this.holdTimer)
    this.hold = null
    this.start()
  }

  private sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (this.closed || signal?.aborted) return Promise.resolve()
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); this.wake = null; resolve() }
      const timer = setTimeout(done, ms)
      signal?.addEventListener('abort', done, { once: true })
      this.wake = done
    })
  }

  // ---------- One video ----------

  private folder(row: YouTubeImportRow): string { return join(this.deps.root(), row.folder) }

  private async fetchVideo(row: YouTubeImportRow, item: YouTubeItemRow, active: Active): Promise<boolean> {
    const { signal } = active.controller
    const folder = this.folder(row)
    const staging = join(folder, PARTIAL, item.youtubeId)
    let file = this.finished(folder, item.youtubeId)
    const downloaded = !file
    if (!this.deps.online() && !file) throw problemOf('offline')
    try { mkdirSync(staging, { recursive: true }) } catch (error) { throw problemOf((error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'disk' : 'files', String(error)) }
    if (this.deps.online() && !this.covering.has(row.id)) await this.cover(row, signal)
    signal.throwIfAborted()
    if (!file) {
      await this.checkSpace(folder, item)
      signal.throwIfAborted()
      await this.deps.ytdlp.download(item.youtubeId, staging, progress => { active.progress = progress; this.changed() }, signal)
      signal.throwIfAborted()
      const name = readdirSync(staging).find(candidate => /^video\.[a-z0-9]+$/i.test(candidate) && !/\.(?:part|json|ytdl|temp)$/i.test(candidate))
      if (!name) throw problemOf('unknown', `No video in the download folder: ${readdirSync(staging).join(', ')}`)
      // YouTube leaves some titles out of a playlist's list, but not out of the video's own details.
      file = join(folder, `${String(item.position).padStart(3, '0')} - ${safeName(this.details(staging)?.title ?? item.title, 60)} [${item.youtubeId}]${extname(name)}`)
      try { renameSync(join(staging, name), file) } catch (error) { throw problemOf('files', String(error)) }
    }
    const info = this.details(staging)
    const { size, mtimeMs } = statSync(file)
    const video = this.deps.db.importYouTubeVideo(row, item.youtubeId, { title: info?.title ?? item.title, path: file, size, mtimeMs, chapters: info?.chapters ?? [], url: `https://www.youtube.com/watch?v=${item.youtubeId}` })
    rmSync(staging, { recursive: true, force: true })
    try { rmdirSync(join(folder, PARTIAL)) } catch { /* another video's parts are in it */ }
    this.deps.onVideo(video)
    // Does nothing when there is one: this is for a connection that dropped just as it was fetched.
    if (this.deps.online()) await this.cover(row, signal)
    return downloaded
  }

  /** What yt-dlp wrote about a download. Without it only the chapters are lost. */
  private details(staging: string): VideoInfo | null {
    try { return videoInfo(JSON.parse(readFileSync(join(staging, 'video.info.json'), 'utf8'))) } catch { return null }
  }

  /** A video's file from an earlier download: Rolla ended before adding it, or it was added before. */
  private finished(folder: string, youtubeId: string): string | null {
    if (!existsSync(folder)) return null
    const name = readdirSync(folder).find(candidate => candidate.includes(`[${youtubeId}].`))
    return name ? join(folder, name) : null
  }

  private async checkSpace(folder: string, item: YouTubeItemRow): Promise<void> {
    // 1080p is about 0.35 MB a second, and joining picture and sound needs room for both copies.
    const needed = 500e6 + (item.durationMs ?? 40 * MINUTE) / 1000 * 0.7e6
    let free: number
    try { free = await (this.deps.freeBytes ?? (async path => { const stats = await statfs(path); return stats.bavail * stats.bsize }))(folder) } catch { return }
    if (free < needed) throw new YtdlpError('disk', `The next video needs about ${(needed / 1e9).toFixed(1)} GB of free disk space, and there is ${(free / 1e9).toFixed(1)} GB. Free some up and the downloads carry on.`)
  }

  private async coverNow(row: YouTubeImportRow): Promise<void> {
    const controller = new AbortController()
    this.covering.set(row.id, controller)
    await this.cover(row, controller.signal)
    this.covering.delete(row.id)
  }

  /** YouTube's picture as the instructional's cover. Not worth failing over: it is tried again with each video. */
  private async cover(row: YouTubeImportRow, signal: AbortSignal): Promise<void> {
    if (this.deps.db.listInstructionals().find(item => item.id === row.instructionalId)?.coverPath) return
    for (const url of row.covers) {
      const { protocol, hostname } = new URL(url)
      if (protocol !== 'https:' || !/(?:^|\.)(?:ytimg|ggpht|googleusercontent)\.com$/.test(hostname)) continue
      try {
        const response = await this.deps.fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15 * SECOND)]) })
        const type = /^image\/(jpeg|png|webp)/.exec(response.headers.get('content-type') ?? '')?.[1]
        if (!response.ok || !type) continue
        const path = join(this.folder(row), `cover.${type === 'jpeg' ? 'jpg' : type}`)
        const picture = Buffer.from(await response.arrayBuffer())
        // It may have been cancelled or deleted meanwhile, and its folder with it.
        if (signal.aborted) return
        mkdirSync(this.folder(row), { recursive: true })
        writeFileSync(path, picture)
        // Someone may have picked their own while this one was on its way.
        if (this.deps.db.listInstructionals().find(item => item.id === row.instructionalId)?.coverPath) return
        this.deps.db.updateInstructionalCover(row.instructionalId, path)
        this.deps.onInstructional(row.instructionalId, 'cover')
        return
      } catch { if (signal.aborted) return }
    }
  }

  private changed(): void { if (!this.closed) this.deps.emit(this.imports()) }

  /** `unknown` is what to say when nobody knows what went wrong. */
  private failure(error: unknown, operation: string, unknown?: string): YouTubeFailure {
    const known = error instanceof YtdlpError ? error : problemOf('unknown', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
    const report = ['outdated', 'unknown', 'program', 'files'].includes(known.kind)
      ? tidy([`Operation: ${operation}`, `Problem: ${known.kind}`, `Rolla ${this.deps.appVersion} with yt-dlp ${this.deps.ytdlp.version ?? '(none)'} on ${process.platform} ${process.arch}`, '', known.output.trim().slice(-2000)].join('\n'))
      : ''
    return { kind: known.kind, message: known.kind === 'unknown' && unknown ? unknown : known.message, report }
  }

  private names(row: YouTubeImportRow, item: YouTubeItemRow): string[] { return [row.title, row.sourceId, row.folder, item.title, item.youtubeId] }

  private tell(error: unknown, failure: YouTubeFailure, operation: string, stopped: boolean, names: string[] = []): void {
    // Looking something up again, or closing Rolla, ends the lookup before it.
    if (this.closed || (operation !== DOWNLOADING && !(error instanceof YtdlpError) && error instanceof Error && /^(?:Replaced by|Rolla is closing)/.test(error.message))) return
    const output = error instanceof YtdlpError ? error.output : error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    this.deps.report({ kind: failure.kind, operation, stopped, downloader: this.deps.ytdlp.version, output, names })
  }
}

const DOWNLOADING = 'Downloading a video'
const LOOKUP_FAILED = 'Rolla couldn’t read that from YouTube.'

/** Takes out what names the person: addresses, and their home folder. */
const tidy = (report: string) => scrub(report).replaceAll(homedir(), '~')

/** A title as a file name that every system accepts. */
export function safeName(title: string, length: number): string {
  // eslint-disable-next-line no-control-regex
  const name = [...title.normalize('NFC').replace(/[\x00-\x1f\x7f<>:"/\\|?*[\]]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, length).join('').replace(/^[. ]+|[. ]+$/g, '')
  return name || 'Untitled'
}
