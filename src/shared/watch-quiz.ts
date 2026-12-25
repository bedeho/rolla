// Quizzes while watching: a question about the part just watched, over the player, which pauses.
// Rolla's window and the phone page share everything here: when to ask (QuizScheduler), which
// question (the one of that part asked longest ago), and what the answers add up to (summariseQuiz).
// The questions are written once per video by a model (src/main/watch-quiz-service.ts) and kept on
// the computer with the answers, so a phone and Rolla's window see the same ones.
import { chapterEnds } from './watch-ranges'

/** When questions come: as each chapter ends (a video without chapters: as it ends), or at random moments. */
export type WatchQuizMode = 'chapter' | 'random'
export const WATCH_QUIZ_MODES: readonly WatchQuizMode[] = ['chapter', 'random']
export const WATCH_QUIZ_MODE_LABELS: Record<WatchQuizMode, string> = { chapter: 'After each chapter', random: 'At random moments' }
export const isWatchQuizMode = (value: unknown): value is WatchQuizMode => (WATCH_QUIZ_MODES as readonly unknown[]).includes(value)
/** One instructional's quiz setting. On unless turned off. `pictures`: also ask about stills of the video, the same for every instructional and off unless turned on. */
export interface WatchQuizSetting { enabled: boolean; mode: WatchQuizMode; pictures: boolean }
export const DEFAULT_WATCH_QUIZ_MODE: WatchQuizMode = 'chapter'

export type WatchQuizResult = 'correct' | 'wrong' | 'skipped'
/** Every question has exactly this many choices; the overlay adds Skip. */
export const QUIZ_CHOICES = 3

/** The part of a video a question is about: a chapter, or a stretch of a video that has no chapters. */
export interface QuizSegment { startMs: number; endMs: number; title: string; chapter: boolean }

export interface WatchQuizQuestion extends QuizAsked {
  id: string
  videoId: string
  segmentStartMs: number
  segmentEndMs: number
  segmentTitle: string
  /** A chapter of the video's outline; false for a stretch of a video without chapters. */
  chapter: boolean
  /** The part's most important idea, in a few words: what the question tests. */
  concept: string
  prompt: string
  choices: string[]
  correctIndex: number
  explanation: string
  /** Where in the video the answer is taught: asked only after this, and where "rewatch" goes. */
  evidenceMs: number
  /** For a question about a still of the video: where in the video it is. Null for one that is only text. */
  stillMs: number | null
}
/** How often a question was put, when last (ms since 1970) and how that went. */
export interface QuizAsked { askedCount: number; lastAskedAt: number | null; lastResult: WatchQuizResult | null }

/**
 * Where a video's questions stand. preparing: being written now. no-transcript: nothing to write
 * them from yet. paused: nothing can pay for writing them now (no credit left, or no AI access);
 * `detail` says why. The video plays all the same. empty: written, and the video had
 * nothing to ask about.
 */
export type WatchQuizStatus = 'ready' | 'preparing' | 'no-transcript' | 'paused' | 'failed' | 'empty'
export interface WatchQuizVideo {
  videoId: string
  status: WatchQuizStatus
  detail: string | null
  questions: WatchQuizQuestion[]
  /** Where the questions about stills stand, with those on. They are added to the others as they are written. */
  pictures?: { status: QuizPicturesStatus; detail: string | null }
}
/** no-video: there is no file on this computer to take stills from, as with one still in the cloud. */
export type QuizPicturesStatus = 'ready' | 'preparing' | 'no-video' | 'paused' | 'failed'

/** Why no questions are being written, for the viewer. The video plays either way. */
export const QUIZ_PAUSED = {
  freeCredit: 'Quiz paused: your free credit is used up, so no new questions can be written. Your videos play as usual. To keep the quiz going, click Free credit in Rolla’s top bar on your computer.',
  ownCredit: 'Quiz paused: your OpenAI account has no credit left, so no new questions can be written. Your videos play as usual. Add credit to your OpenAI account to keep the quiz going.',
  access: 'Quiz paused: writing questions needs AI access. Your videos play as usual.',
} as const

/** True when a video's quiz needs the viewer's attention: paused, or its questions couldn't be written. */
export function quizNeedsAttention(video: WatchQuizVideo | null): boolean {
  return video?.status === 'paused' || video?.status === 'failed'
}

/**
 * The same in a few words, for the player's menu: what stands after "Paused ·", or null when the
 * quiz isn't stuck. The full sentence (quizStatusText) is the tooltip.
 */
export function quizStuckLabel(video: WatchQuizVideo | null): string | null {
  if (video?.status === 'failed') return 'Couldn’t write questions'
  if (video?.status !== 'paused') return null
  if (video.detail === QUIZ_PAUSED.freeCredit) return 'Paused · free credit used up'
  if (video.detail === QUIZ_PAUSED.ownCredit) return 'Paused · OpenAI credit used up'
  if (!video.detail || video.detail === QUIZ_PAUSED.access) return 'Paused · needs AI access'
  return 'Paused · AI not reachable'
}

export function quizStatusText(video: WatchQuizVideo | null): string {
  if (!video) return 'Loading the questions…'
  switch (video.status) {
    case 'ready': return `${video.questions.length} question${video.questions.length === 1 ? '' : 's'} ready for this video`
    case 'preparing': return 'Writing questions for this video…'
    case 'no-transcript': return 'This video has no transcript yet, so there is nothing to ask about.'
    case 'paused': return video.detail ?? QUIZ_PAUSED.access
    case 'failed': return `The questions couldn’t be written${video.detail ? `: ${video.detail}` : '.'}`
    case 'empty': return 'Nothing in this video to ask about.'
  }
}

/** The same for the questions about stills; with nothing to say about this video, what turning them on does. */
export function quizPicturesText(video: WatchQuizVideo | null): string {
  const count = video?.questions.filter(question => question.stillMs !== null).length ?? 0
  const ready = `${count} picture question${count === 1 ? '' : 's'} ready for this video`
  switch (video?.pictures?.status) {
    case 'ready': return count ? ready : 'Nothing in this video to ask about from a picture.'
    case 'preparing': return count ? `${ready}, more on the way…` : 'Writing picture questions for this video…'
    case 'no-video': return 'Picture questions need this video’s file on this computer.'
    case 'paused': return video.pictures.detail ?? QUIZ_PAUSED.access
    case 'failed': return `The picture questions couldn’t be written${video.pictures.detail ? `: ${video.pictures.detail}` : '.'}`
    case undefined: return 'Sends a few stills from the video to OpenAI.'
  }
}

// ---------- The parts of a video ----------

/** A video without chapters is cut into stretches of about this length. */
const WINDOW_MS = 5 * 60_000

/**
 * The parts questions are written for: the video's chapters, or, without any, stretches of about
 * five minutes. `lengthMs` is the video's length, or failing that where its transcript ends.
 */
export function quizSegments(chapters: Array<{ title: string; startMs: number }>, lengthMs: number | null): QuizSegment[] {
  const sorted = [...chapters].sort((a, b) => a.startMs - b.startMs)
  if (sorted.length) {
    const ends = chapterEnds(sorted.map(chapter => chapter.startMs), lengthMs)
    return sorted.flatMap((chapter, index) => {
      const endMs = ends[index]
      return endMs !== null && endMs > chapter.startMs ? [{ startMs: chapter.startMs, endMs, title: chapter.title, chapter: true }] : []
    })
  }
  if (!lengthMs || lengthMs <= 0) return []
  const count = Math.max(1, Math.round(lengthMs / WINDOW_MS))
  const size = lengthMs / count
  return Array.from({ length: count }, (_, index) => {
    const startMs = Math.round(index * size)
    return { startMs, endMs: index === count - 1 ? lengthMs : Math.round((index + 1) * size), title: `${quizClock(startMs)} – ${quizClock(index === count - 1 ? lengthMs : (index + 1) * size)}`, chapter: false }
  })
}

export function quizClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

// ---------- Choosing and asking ----------

/**
 * The question of these asked longest ago, never-asked ones first, so a part's question changes from
 * time to time. Among equals, one about a still when `picture`, else one that is only text, if there is one.
 */
export function pickQuestion<Q extends QuizAsked & { stillMs?: number | null }>(candidates: Q[], random: () => number = Math.random, picture = true): Q | null {
  if (!candidates.length) return null
  const age = (question: Q) => question.lastAskedAt ?? -Infinity
  const oldest = Math.min(...candidates.map(age))
  const equal = candidates.filter(question => age(question) === oldest)
  const kind = equal.filter(question => (typeof question.stillMs === 'number') === picture)
  const pool = kind.length ? kind : equal
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]
}

/** The choices in the order to show them this time; `index` is the choice's place in the question. */
export function shuffledChoices(question: Pick<WatchQuizQuestion, 'choices'>, random: () => number = Math.random): Array<{ text: string; index: number }> {
  const list = question.choices.map((text, index) => ({ text, index }))
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

/** What picking `choice` (null: skipped) comes to. */
export function quizResult(question: Pick<WatchQuizQuestion, 'correctIndex'>, choice: number | null): WatchQuizResult {
  return choice === null ? 'skipped' : choice === question.correctIndex ? 'correct' : 'wrong'
}

/** The questions with one of them marked as just asked, so the next pick moves on. */
export function withAnswer(questions: WatchQuizQuestion[], questionId: string, result: WatchQuizResult, now: number): WatchQuizQuestion[] {
  return questions.map(question => (question.id === questionId ? { ...question, askedCount: question.askedCount + 1, lastAskedAt: now, lastResult: result } : question))
}

/** Where "rewatch this part" starts: a little before the answer is taught, inside the part. */
export function rewatchMs(question: Pick<WatchQuizQuestion, 'evidenceMs' | 'segmentStartMs'>): number {
  return Math.max(question.segmentStartMs, question.evidenceMs - 5000)
}

/** Playback moving on by more than this, or back at all, is a jump, not watching. */
const JUMP_MS = 3000
/** The last part's question comes this long before the video ends, before the next video starts by itself. */
export const END_LEAD_MS = 1500
/** A chapter's question is asked only when at least this share of it, up to its end, was watched in one go. */
const WATCHED_SHARE = 0.5
/** Random moments are this far apart, in time watched. */
export const RANDOM_GAP_MS: readonly [number, number] = [3 * 60_000, 8 * 60_000]
/** A random question is about something taught within this long before it. */
const RANDOM_REACH_MS = 12 * 60_000
/** The answer is taken to be taught within this long after evidenceMs. */
const EVIDENCE_SPAN_MS = 25_000
/** A part just asked about isn't asked about again this soon (by the clock), as when it is rewatched. */
const SAME_SEGMENT_REST_MS = 10 * 60_000

export interface QuizMoment { mode: WatchQuizMode; questions: WatchQuizQuestion[]; durationMs: number | null; now: number }

/**
 * Decides, as a video plays, when to put a question and which. Feed it every position playback
 * reaches (progress); call reset when another video starts. It asks only about what was watched
 * without jumping: a chapter skipped into near its end, or passed by a seek, gets no question.
 */
export class QuizScheduler {
  private last: number | null = null
  /** Where the stretch watched without a jump began. */
  private sittingStart = 0
  private watchedSinceQuestion = 0
  private nextRandomAfter: number
  private asked = new Map<string, number>()
  /** Questions about stills and written ones take turns, where a part has both. */
  private pictureNext = true

  constructor(private readonly random: () => number = Math.random) {
    this.nextRandomAfter = this.gap()
  }

  private gap(): number {
    return RANDOM_GAP_MS[0] + this.random() * (RANDOM_GAP_MS[1] - RANDOM_GAP_MS[0])
  }

  /** Another video, or the player started again: the next position starts a new stretch. */
  reset(): void {
    this.last = null
  }

  /** The person went back to what they missed: ask about it again, however recently it was asked. */
  askAgain(): void {
    this.asked.clear()
  }

  /** Playback reached `at` (ms into the video). Returns the question to ask now, if any. */
  progress(at: number, moment: QuizMoment): WatchQuizQuestion | null {
    const last = this.last
    this.last = at
    if (last === null || at < last || at - last > JUMP_MS) { this.sittingStart = at; return null }
    this.watchedSinceQuestion += at - last
    if (!moment.questions.length) return null
    const rested = moment.questions.filter(question => moment.now - (this.asked.get(segmentKey(question)) ?? -Infinity) >= SAME_SEGMENT_REST_MS)
    const question = moment.mode === 'chapter' ? this.atEnd(last, at, rested, moment) : this.atRandom(at, rested)
    if (!question) return null
    this.watchedSinceQuestion = 0
    this.nextRandomAfter = this.gap()
    this.asked.set(segmentKey(question), moment.now)
    this.pictureNext = question.stillMs === null
    return question
  }

  /** A chapter ended between `last` and `at`, or a video without chapters did. */
  private atEnd(last: number, at: number, questions: WatchQuizQuestion[], moment: QuizMoment): WatchQuizQuestion | null {
    const videoEnd = moment.durationMs ?? Math.max(...moment.questions.map(question => question.segmentEndMs))
    const lead = videoEnd - END_LEAD_MS
    const crossed = (endMs: number) => { const boundary = Math.min(endMs, lead); return last < boundary && boundary <= at }
    const chapters = questions.filter(question => question.chapter && crossed(question.segmentEndMs)
      && this.sittingStart <= question.segmentStartMs + (question.segmentEndMs - question.segmentStartMs) * (1 - WATCHED_SHARE))
    if (chapters.length) return pickQuestion(chapters, this.random, this.pictureNext)
    // Without chapters there is one question, as the video ends, about something watched on the way.
    if (!crossed(videoEnd)) return null
    return pickQuestion(questions.filter(question => !question.chapter && question.evidenceMs >= this.sittingStart - JUMP_MS), this.random, this.pictureNext)
  }

  private atRandom(at: number, questions: WatchQuizQuestion[]): WatchQuizQuestion | null {
    if (this.watchedSinceQuestion < this.nextRandomAfter) return null
    // Only what was just taught, and watched: nothing still to come, nothing skipped over.
    return pickQuestion(questions.filter(question =>
      question.evidenceMs >= this.sittingStart - JUMP_MS && question.evidenceMs + EVIDENCE_SPAN_MS <= at && at - question.evidenceMs <= RANDOM_REACH_MS), this.random, this.pictureNext)
  }
}

const segmentKey = (question: Pick<WatchQuizQuestion, 'videoId' | 'segmentStartMs'>) => `${question.videoId}:${question.segmentStartMs}`

// ---------- Results ----------

/** How one part of the instructional went: every answer given on its questions. */
export interface QuizSegmentResult {
  videoId: string
  videoLabel: string
  startMs: number
  title: string
  chapter: boolean
  asked: number
  correct: number
  wrong: number
  skipped: number
  /** The latest answer, and the idea and place in the video of the question it was given on. */
  last: WatchQuizResult
  lastAt: number
  concept: string
  rewatchMs: number
}
export interface WatchQuizResults {
  asked: number
  correct: number
  wrong: number
  skipped: number
  /** Every part asked about, in the instructional's order. */
  segments: QuizSegmentResult[]
  /** The parts worth watching again: those last answered wrong, latest first, then those last skipped. */
  review: QuizSegmentResult[]
  /** One line on how it went and what to do next. */
  advice: string
}
export interface QuizAnswerRow { questionId: string; result: WatchQuizResult; answeredAt: number }

/** A part's results with one more answer. */
function segmentAfter(before: QuizSegmentResult | undefined, question: WatchQuizQuestion, result: WatchQuizResult, at: number, videoLabel: string): QuizSegmentResult {
  const entry = before ?? { videoId: question.videoId, videoLabel, startMs: question.segmentStartMs, title: question.segmentTitle, chapter: question.chapter, asked: 0, correct: 0, wrong: 0, skipped: 0 }
  return { ...entry, asked: entry.asked + 1, [result]: entry[result] + 1, last: result, lastAt: at, concept: question.concept, rewatchMs: rewatchMs(question) }
}
/** The results with an answer just given, before they are asked for again. */
export function withSegmentAnswer(segments: readonly QuizSegmentResult[], question: WatchQuizQuestion, result: WatchQuizResult, now: number): QuizSegmentResult[] {
  const mine = (segment: QuizSegmentResult) => segment.videoId === question.videoId && segment.startMs === question.segmentStartMs
  const before = segments.find(mine)
  const after = segmentAfter(before, question, result, now, before?.videoLabel ?? '')
  return before ? segments.map(segment => (mine(segment) ? after : segment)) : [...segments, after]
}

/** What the answers on an instructional's questions add up to. `videos` gives the order and each video's name. */
export function summariseQuiz(questions: WatchQuizQuestion[], answers: QuizAnswerRow[], videos: Array<{ id: string; label: string }>): WatchQuizResults {
  const byId = new Map(questions.map(question => [question.id, question]))
  const order = new Map(videos.map((video, index) => [video.id, index]))
  const labels = new Map(videos.map(video => [video.id, video.label]))
  const segments = new Map<string, QuizSegmentResult>()
  for (const answer of [...answers].sort((a, b) => a.answeredAt - b.answeredAt)) {
    const question = byId.get(answer.questionId)
    if (!question) continue
    const key = segmentKey(question)
    segments.set(key, segmentAfter(segments.get(key), question, answer.result, answer.answeredAt, labels.get(question.videoId) ?? ''))
  }
  const list = [...segments.values()].sort((a, b) => (order.get(a.videoId) ?? 0) - (order.get(b.videoId) ?? 0) || a.startMs - b.startMs)
  const total = (field: 'asked' | 'correct' | 'wrong' | 'skipped') => list.reduce((sum, entry) => sum + entry[field], 0)
  const latestFirst = (a: QuizSegmentResult, b: QuizSegmentResult) => b.lastAt - a.lastAt
  const review = [...list.filter(entry => entry.last === 'wrong').sort(latestFirst), ...list.filter(entry => entry.last === 'skipped').sort(latestFirst)]
  const results = { asked: total('asked'), correct: total('correct'), wrong: total('wrong'), skipped: total('skipped'), segments: list, review }
  return { ...results, advice: quizAdvice(results) }
}

function quizAdvice(results: Omit<WatchQuizResults, 'advice'>): string {
  if (!results.asked) return 'No questions answered yet. They come up as you watch.'
  const missed = results.review.filter(entry => entry.last === 'wrong')
  const parts = (count: number) => `${count} part${count === 1 ? '' : 's'}`
  if (missed.length) return `${parts(missed.length)} to watch again, starting with “${missed[0].title}”: ${missed[0].concept}.`
  if (results.review.length) return `Nothing answered wrong. You skipped the question on ${parts(results.review.length)}; a second look there would settle it.`
  return `Every part you were asked about, you got right the last time. Nothing to review.`
}

/** How the questions asked while watching one instructional have gone so far. */
export interface WatchQuizOverview {
  instructionalId: string
  title: string
  asked: number
  correct: number
  wrong: number
  skipped: number
  /** How many parts are worth watching again. */
  review: number
  /** When the latest answer was given (ms since 1970). */
  lastAt: number
}
