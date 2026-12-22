import { utilityProcess, type UtilityProcess } from 'electron'
import { join } from 'node:path'
import type { AppDatabase } from './database'
import type { FolderImportJob, FolderImportStage } from '../shared/types'

type Active = { job: FolderImportJob; worker: UtilityProcess; stopping: boolean }

/** Keeps expensive recursive discovery and ffmpeg validation outside Electron's main process. */
export class FolderImportManager {
  private queue: string[] = []
  private active: Active | null = null
  private removed = new Set<string>()
  private readonly pump: NodeJS.Timeout
  constructor(private db: AppDatabase, private onUpdate: (job: FolderImportJob) => void, private enqueueVideo: (id: string) => void) {
    // Keep persisted work moving if a transient worker-launch failure occurs
    // while Electron is starting or rebuilding in development.
    this.pump = setInterval(() => void this.next(), 2_000)
    this.pump.unref()
  }

  recover(): void { for (const job of this.db.recoverFolderImports()) if (job.status === 'queued') this.enqueue(job.id) }
  enqueue(id: string): void { if (this.active?.job.id === id || this.queue.includes(id)) return; const job = this.db.getFolderImport(id); if (!job || job.status === 'completed') return; this.db.updateFolderImport(id, { status: 'queued', stage: 'queued', error: null }); this.queue.push(id); this.emit(id); void this.next() }
  async shutdown(): Promise<void> {
    clearInterval(this.pump)
    this.queue = []
    const active = this.active
    if (!active) return
    active.stopping = true
    this.db.updateFolderImport(active.job.id, { status: 'paused', stage: active.job.stage })
    this.emit(active.job.id)
    active.worker.postMessage({ type: 'cancel', importId: active.job.id })
    const exited = await this.waitForExit(active.worker, 1_500)
    if (!exited) active.worker.kill()
    if (this.active?.job.id === active.job.id) this.active = null
  }
  async removeInstructional(instructionalId: string): Promise<void> {
    const queued = this.db.listFolderImports().filter(job => job.instructionalId === instructionalId).map(job => job.id)
    for (const id of queued) this.removed.add(id)
    this.queue = this.queue.filter(id => !this.removed.has(id))
    const active = this.active
    if (!active || active.job.instructionalId !== instructionalId) return
    active.stopping = true
    this.removed.add(active.job.id)
    active.worker.postMessage({ type: 'cancel', importId: active.job.id })
    const exited = await this.waitForExit(active.worker, 1_500)
    if (!exited) active.worker.kill()
    if (this.active?.job.id === active.job.id) this.active = null
  }
  private async next(): Promise<void> {
    let startingId: string | null = null
    try {
      if (this.active || !this.queue.length) return
      const id = this.queue.shift()!
      startingId = id
      const job = this.db.getFolderImport(id)
      if (!job || job.status === 'completed') return this.next()
      const running = this.db.updateFolderImport(id, { status: 'running', stage: 'scanning', error: null })!
      const worker = utilityProcess.fork(join(__dirname, 'folder-import-worker.js'))
      this.active = { job: running, worker, stopping: false }
      worker.on('message', message => this.handle(message as Record<string, unknown>))
      worker.once('exit', () => this.exited(id))
      worker.postMessage({ type: 'start', importId: id, folder: running.folder, known: this.db.folderImportItems(id).map(item => ({ path: item.path, size: item.size, mtimeMs: item.mtimeMs, kind: item.kind })) })
      this.emit(id)
    } catch (error) {
      const active = this.active
      if (active) {
        this.active = null
        this.db.updateFolderImport(active.job.id, { status: 'failed', error: `Folder import could not start: ${error instanceof Error ? error.message : String(error)}` })
        this.emit(active.job.id)
      } else if (startingId) {
        this.db.updateFolderImport(startingId, { status: 'failed', error: `Folder import could not start: ${error instanceof Error ? error.message : String(error)}` })
        this.emit(startingId)
      }
      void this.next()
    }
  }
  private handle(message: Record<string, unknown>): void {
    const id = String(message.importId ?? '')
    if (!id || this.removed.has(id) || this.active?.job.id !== id) return
    const type = String(message.type)
    if (type === 'stage') this.db.updateFolderImport(id, { status: 'running', stage: message.stage as FolderImportStage })
    if (type === 'discovered') {
      const candidates = Array.isArray(message.candidates) ? message.candidates : [message]
      this.db.checkpointFolderFiles(id, candidates.map(candidate => {
        const value = candidate as Record<string, unknown>
        return { path: String(value.path), size: Number(value.size), mtimeMs: Number(value.mtimeMs) }
      }))
    }
    if (type === 'validated') {
      const result = this.db.completeFolderFile(id, { path: String(message.path), size: Number(message.size), mtimeMs: Number(message.mtimeMs), kind: message.kind as 'video'|'image'|'ignored', width: message.width == null ? null : Number(message.width), height: message.height == null ? null : Number(message.height) })
      if (result.item.kind === 'image') this.db.refreshFolderImportCover(id)
      if (result.video) this.enqueueVideo(result.video.id)
    }
    if (type === 'deferred') {
      this.db.checkpointFolderFile(id, { path: String(message.path), size: Number(message.size), mtimeMs: Number(message.mtimeMs), kind: 'pending' })
    }
    if (type === 'completed') {
      const job = this.db.getFolderImport(id)
      this.db.updateFolderImport(id, job?.videoFiles ? { status: 'completed', stage: 'completed', error: null } : { status: 'failed', error: 'No videos that Rolla can read were found in this folder.' })
      this.emit(id)
      this.finish(id)
      return
    }
    if (type === 'paused' || type === 'failed') {
      this.db.updateFolderImport(id, { status: type, error: String(message.message ?? 'Folder import failed.') })
      this.emit(id)
      this.finish(id)
      return
    }
    this.emit(id)
  }
  private exited(id: string): void {
    const active = this.active
    if (!active || active.job.id !== id) return
    if (this.removed.has(id)) { this.active = null; void this.next(); return }
    const job = this.db.getFolderImport(id)
    if (job && job.status === 'running') this.db.updateFolderImport(id, active.stopping ? { status: 'paused' } : { status: 'failed', error: 'The folder import worker exited unexpectedly.' })
    this.active = null
    this.emit(id)
    void this.next()
  }
  private finish(id: string): void {
    const active = this.active
    if (!active || active.job.id !== id) return
    this.active = null
    active.worker.kill()
    void this.next()
  }
  private emit(id: string): void { const job = this.db.getFolderImport(id); if (job) this.onUpdate(job) }
  /** Tries one import again, or all that are paused. */
  resume(id?: string): void {
    if (id) { this.enqueue(id); return }
    for (const job of this.db.listFolderImports(false)) {
      if (job.status === 'paused' || job.status === 'queued') this.enqueue(job.id)
    }
  }
  health(): { active: FolderImportJob | null; queued: number; paused: number; failed: number } {
    const jobs = this.db.listFolderImports(false)
    return { active: this.active?.job ?? null, queued: jobs.filter(job => job.status === 'queued').length, paused: jobs.filter(job => job.status === 'paused').length, failed: jobs.filter(job => job.status === 'failed').length }
  }
  private waitForExit(worker: UtilityProcess, timeoutMs: number): Promise<boolean> { return new Promise(resolve => { const timer = setTimeout(() => resolve(false), timeoutMs); worker.once('exit', () => { clearTimeout(timer); resolve(true) }) }) }
}
