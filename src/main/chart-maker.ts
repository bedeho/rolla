// Makes an instructional's flow chart in the background, when someone presses the button
// (src/shared/agent-chart.ts has the shape and the wording, chart-agent/ the agent that makes it).
//
// A chart takes several minutes and most of a dollar, so nothing paid for is lost: the agent's run is
// kept in a file after every reply, and goes on from there after a restart, a lost connection or an
// empty balance. The row in chart_jobs says that there is a run, and what became of it.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppDatabase, ChartJobRow } from './database'
import { holdAfter, holdWithout, refusedForGood, type AiHold } from './ai-hold'
import { ChartNotMade, instructionalText, newRun, runChartAgent, type AgentReply, type AgentRequest, type AgentRun } from './chart-agent/agent'
import type { AgentTranscripts, AgentVideos } from './chart-agent/checks'
import { pictureAnswer } from './chart-agent/pictures'
import type { FileState } from './cloud-files'
import { chartCostMicros, chartMinutes, CHART_PAUSE_TEXT, type ChartMaking, type ChartPause, type ChartStep, type ShownChart } from '../shared/agent-chart'
import type { ApiAvailability } from '../shared/api-key'
import { CHART_AGENT_EFFORT, CHART_AGENT_MODEL } from '../shared/models'
import type { Video } from '../shared/types'

/** Failures nobody can explain are tried this many times. */
const MAX_ATTEMPTS = 3
/** Waits before trying again after a lost connection or a busy server. The last one repeats. */
const RETRY_MS = [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000]
/** A run paused for want of access goes on by itself this many times, then waits to be asked. */
const MAX_AUTO_RESUMES = 3
/** A run stops when it has cost this much, or twice what was expected. */
const LEAST_CAP_MICROS = 1_200_000
/** Stages a video stays in: one in any other stage is still being worked on. */
const SETTLED: ReadonlySet<Video['stage']> = new Set(['ready', 'warning', 'failed', 'cancelled'])

/** What is kept of a run between requests, and between runs of Rolla. */
interface KeptRun {
  /** The transcripts it was given. With others, it starts over. */
  fingerprint: string
  /** The videos behind the names the agent knows them by. */
  videos: Record<string, { id: string; title: string }>
  run: AgentRun
  /** What paid for it so far. */
  payer?: ApiAvailability['source']
}
/** Why a run is standing still. Not kept between runs of Rolla. */
interface Hold { pause: ChartPause | null; message: string; retryAt: number | null }

export interface ChartMakerOptions {
  db: AppDatabase
  /** Where runs are kept while they last. */
  folder: string
  /** Puts one request to the model. */
  ask(request: AgentRequest, signal: AbortSignal): Promise<AgentReply>
  /** Whether AI can be paid for now and by what, asked afresh when the last answer said no. */
  availability(): Promise<ApiAvailability>
  /** Reports a request that failed for good, and returns what to tell the person. */
  failed(error: unknown): string
  /** What the store says about an instructional with this title. */
  description(title: string): string
  fileState(path: string): Promise<FileState>
  /** Told the state of an instructional whenever it changes. */
  emit(making: ChartMaking): void
  /** Puts a finished chart where the person finds it. */
  keep(instructionalId: string, shown: ShownChart): void
  pictures?: typeof pictureAnswer
  log?(message: string): void
}

/** A run of another payer's: OpenAI can't read back the thinking it gave to somebody else's account. */
function withoutThinking(run: AgentRun): AgentRun {
  return { ...run, input: run.input.filter(item => item.type !== 'reasoning').map(item => { const plain = { ...item }; delete plain.id; return plain }) }
}

export class ChartMaker {
  /** The one being made now. The others wait for it. */
  private active: { id: string; stop: AbortController; work: Promise<void> } | null = null
  private holds = new Map<string, Hold>()
  private steps = new Map<string, ChartStep>()
  private spent = new Map<string, number>()
  private waits = new Map<string, number>()
  private autoResumes = new Map<string, number>()
  private timers = new Map<string, NodeJS.Timeout>()
  private closed = false

  constructor(private readonly options: ChartMakerOptions) { mkdirSync(options.folder, { recursive: true }) }

  /** Goes on with what was left when Rolla last closed or crashed. */
  recover(): void {
    const { db, folder } = this.options
    const jobs = db.chartJobs()
    for (const name of readdirSync(folder)) if (!jobs.some(job => this.file(job.instructionalId) === join(folder, name))) rmSync(join(folder, name), { force: true })
    for (const job of jobs) {
      if (job.status !== 'working' || this.active?.id === job.instructionalId) continue
      // The attempt was counted before it began, so one that crashes Rolla ends here.
      db.saveChartJob(job.attempts >= MAX_ATTEMPTS ? { ...job, status: 'failed', detail: 'Rolla closed three times while making this chart.' } : { ...job, status: 'waiting' })
    }
    for (const job of db.chartJobs()) this.changed(job.instructionalId)
    this.next()
  }

  /** Quitting: what is running goes on next time, and does not count as a failed attempt. */
  shutdown(): void {
    if (this.closed) return
    this.closed = true
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.active?.stop.abort()
    for (const job of this.options.db.chartJobs()) if (job.status === 'working') this.options.db.saveChartJob({ ...job, status: 'waiting', attempts: Math.max(0, job.attempts - 1) })
  }

  /** Everything under way or stuck, for the Processing drawer. */
  list(): ChartMaking[] { return this.options.db.chartJobs().map(job => this.making(job.instructionalId)) }

  making(instructionalId: string): ChartMaking {
    const job = this.job(instructionalId); const hold = this.holds.get(instructionalId)
    const videos = this.videos(instructionalId)
    const durationMs = videos.filter(video => video.transcriptOrigin).reduce((sum, video) => sum + (video.durationMs ?? 0), 0)
    const costMicros = chartCostMicros(durationMs)
    const spent = job ? this.spent.get(instructionalId) ?? 0 : 0
    return {
      instructionalId,
      state: !job ? 'idle' : job.status === 'failed' ? 'failed' : hold ? hold.pause ? 'paused' : 'waiting' : 'working',
      step: job && this.active?.id === instructionalId ? this.steps.get(instructionalId) ?? null : null,
      pause: hold?.pause ?? null, message: job?.status === 'failed' ? job.detail : hold?.message ?? null, retryAt: hold?.retryAt ?? null,
      costMicros, leftMicros: Math.max(costMicros - spent, 50_000), minutes: chartMinutes(durationMs),
      notReady: !videos.length ? 'Add its videos first.'
        : videos.some(video => !SETTLED.has(video.stage)) ? 'You can make it once every video has been transcribed.'
          : !durationMs ? 'It needs a transcript, and none of these videos has one.' : null,
    }
  }

  /** Asked for again while it runs, it changes nothing. */
  start(instructionalId: string): ChartMaking {
    if (!this.job(instructionalId)) {
      const { notReady } = this.making(instructionalId)
      if (notReady) throw new Error(notReady)
      this.clear(instructionalId)
      this.options.db.saveChartJob({ instructionalId, status: 'waiting', attempts: 0, detail: null, paidBy: null })
    }
    this.next()
    return this.changed(instructionalId)
  }

  /** Goes on with a run that stands still, or tries a failed one again. Pressed by a person, who thereby agrees to whatever pays now. */
  resume(instructionalId: string): ChartMaking {
    const job = this.job(instructionalId)
    if (job && this.active?.id !== instructionalId) {
      this.clear(instructionalId)
      this.options.db.saveChartJob({ ...job, status: 'waiting', attempts: 0, detail: null, paidBy: null })
      this.next()
    }
    return this.changed(instructionalId)
  }

  /** Ends a run at once. Nothing of it is kept. */
  stop(instructionalId: string): ChartMaking {
    this.end(instructionalId)
    if (this.active?.id === instructionalId) this.active.stop.abort()
    return this.changed(instructionalId)
  }

  /** AI access changed (a key saved, credit arrived). Runs paused for want of it go on when something can pay. */
  accessChanged(usable: boolean): void {
    if (!usable) return
    for (const [id, { pause }] of [...this.holds]) {
      if (pause !== 'credit' && pause !== 'own-credit' && pause !== 'access') continue
      const times = this.autoResumes.get(id) ?? 0
      if (times >= MAX_AUTO_RESUMES) continue
      this.autoResumes.set(id, times + 1)
      this.release(id)
      this.changed(id)
    }
    this.next()
  }

  /** The computer woke up or came online: what waits for a connection is tried now. */
  connectionMayBeBack(): void {
    for (const [id, { pause }] of [...this.holds]) if (!pause) { this.release(id); this.changed(id) }
    this.next()
  }

  /** Resolves when nothing is being made: for tests. */
  async idle(): Promise<void> { while (this.active) await this.active.work }

  private job(instructionalId: string): ChartJobRow | undefined { return this.options.db.chartJobs().find(job => job.instructionalId === instructionalId) }
  private videos(instructionalId: string): Video[] { return this.options.db.listVideosInChapterOrder().filter(video => video.instructionalId === instructionalId) }
  private file(instructionalId: string): string { return join(this.options.folder, `${instructionalId.replace(/[^\w-]/g, '_')}.json`) }

  private changed(instructionalId: string, made = false): ChartMaking {
    const making = this.making(instructionalId)
    if (!this.closed) this.options.emit(made ? { ...making, made } : making)
    return making
  }

  private release(instructionalId: string): void {
    this.holds.delete(instructionalId)
    clearTimeout(this.timers.get(instructionalId))
    this.timers.delete(instructionalId)
  }

  private clear(instructionalId: string): void {
    this.release(instructionalId)
    for (const kept of [this.steps, this.waits, this.autoResumes]) kept.delete(instructionalId)
  }

  private end(instructionalId: string): void {
    this.clear(instructionalId)
    this.spent.delete(instructionalId)
    this.options.db.removeChartJob(instructionalId)
    rmSync(this.file(instructionalId), { force: true })
  }

  private hold(instructionalId: string, pause: ChartPause | null, message?: string): void {
    this.release(instructionalId)
    if (pause) { this.holds.set(instructionalId, { pause, message: message ?? CHART_PAUSE_TEXT[pause], retryAt: null }); return }
    const times = this.waits.get(instructionalId) ?? 0
    const delay = RETRY_MS[Math.min(times, RETRY_MS.length - 1)]
    this.waits.set(instructionalId, times + 1)
    this.holds.set(instructionalId, { pause: null, message: message ?? '', retryAt: Date.now() + delay })
    const timer = setTimeout(() => { this.release(instructionalId); this.next(); this.changed(instructionalId) }, delay)
    timer.unref?.()
    this.timers.set(instructionalId, timer)
  }

  private next(): void {
    if (this.closed || this.active) return
    const job = this.options.db.chartJobs().find(item => item.status === 'waiting' && !this.holds.has(item.instructionalId))
    if (!job) return
    const id = job.instructionalId; const stop = new AbortController()
    const work = this.work(job, stop.signal).catch(error => {
      if (stop.signal.aborted || this.closed) return
      this.failed(job, error)
      this.options.log?.(`Flow chart: not finished: ${error instanceof Error ? error.message : error}`)
    }).finally(() => {
      this.active = null
      this.steps.delete(id)
      if (this.closed) return
      if (this.job(id)) this.changed(id)
      this.next()
    })
    this.active = { id, stop, work }
  }

  private async work(job: ChartJobRow, signal: AbortSignal): Promise<void> {
    const { db, ask, log = () => undefined, pictures = pictureAnswer } = this.options
    const id = job.instructionalId
    const instructional = db.listInstructionals().find(item => item.id === id)
    if (!instructional) { this.end(id); return }
    const all = this.videos(id).filter(video => video.transcriptOrigin)

    // The agent looks into the videos, so they have to be here.
    const states = await Promise.all(all.map(video => this.options.fileState(video.sourcePath)))
    signal.throwIfAborted()
    if (states.some(state => state !== 'local')) { this.hold(id, 'videos', states.includes('missing') ? 'Some of its videos can’t be found. Is the drive they are on connected?' : 'Some of its videos are only in cloud storage. Download them in Finder, then try again.'); return }
    const availability = await this.options.availability()
    signal.throwIfAborted()
    if (!availability.usable) { this.takeHold(id, holdWithout(availability)); return }
    if (job.paidBy === 'credit' && availability.source === 'own-key') { this.hold(id, 'own-key'); return }

    // Counted and saved before it begins: if this is what brings Rolla down, it is not tried forever.
    db.saveChartJob({ ...job, status: 'working', attempts: job.attempts + 1, paidBy: availability.source, detail: null })

    const fingerprint = db.transcriptFingerprint(id)
    let kept = this.read(id, fingerprint)
    if (kept && !Object.values(kept.videos).every(({ id: videoId }) => all.some(video => video.id === videoId))) kept = null
    const named = kept ? Object.entries(kept.videos).map(([name, { id: videoId }]) => [name, all.find(video => video.id === videoId)!] as const) : all.map((video, index) => [`v${index + 1}`, video] as const)
    const videos: AgentVideos = {}; const transcripts: AgentTranscripts = {}
    for (const [name, video] of named) {
      const lines = db.subtitles(video.id)
      videos[name] = { title: video.title, path: video.sourcePath, duration: Math.floor((video.durationMs ?? lines.at(-1)?.endMs ?? 0) / 1000) }
      transcripts[name] = lines.filter(line => line.text.trim()).map(line => [Math.floor(line.startMs / 1000), line.text.trim().split(/\s+/).join(' ')])
    }
    kept ??= {
      fingerprint, videos: Object.fromEntries(named.map(([name, { id: videoId, title }]) => [name, { id: videoId, title }])),
      run: newRun(instructionalText({ name: instructional.title, description: this.options.description(instructional.title), videos, transcripts }), CHART_AGENT_MODEL, CHART_AGENT_EFFORT),
    }
    if (kept.payer && kept.payer !== availability.source) kept.run = withoutThinking(kept.run)
    const current: KeptRun = { ...kept, payer: availability.source }
    this.spent.set(id, current.run.micros)

    const chart = await runChartAgent({
      run: current.run, videos, transcripts, signal, log: message => log(`Flow chart of ${instructional.title}: ${message}`),
      maxMicros: Math.max(LEAST_CAP_MICROS, 2 * this.making(id).costMicros),
      ask: request => ask(request, signal),
      pictures: (tool, input) => pictures(tool, input, videos, signal),
      onStep: step => { this.steps.set(id, step); if (!signal.aborted) this.changed(id) },
      save: run => {
        // Stopped meanwhile: its file is gone, and stays gone.
        if (signal.aborted && !this.closed) return
        this.spent.set(id, run.micros)
        this.waits.delete(id); this.autoResumes.delete(id)
        const file = this.file(id)
        writeFileSync(`${file}.new`, JSON.stringify({ ...current, run }))
        renameSync(`${file}.new`, file)
      },
    })
    signal.throwIfAborted()
    // The instructional may have been deleted meanwhile, and its job with it.
    if (!this.job(id)) { this.end(id); return }
    this.options.keep(id, { version: 1, chart, videos: current.videos })
    this.end(id)
    this.changed(id, true)
  }

  private read(instructionalId: string, fingerprint: string): KeptRun | null {
    try {
      const kept = JSON.parse(readFileSync(this.file(instructionalId), 'utf8')) as KeptRun
      return kept.fingerprint === fingerprint && Array.isArray(kept.run.input) ? kept : null
    } catch { return null }
  }

  private takeHold(id: string, { pause, message }: AiHold): void { this.hold(id, pause, message) }

  private failed(job: ChartJobRow, error: unknown): void {
    const { db } = this.options; const id = job.instructionalId
    const now = this.job(id)
    if (!now) { this.end(id); return }
    if (error instanceof ChartNotMade) {
      // Its run led nowhere, so trying again begins a new one.
      rmSync(this.file(id), { force: true }); this.spent.delete(id)
      db.saveChartJob({ ...now, status: 'failed', detail: error.message })
      return
    }
    const message = this.options.failed(error)
    const hold = holdAfter(error, message)
    // None of these is the chart's fault, so none counts against it.
    if (hold) { db.saveChartJob({ ...now, status: 'waiting', attempts: job.attempts }); this.takeHold(id, hold) }
    else db.saveChartJob(now.attempts >= MAX_ATTEMPTS || refusedForGood(error) ? { ...now, status: 'failed', detail: message } : { ...now, status: 'waiting' })
  }
}
