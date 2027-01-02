// Makes chapters for long videos that came without any, when someone presses Generate chapters
// (src/shared/chapter-maker.ts has the rules and the wording, chapter-draft.ts the request), or by
// itself for instructionals added with the box ticked (auto-chapters.ts says when).
//
// What nobody pressed a button for asks for nothing either: it shows while it runs, but when it is
// held up or fails, the instructional just has its Generate chapters button, as if it had not begun.
//
// Built to be interrupted. Every video asked for is a row in chapter_jobs from the moment the button
// is pressed until its run is over, and its chapters are saved as soon as they are read. Rolla can
// quit, crash or lose the connection anywhere: the next start goes on with the videos that are left,
// and at most the requests that were running are paid for again. Nothing about a pause is saved:
// whether AI can be paid for is asked afresh, so a run paused by an empty balance goes on by itself
// once there is credit, also after a restart.
import { generateText } from 'ai'
import type { AutoPayer } from '../shared/auto-chapters'
import type { AutoSpending } from './auto-chapters'
import type { AppDatabase, ChapterJobRow } from './database'
import type { OpenAIAccess } from './openai-access'
import { answered, holdAfter, holdWithout, refusedForGood, type AiHold } from './ai-hold'
import { providerOptions } from './provider-options'
import { CHAPTER_EFFORT, CHAPTER_MODEL } from '../shared/models'
import type { ApiAvailability } from '../shared/api-key'
import { displayTitle } from '../shared/instructional-title'
import { nameVideos } from '../shared/video-names'
import { draftChapters, requestsFor, UnreadableReply, type DraftChapter } from '../shared/chapter-draft'
import { chapterCostMicros, MADE_CHAPTERS, MIN_CHAPTERED_MS, PAUSE_TEXT, type ChapterMaking, type ChapterOffer, type ChapterPause } from '../shared/chapter-maker'

/** Videos read at the same time: free credit allows three requests at once, and a question may need one. */
const AT_ONCE = 2
/** A video whose chapters could not be made this many times is left for the person to retry. */
const MAX_ATTEMPTS = 3
/** Waits before trying again after a lost connection or a busy server. The last one repeats. */
const RETRY_MS = [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000]
/** A run paused for want of access goes on by itself this many times without finishing a video, then waits to be asked. */
const MAX_AUTO_RESUMES = 3
/** The most a request may write: enough for the thinking and the longest list, and a cap on what a lost reply costs. */
const MAX_OUTPUT_TOKENS = 10_000

/** Why a run is standing still. Not kept between runs of Rolla. */
interface Hold { state: 'waiting' | 'paused'; pause: ChapterPause | null; message: string; retryAt: number | null }

export interface ChapterMakerOptions {
  db: AppDatabase
  /** Puts one request to the model and returns its reply. */
  ask(system: string, prompt: string): Promise<string>
  /** Whether AI can be paid for now and by what, asked afresh when the last answer said no. */
  availability(): Promise<ApiAvailability>
  /** What videos nobody pressed the button for may cost. Without it, none are made. */
  automatic?: AutoSpending
  /** Reports a request that failed for good, and returns what to tell the person. */
  failed(error: unknown): string
  /** Told the state of an instructional whenever it changes. */
  emit(making: ChapterMaking): void
  /** Saves a video's chapters through whatever else depends on them. */
  saving?(videoId: string, save: () => void): void
  /** A video's chapters were saved. */
  saved?(instructionalId: string): void
  log?(message: string): void
}

/** The usual way to ask: the small model, through whatever pays for AI. */
export const askForChapters = (openai: OpenAIAccess) => (system: string, prompt: string): Promise<string> =>
  openai.runWith(CHAPTER_MODEL, async model => (await generateText({ model, system, prompt, maxOutputTokens: MAX_OUTPUT_TOKENS, providerOptions: providerOptions(CHAPTER_EFFORT), maxRetries: 0 })).text)

interface Unchaptered { id: string; cost: number }
function offerOf(videos: Unchaptered[]): ChapterOffer {
  const costs = videos.map(video => video.cost).filter(cost => cost > 0)
  return { videos: costs.length, costs, untranscribed: videos.length - costs.length }
}

export class ChapterMaker {
  /** Videos being read now. */
  private active = new Map<string, Promise<void>>()
  private holds = new Map<string, Hold>()
  private stopping = new Set<string>()
  private waits = new Map<string, number>()
  private autoResumes = new Map<string, number>()
  private timers = new Map<string, NodeJS.Timeout>()
  private closed = false

  constructor(private readonly options: ChapterMakerOptions) {}

  /** Goes on with what was left when Rolla last closed or crashed. */
  recover(): void {
    const { db } = this.options
    for (const job of db.chapterJobs()) {
      if (job.status !== 'working' || this.active.has(job.videoId)) continue
      // The attempt was counted before its request went out, so one that crashes Rolla ends here.
      if (job.attempts >= MAX_ATTEMPTS) db.updateChapterJob(job.videoId, { status: 'failed', detail: 'Rolla closed three times while reading this video.' })
      else db.updateChapterJob(job.videoId, { status: 'waiting' })
    }
    for (const id of this.instructionals()) this.settle(id)
    this.next()
  }

  /** Quitting: what is running starts over next time, and does not count as a failed attempt. */
  shutdown(): void {
    if (this.closed) return
    this.closed = true
    for (const timer of this.timers.values()) clearTimeout(timer)
    for (const job of this.options.db.chapterJobs()) if (job.status === 'working') this.options.db.updateChapterJob(job.videoId, { status: 'waiting', attempts: Math.max(0, job.attempts - 1) })
  }

  /** Everything under way or stuck, for the Processing drawer. */
  list(): ChapterMaking[] { return this.instructionals().map(id => this.making(id)).filter(making => making.state !== 'idle') }

  making(instructionalId: string): ChapterMaking {
    const jobs = this.shown(instructionalId)
    const hold = this.holds.get(instructionalId)
    const left = jobs.some(job => job.status === 'waiting' || job.status === 'working')
    const jobsLeft = new Set(jobs.filter(job => job.status !== 'done').map(job => job.videoId))
    const unchaptered = this.unchaptered(instructionalId)
    const held = hold && left && !jobs.some(job => job.status === 'working') ? hold : null
    return {
      instructionalId,
      state: !jobs.length ? 'idle' : !left ? 'failed' : held ? held.state : 'working',
      pause: held?.pause ?? null, message: held?.message ?? null, retryAt: held?.retryAt ?? null,
      stopping: this.stopping.has(instructionalId),
      automatic: jobs.length > 0 && jobs.every(job => job.auto),
      videos: jobs.map(({ videoId, status, detail }) => ({ videoId, status, detail })),
      leftMicros: unchaptered.filter(video => jobsLeft.has(video.id)).reduce((sum, video) => sum + video.cost, 0),
      offer: offerOf(unchaptered.filter(video => !jobs.some(job => job.videoId === video.id))),
    }
  }

  /** The videos of a run that are shown. Of one nobody asked for, none before it has begun or while it is held up, and never what failed. */
  private shown(instructionalId: string): ChapterJobRow[] {
    const jobs = this.options.db.chapterJobs(instructionalId)
    const has = (status: ChapterJobRow['status']) => jobs.some(job => job.status === status)
    const goesOn = has('working') || (has('done') && has('waiting') && !this.holds.has(instructionalId))
    if (jobs.every(job => job.auto) && !goesOn) return []
    return jobs.filter(job => !(job.auto && job.status === 'failed'))
  }

  /** The long videos without chapters, in the order they are taught. Those without a transcript have no cost yet. */
  private unchaptered(instructionalId: string): Unchaptered[] {
    return this.options.db.unchapteredVideos(instructionalId, MIN_CHAPTERED_MS).map(({ id, characters }) => ({ id, cost: characters ? chapterCostMicros(characters, requestsFor(characters)) : 0 }))
  }

  /** Starts on every long video without chapters. Asked for again while it runs, it changes nothing. */
  start(instructionalId: string): ChapterMaking {
    const { db } = this.options
    if (!this.shown(instructionalId).length) {
      const ids = this.unchaptered(instructionalId).filter(video => video.cost > 0).map(video => video.id)
      if (!ids.length) throw new Error('There are no long videos without chapters here.')
      // Ones that were to be made by themselves, and are held up or failed, are asked for now.
      db.removeChapterJobs(db.chapterJobs(instructionalId).map(job => job.videoId))
      db.addChapterJobs(instructionalId, ids)
      this.clear(instructionalId)
    }
    this.next()
    return this.changed(instructionalId)
  }

  /** Takes up the videos that can be read by now without being asked. One that failed this way before is left alone. */
  startAutomatically(instructionalId: string, payer: AutoPayer): void {
    const { db } = this.options
    const known = new Set(db.chapterJobs(instructionalId).map(job => job.videoId))
    const ids = this.unchaptered(instructionalId).filter(video => video.cost > 0 && !known.has(video.id)).map(video => video.id)
    if (!ids.length || this.stopping.has(instructionalId)) return
    db.addChapterJobs(instructionalId, ids, payer)
    this.next()
    this.changed(instructionalId)
  }

  /** Goes on with a run that stands still, or tries the videos that failed again. Pressed by a person, who thereby agrees to whatever pays now. */
  resume(instructionalId: string): ChapterMaking {
    const { db } = this.options
    this.clear(instructionalId)
    for (const job of db.chapterJobs(instructionalId)) {
      if (job.status === 'failed') db.updateChapterJob(job.videoId, { status: 'waiting', attempts: 0, detail: null, paidBy: null })
      else db.updateChapterJob(job.videoId, { paidBy: null })
    }
    this.next()
    return this.changed(instructionalId)
  }

  /** Ends a run. Finished chapters stay; a video being read is finished, since it is already paid for. */
  stop(instructionalId: string): ChapterMaking {
    const { db } = this.options
    const jobs = db.chapterJobs(instructionalId)
    const working = jobs.some(job => this.active.has(job.videoId))
    db.removeChapterJobs(jobs.filter(job => !working || (!this.active.has(job.videoId) && job.status !== 'done')).map(job => job.videoId))
    this.clear(instructionalId)
    this.options.automatic?.ended(instructionalId)
    if (working) this.stopping.add(instructionalId)
    return this.changed(instructionalId)
  }

  /** AI access changed (a key saved, credit arrived). Runs paused for want of it go on when something can pay. */
  accessChanged(usable: boolean): void {
    if (!usable) return
    let any = false
    for (const [id, hold] of this.holds) {
      if (hold.pause !== 'credit' && hold.pause !== 'own-credit' && hold.pause !== 'access') continue
      const times = this.autoResumes.get(id) ?? 0
      if (times >= MAX_AUTO_RESUMES) continue
      this.autoResumes.set(id, times + 1)
      this.release(id)
      any = true
    }
    if (any) this.next()
  }

  /** The computer woke up or came online: what waits for a connection is tried now. */
  connectionMayBeBack(): void {
    for (const [id, hold] of this.holds) if (hold.state === 'waiting') this.release(id)
    this.next()
  }

  /** Resolves when nothing is being read: for tests. */
  async idle(): Promise<void> { while (this.active.size) await Promise.all(this.active.values()) }

  private instructionals(): string[] { return [...new Set(this.options.db.chapterJobs().map(job => job.instructionalId))] }

  private changed(instructionalId: string): ChapterMaking {
    const making = this.making(instructionalId)
    if (!this.closed) this.options.emit(making)
    return making
  }

  private release(instructionalId: string): void {
    this.holds.delete(instructionalId)
    clearTimeout(this.timers.get(instructionalId))
    this.timers.delete(instructionalId)
  }

  private clear(instructionalId: string): void {
    this.release(instructionalId)
    this.waits.delete(instructionalId)
    this.autoResumes.delete(instructionalId)
    this.stopping.delete(instructionalId)
  }

  private pause(instructionalId: string, pause: ChapterPause, message: string = PAUSE_TEXT[pause]): void {
    this.release(instructionalId)
    this.holds.set(instructionalId, { state: 'paused', pause, message, retryAt: null })
  }

  private wait(instructionalId: string, message: string): void {
    // Two videos that lost the same connection wait once.
    if (this.holds.has(instructionalId)) return
    const times = this.waits.get(instructionalId) ?? 0
    const delay = RETRY_MS[Math.min(times, RETRY_MS.length - 1)]
    this.waits.set(instructionalId, times + 1)
    this.holds.set(instructionalId, { state: 'waiting', pause: null, message, retryAt: Date.now() + delay })
    const timer = setTimeout(() => { this.release(instructionalId); this.next(); this.changed(instructionalId) }, delay)
    timer.unref?.()
    this.timers.set(instructionalId, timer)
  }

  /** Takes up waiting videos while there is room. */
  private next(): void {
    if (this.closed) return
    const jobs = this.options.db.chapterJobs()
    // What was asked for comes first. The rest is read one at a time, to leave room for questions.
    const unasked = new Set(jobs.filter(job => job.auto).map(job => job.videoId))
    for (const job of [...jobs.filter(job => !job.auto), ...jobs.filter(job => job.auto)]) {
      if (this.active.size >= AT_ONCE) return
      if (job.auto && [...this.active.keys()].some(id => unasked.has(id))) return
      if (job.status !== 'waiting' || this.active.has(job.videoId) || this.holds.has(job.instructionalId) || this.stopping.has(job.instructionalId)) continue
      const work = this.work(job).catch(error => {
        console.error('[chapters] Making chapters failed:', error)
        if (!this.closed) this.options.db.updateChapterJob(job.videoId, { status: 'failed', detail: error instanceof Error ? error.message : String(error) })
      }).finally(() => {
        this.active.delete(job.videoId)
        if (this.closed) return
        this.settle(job.instructionalId)
        this.next()
      })
      this.active.set(job.videoId, work)
    }
  }

  /** After each video: a run with nothing left to do is over, and its rows go. One with failures stays until someone answers it. */
  private settle(instructionalId: string): void {
    const { db } = this.options
    const jobs = db.chapterJobs(instructionalId)
    const running = jobs.some(job => this.active.has(job.videoId))
    // One that failed without having been asked for keeps its row, so that it isn't tried by itself again.
    const ended = jobs.filter(job => !(job.auto && job.status === 'failed'))
    const over = this.stopping.has(instructionalId) ? !running : ended.every(job => job.status === 'done')
    if (over) { db.removeChapterJobs(ended.map(job => job.videoId)); this.clear(instructionalId) }
    this.changed(instructionalId)
  }

  private async work(job: ChapterJobRow): Promise<void> {
    const { db, log = () => undefined } = this.options
    const { videoId, instructionalId } = job
    const video = db.getVideo(videoId)
    if (!video) { db.removeChapterJobs([videoId]); return }
    // Saved just before a crash, or brought by an import since.
    if (db.videoChapters(videoId).length) { db.updateChapterJob(videoId, { status: 'done', detail: null }); return }

    const availability = await this.options.availability()
    // Stopped, or deleted, while that was found out: nothing has been paid for yet.
    if (this.closed || this.stopping.has(instructionalId) || !db.chapterJobs(instructionalId).some(item => item.videoId === videoId)) return
    if (!availability.usable) { this.hold(instructionalId, holdWithout(availability)); return }
    const cost = job.auto ? this.unchaptered(instructionalId).find(item => item.id === videoId)?.cost ?? 0 : 0
    const allowed = job.auto ? this.options.automatic?.allows(cost, availability.source, job.auto) ?? 'no' : 'yes'
    if (allowed === 'later') { this.wait(instructionalId, 'The credit left isn’t known yet.'); return }
    if (allowed === 'no') { this.endAutomatic(instructionalId); return }
    // Who pays was settled for the run, not for each video: one not begun yet counts too.
    const startedOnCredit = !job.auto && db.chapterJobs(instructionalId).some(item => !item.auto && item.paidBy === 'credit')
    if (startedOnCredit && availability.source === 'own-key') { this.pause(instructionalId, 'own-key'); return }

    // Counted and saved before the request goes out: if this video is what brings Rolla down, it is not tried forever.
    const attempts = job.attempts + 1
    db.updateChapterJob(videoId, { status: 'working', attempts, paidBy: availability.source, detail: null })
    this.changed(instructionalId)
    // Counted before it goes out as well, so that a crash can't make it free.
    const onCredit = job.auto !== null && availability.source === 'credit'
    if (onCredit) this.options.automatic?.spend(cost)
    try {
      const chapters = await this.read(video)
      if (this.closed) return
      // The video may have been deleted, or given its publisher's chapters, while it was read.
      if (!db.getVideo(videoId)) { db.removeChapterJobs([videoId]); return }
      if (!db.videoChapters(videoId).length) {
        const save = () => db.replaceVideoChapters(videoId, MADE_CHAPTERS, chapters)
        if (this.options.saving) this.options.saving(videoId, save); else save()
      }
      db.updateChapterJob(videoId, { status: 'done', detail: null })
      this.waits.delete(instructionalId); this.autoResumes.delete(instructionalId)
      log(`Chapters: ${chapters.length} made for ${video.title}`)
      this.options.saved?.(instructionalId)
    } catch (error) {
      if (this.closed) return
      if (this.failed(job, attempts, error) && onCredit) this.options.automatic?.spend(-cost)
      log(`Chapters: ${video.title} was not finished: ${error instanceof Error ? error.message : error}`)
    }
  }

  private async read(video: { id: string; instructionalId: string; title: string; durationMs: number | null }): Promise<DraftChapter[]> {
    const { db, ask } = this.options
    const lines = db.subtitles(video.id)
    if (!lines.length) throw new UnreadableReply('This video has no transcript.')
    const siblings = db.listVideosInChapterOrder().filter(item => item.instructionalId === video.instructionalId)
    const name = nameVideos(siblings).names.get(video.id) ?? video.title
    const title = displayTitle(db.listInstructionals().find(item => item.id === video.instructionalId)?.title ?? '').title
    return draftChapters(ask, { instructional: title, name, lines, durationMs: video.durationMs ?? lines[lines.length - 1].endMs })
  }

  /** The credit set aside is used, or something else would pay now than was agreed to: the button is there for the rest. */
  private endAutomatic(instructionalId: string): void {
    const { db } = this.options
    db.removeChapterJobs(db.chapterJobs(instructionalId).filter(job => job.auto && job.status === 'waiting').map(job => job.videoId))
    this.options.automatic?.ended(instructionalId)
  }

  /** What a failed request means for its video, or for the whole run. True when the server turned it away, so that it cost nothing. */
  private failed({ videoId, instructionalId, attempts: before }: ChapterJobRow, attempts: number, error: unknown): boolean {
    const { db } = this.options
    if (!db.getVideo(videoId)) { db.removeChapterJobs([videoId]); return false }
    if (error instanceof UnreadableReply) {
      db.updateChapterJob(videoId, attempts >= MAX_ATTEMPTS ? { status: 'failed', detail: error.message } : { status: 'waiting' })
      return false
    }
    const message = this.options.failed(error)
    const hold = holdAfter(error, message)
    // None of these is the video's fault, so none counts against it.
    if (hold) { db.updateChapterJob(videoId, { status: 'waiting', attempts: before }); this.hold(instructionalId, hold) }
    else db.updateChapterJob(videoId, attempts >= MAX_ATTEMPTS || refusedForGood(error) ? { status: 'failed', detail: message } : { status: 'waiting' })
    return hold !== null && answered(error)
  }

  private hold(instructionalId: string, { pause, message }: AiHold): void {
    if (pause) this.pause(instructionalId, pause, message)
    else this.wait(instructionalId, message)
  }
}
