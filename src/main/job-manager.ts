import { utilityProcess, type UtilityProcess } from 'electron'
import { appendFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AppDatabase } from './database'
import { discardWhisperAudio } from './media'
import type { ProcessingEvent, ProcessingJob, ProcessingStage, TranscriptOrigin, TranscriptSegment, Video, VisualFrame } from '../shared/types'

type Update = (video: Video) => void
type JobEvent = (event: ProcessingEvent) => void
type QueuedJob = { videoId: string; stage: ProcessingStage; attempt: number; forceTranscription: boolean }
type ActiveJob = { job: ProcessingJob; worker: UtilityProcess; lastMeaningfulActivityAt: number }
const MAX_ATTEMPTS = 3
const STALL_TIMEOUT_MS = 5 * 60_000
const JOB_HISTORY_RETENTION_DAYS = 7
const MAX_JOB_LOG_BYTES = 1024 * 1024

export class ProcessingJobManager {
  private shutdownPromise: Promise<void> | null = null
  private queue: QueuedJob[] = []; private active = new Map<string, ActiveJob>(); private removedJobs = new Set<string>(); private stoppingJobs = new Set<string>(); private readonly concurrency = 10; private readonly watchdog: NodeJS.Timeout
  constructor(private db: AppDatabase, private assetsRoot: string, private logsRoot: string, private onVideo: Update, private onEvent: JobEvent) { mkdirSync(logsRoot, { recursive: true }); this.watchdog = setInterval(() => this.detectStalledWorkers(), 15_000); this.watchdog.unref() }
  recover(): void {
    const recovering = new Set<string>()
    for (const job of this.db.recoverableJobs()) {
      recovering.add(job.videoId)
      if (job.errorCode === 'APP_SHUTDOWN' || job.status === 'queued') this.enqueue(job.videoId, job.stage, job.attempt)
      else this.retryOrFail(job.videoId, job.attempt, `Recovered unfinished ${job.stage.replaceAll('_', ' ')} job.`, job.stage)
    }
    for (const video of this.db.listVideos()) if (video.stage === 'queued' && !recovering.has(video.id)) this.enqueue(video.id)
    const before = new Date(Date.now() - JOB_HISTORY_RETENTION_DAYS * 864e5).toISOString(); for (const path of this.db.pruneJobs(before)) rmSync(path, { force: true })
  }
  enqueue(id: string, stage: ProcessingStage = 'queued', attempt = 1, forceTranscription = false): void {
    const source = this.db.getVideo(id)
    if (!source) return
    const videoId = source.id
    if ([...this.active.values()].some(active => active.job.videoId === videoId) || this.queue.some(item => item.videoId === videoId)) return
    this.queue.push({ videoId, stage, attempt, forceTranscription })
    this.db.updateVideo(videoId, { stage: 'queued', progress: 0, error: null })
    const queued = this.db.getVideo(videoId)
    if (queued) this.onVideo(queued)
    void this.next()
  }
  refreshTerminology(videoIds?: string[]): number { const only = videoIds ? new Set(videoIds) : null; const videos = this.db.listVideos().filter(video => video.transcriptOrigin && (!only || only.has(video.id))); for (const video of videos) this.enqueue(video.id, 'queued', 1, video.transcriptOrigin === 'local_whisper'); return videos.length }
  async cancel(videoId: string): Promise<void> { const active = [...this.active.values()].find(item => item.job.videoId === videoId); if (!active) return; this.db.updateJob(active.job.id, { status: 'cancelling', lastActivityAt: new Date().toISOString() }); this.event(active.job.id, 'warning', 'Cancellation requested.', active.job.stage); active.worker.postMessage({ type: 'cancel', jobId: active.job.id }) }
  async removeVideos(videoIds: string[]): Promise<void> { const target = new Set(videoIds); this.queue = this.queue.filter(item => !target.has(item.videoId)); await Promise.all([...this.active.entries()].filter(([, active]) => target.has(active.job.videoId)).map(async ([jobId, active]) => { this.removedJobs.add(jobId); active.worker.postMessage({ type: 'cancel', jobId }); await this.waitForExit(active.worker, 5000); active.worker.kill(); this.active.delete(jobId) })); void this.next() }
  shutdown(): Promise<void> {
    return this.shutdownPromise ??= Promise.resolve().then(() => this.stopWorkers())
  }
  private async stopWorkers(): Promise<void> {
    clearInterval(this.watchdog)
    const workers = [...this.active.entries()]
    const exits = workers.map(([, active]) => this.waitForExit(active.worker, 5000))
    for (const [jobId, active] of workers) {
      this.stoppingJobs.add(jobId)
      if (this.db.getJob(jobId)?.status !== 'cancelling') {
        this.db.updateJob(jobId, { status: 'interrupted', errorCode: 'APP_SHUTDOWN', lastActivityAt: new Date().toISOString() })
      }
      try { active.worker.postMessage({ type: 'cancel', jobId }) } catch { active.worker.kill() }
    }
    await Promise.all(workers.map(async ([jobId, active], index) => {
      if (!await exits[index]) active.worker.kill()
      const job = this.db.getJob(jobId)
      if (job?.status === 'interrupted') {
        discardWhisperAudio(join(this.assetsRoot, job.videoId))
        this.db.updateVideo(job.videoId, { stage: 'queued', error: null })
      }
      if (job?.status === 'cancelling') {
        discardWhisperAudio(join(this.assetsRoot, job.videoId))
        this.db.updateJob(jobId, { status: 'cancelled', finishedAt: new Date().toISOString(), errorMessage: 'Cancelled by user.' })
        this.db.updateVideo(job.videoId, { stage: 'cancelled', error: 'Processing cancelled.' })
      }
      this.stoppingJobs.delete(jobId)
    }))
    this.active.clear()
  }
  private waitForExit(worker: UtilityProcess, timeoutMs: number): Promise<boolean> { return new Promise(resolve => { const timer = setTimeout(() => resolve(false), timeoutMs); worker.once('exit', () => { clearTimeout(timer); resolve(true) }) }) }
  private async next(): Promise<void> { while (!this.shutdownPromise && this.active.size < this.concurrency && this.queue.length) { const item = this.queue.shift()!; const job = this.db.createJob(item.videoId, join(this.logsRoot, `${Date.now()}-${item.videoId}.log`), item.stage, item.attempt); this.db.updateJob(job.id, { status: 'running', startedAt: new Date().toISOString(), lastActivityAt: new Date().toISOString() }); this.event(job.id, 'stage', `Job started (attempt ${job.attempt}/${MAX_ATTEMPTS}).`, 'inspecting'); let worker: UtilityProcess; try { worker = utilityProcess.fork(join(__dirname, 'processor-worker.js')) } catch (error) { this.failOrRetry(job, `Unable to start worker: ${error instanceof Error ? error.message : String(error)}`); continue } this.active.set(job.id, { job, worker, lastMeaningfulActivityAt: Date.now() }); worker.on('message', message => this.handle(message as Record<string, unknown>)); worker.on('error', error => this.workerExited(job.id, `Worker error: ${String(error)}`)); worker.on('exit', code => this.workerExited(job.id, `Worker exited unexpectedly${code == null ? '' : ` (code ${code})`}.`)); const video = this.db.getVideo(item.videoId); const instructional = video && this.db.listInstructionals().find(value => value.id === video.instructionalId); if (video) worker.postMessage({ type: 'start', jobId: job.id, videoId: item.videoId, sourcePath: video.sourcePath, assetsRoot: this.assetsRoot, logPath: job.logPath, instructionalTitle: instructional?.title ?? '', videoTitle: video.title, forceTranscription: item.forceTranscription }); else this.failOrRetry(job, 'Video disappeared before its worker could start.') } }
  private detectStalledWorkers(): void { const now = Date.now(); for (const [jobId, active] of this.active) { if (this.stoppingJobs.has(jobId) || now - active.lastMeaningfulActivityAt < STALL_TIMEOUT_MS) continue; active.worker.kill(); this.failOrRetry(active.job, `WORKER_STALLED: No processing output for ${Math.round(STALL_TIMEOUT_MS / 60_000)} minutes.`) } }
  private workerExited(jobId: string, message: string): void { const active = this.active.get(jobId); if (!active) return; this.active.delete(jobId); if (!this.removedJobs.has(jobId) && !this.stoppingJobs.has(jobId)) this.failOrRetry(active.job, message); void this.next() }
  private failOrRetry(job: ProcessingJob, message: string): void { if (!this.active.delete(job.id) && this.removedJobs.has(job.id)) return; const at = new Date().toISOString(); this.db.updateJob(job.id, { status: 'failed', finishedAt: at, lastActivityAt: at, errorCode: 'WORKER_FAILURE', errorMessage: message }); this.event(job.id, 'failure', message, job.stage); this.retryOrFail(job.videoId, job.attempt, message, job.stage) }
  private retryOrFail(videoId: string, completedAttempt: number, reason: string, stage: ProcessingStage): void {
    const video = this.db.getVideo(videoId)
    if (!video) return
    if (completedAttempt >= MAX_ATTEMPTS) {
      discardWhisperAudio(join(this.assetsRoot, video.id))
      this.db.updateVideo(video.id, { stage: 'failed', error: `${reason} Automatic retry limit (${MAX_ATTEMPTS}) reached.` })
      this.onVideo(this.db.getVideo(video.id)!)
      return
    }
    this.enqueue(video.id, stage, completedAttempt + 1)
  }
  private event(jobId: string, type: ProcessingEvent['type'], message: string | null, stage: ProcessingStage | null = null, progress: number | null = null, processedMs: number | null = null, persist = true): void { const event = persist ? this.db.addJobEvent(jobId, type, message, stage, progress, processedMs) : { id: randomUUID(), jobId, at: new Date().toISOString(), type, stage, progress, processedMs, message }; this.onEvent(event); if (message) this.appendJobLog(jobId, `${event.at} [${type}] ${message}\n`) }
  private appendJobLog(jobId: string, entry: string): void { const path = this.db.getJob(jobId)?.logPath; if (!path || (existsSync(path) && statSync(path).size >= MAX_JOB_LOG_BYTES)) return; appendFileSync(path, entry) }
  private handle(message: Record<string, unknown>): void { const jobId = String(message.jobId); if (this.removedJobs.has(jobId)) return; const active = this.active.get(jobId); const job = active?.job; if (!job) return; const video = this.db.getVideo(job.videoId); if (!video) return; const type = String(message.type); const at = new Date().toISOString(); if (type !== 'heartbeat' || job.stage === 'waiting_for_source') active!.lastMeaningfulActivityAt = Date.now()
    if (type === 'stage') { const stage = message.stage as ProcessingStage; job.stage = stage; this.db.updateJob(job.id, { stage, lastActivityAt: at }); this.db.updateVideo(video.id, { stage, progress: 0, error: null }); this.event(job.id, 'stage', `Started ${stage.replaceAll('_',' ')}.`, stage); this.onVideo(this.db.getVideo(video.id)!); return }
    if (type === 'duration') { this.db.updateJob(job.id, { totalMs: message.totalMs as number | null, lastActivityAt: at }); return }
    if (type === 'progress') { const progress = message.progress as number; this.db.updateJob(job.id, { progress, processedMs: message.processedMs as number | null, lastActivityAt: at }); this.db.updateVideo(video.id, { progress: Math.round(progress * 100) }); this.event(job.id, 'progress', null, job.stage, progress, message.processedMs as number | null, false); this.onVideo(this.db.getVideo(video.id)!); return }
    if (type === 'heartbeat') { this.db.updateJob(job.id, { lastActivityAt: at }); this.event(job.id, 'heartbeat', 'Worker is active.', job.stage, null, null, false); return }
    if (type === 'stdout' || type === 'stderr') { this.db.updateJob(job.id, { lastActivityAt: at }); this.event(job.id, type, String(message.message ?? ''), job.stage, null, null, false); return }
    if (type === 'transcript') { this.db.replaceTranscript(video.id, message.origin as TranscriptOrigin, null, message.segments as Omit<TranscriptSegment, 'id'|'videoId'>[], { promptFingerprint: message.promptFingerprint as string | null | undefined }); return }
    if (type === 'visual_frames') { this.db.replaceVisualFrames(video.id, message.frames as Omit<VisualFrame,'id'|'videoId'|'createdAt'>[]); return }
    if (type === 'completed') { this.db.updateVideo(video.id, { durationMs: message.durationMs as number | null, stage: 'ready', progress: 100, error: null }); this.db.updateJob(job.id, { status: 'succeeded', progress: 1, finishedAt: at, lastActivityAt: at, errorCode: null, errorMessage: null }); this.event(job.id, 'completed', 'Processing complete.', 'ready', 1); this.finish(job.id); return }
    if (type === 'cancelled' && this.stoppingJobs.has(jobId) && this.db.getJob(jobId)?.errorCode === 'APP_SHUTDOWN') {
      this.db.updateVideo(video.id, { stage: 'queued', error: null })
      this.finish(jobId)
      return
    }
    if (type === 'cancelled') { discardWhisperAudio(join(this.assetsRoot, video.id)); this.db.updateVideo(video.id, { stage: 'cancelled', error: 'Processing cancelled.' }); this.db.updateJob(job.id, { status: 'cancelled', finishedAt: at, lastActivityAt: at, errorMessage: 'Cancelled by user.' }); this.event(job.id, 'cancelled', 'Cancelled by user.', job.stage); this.finish(job.id); return }
    if (type === 'failed') { discardWhisperAudio(join(this.assetsRoot, video.id)); const raw = String(message.message ?? 'Unexpected worker failure.'); const [prefix, ...rest] = raw.split(':'); const code = /^[A-Z_]+$/.test(prefix) ? prefix : 'PROCESS_FAILED'; this.db.updateVideo(video.id, { stage: 'failed', error: raw }); this.db.updateJob(job.id, { status: 'failed', finishedAt: at, lastActivityAt: at, errorCode: code, errorMessage: rest.join(':').trim() || raw }); this.event(job.id, 'failure', raw, job.stage); this.finish(job.id) }
  }
  private finish(jobId: string): void { const active = this.active.get(jobId); const video = active && this.db.getVideo(active.job.videoId); if (video) this.onVideo(video); active?.worker.kill(); this.active.delete(jobId); void this.next() }
  /** How many videos are being worked on now, not counting those waiting. */
  activeCount(): number { return this.active.size }
  jobs(videoId?: string): ProcessingJob[] { return this.db.listJobs(videoId) }
}
