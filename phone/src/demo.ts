// A small sample library inside the app, for looking around before there is a computer to pair with. It
// opens with a code of its own, which works at any time and on any phone: Google's reviewers need one,
// and Google Play's description tells everyone else. Only the Android app has it (mobile/src/main.ts).
//
// It answers what a computer would (PhoneRpc in src/renderer/src/phone-link.ts), so every screen works as
// it does with one. The instructor and his instructionals are made up; their texts and pictures are in
// mobile/demo/, and mobile/build-demo.mjs makes the videos. Nothing leaves the phone, except a question someone reports (report.ts).
import type { MediaRequest, PhoneCatalogue, PhoneEvent, PhoneInstructional, PhoneMark, PhonePlace, PhoneRpc, PhoneRpcMethod, PlayerPreferences } from '../../src/renderer/src/phone-link'
import { OLDEST_PHONE_PROTOCOL, PHONE_PROTOCOL } from '../../src/shared/phone-pairing'
import { resumePoint } from '../../src/shared/watch-next'
import { EARLY_MS, PASSED_MS } from '../../src/shared/watch-path'
import {
  DEFAULT_WATCH_QUIZ_MODE, quizResult, summariseQuiz, withAnswer,
  type QuizAnswerRow, type WatchQuizMode, type WatchQuizQuestion,
} from '../../src/shared/watch-quiz'
import { addWatchRange, watchedTotal, type WatchRange } from '../../src/shared/watch-ranges'
import type { LocalLibrary } from './connection'

/** What a phone keeps in place of a pairing while the sample library is open. */
export const DEMO = 'demo'

/** As it is typed. No computer shows a code with an O or a 0 in it (newPairingCode), so this is never someone's own. */
export const DEMO_CODE = 'DEMO-2026'
const plain = (code: string) => code.toUpperCase().replace(/[\s\-–—.]/g, '').replace(/0/g, 'O')
export const isDemoCode = (typed: string): boolean => plain(typed) === plain(DEMO_CODE)

/** mobile/demo/library.json. Each line of text is on for lineMs. A question's first choice is the right one, and `line` is where it is taught. */
interface DemoChapter { title: string; lines: string[]; question: { line: number; concept: string; prompt: string; choices: string[]; explanation: string } }
export interface DemoContent {
  lineMs: number
  areas: PhoneCatalogue['areas']
  labels: PhoneCatalogue['labels']
  instructionals: Array<{ id: string; title: string; labels: string[]; chapters: DemoChapter[] }>
}

/** What was done in it, kept on the phone until the sample library is left. */
interface DemoState {
  openedAt: number
  favourites: string[]
  watched: Record<string, WatchRange[]>
  watchedAt: Record<string, number>
  places: Record<string, PhonePlace>
  /** Where each chapter was left, by its start. */
  chapterPlaces: Record<string, Record<number, PhonePlace>>
  /** The latest set last. */
  marks: PhoneMark[]
  preferences: PlayerPreferences
  quiz: Record<string, { enabled: boolean; mode: WatchQuizMode }>
  answers: QuizAnswerRow[]
}

export interface DemoOptions {
  /** One of the files mobile/build-demo.mjs makes. */
  load(file: string): Promise<ArrayBuffer>
  /** Tells the screens what changed, as a computer does. */
  changed(event: PhoneEvent): void
  storage: Pick<Storage, 'getItem' | 'setItem'>
  now?(): number
}

const STATE_KEY = 'rolla-demo'
/** Forgets what was done in the sample library. */
export const forgetDemo = (): void => localStorage.removeItem(STATE_KEY)

const HOST = { hostName: 'the demo', platform: 'other' } as const

type Handlers = { [M in PhoneRpcMethod]: (params: PhoneRpc[M]['params']) => PhoneRpc[M]['result'] }

export function demoLibrary({ load, changed, storage, now = Date.now }: DemoOptions): LocalLibrary {
  let lineMs = 0
  let chapterStarts = new Map<string, number[]>()
  let opening: Promise<Handlers> | null = null
  const open = () => opening ??= load('library.json')
    .then(bytes => handlers(JSON.parse(new TextDecoder().decode(bytes)) as DemoContent))
    // Asked for again after a failure.
    .catch(error => { opening = null; throw error })

  function handlers(content: DemoContent): Handlers {
    lineMs = content.lineMs
    // Each has one video, which goes by the same id.
    const lessons = content.instructionals.map(item => {
      let startMs = 0
      const chapters = item.chapters.map(chapter => {
        const own = { ...chapter, startMs, endMs: startMs + chapter.lines.length * lineMs }
        startMs = own.endMs
        return own
      })
      return { ...item, chapters, durationMs: startMs }
    })
    chapterStarts = new Map(lessons.map(lesson => [lesson.id, lesson.chapters.map(chapter => chapter.startMs)]))
    const lesson = (id: string) => {
      const found = lessons.find(item => item.id === id)
      if (!found) throw new Error('That instructional is no longer in the library.')
      return found
    }

    let state: DemoState = { openedAt: now(), favourites: [], watched: {}, watchedAt: {}, places: {}, chapterPlaces: {}, marks: [], preferences: { rate: 1, subtitles: true, subtitleSize: 'medium' }, quiz: {}, answers: [] }
    try { state = { ...state, ...JSON.parse(storage.getItem(STATE_KEY) ?? '{}') as Partial<DemoState> } } catch { /* unreadable: start again */ }
    const save = (patch: Partial<DemoState>, event: Omit<PhoneEvent, 'event'>) => {
      state = { ...state, ...patch }
      storage.setItem(STATE_KEY, JSON.stringify(state))
      changed({ event: 'changed', ...event })
    }

    const questions = (id: string): WatchQuizQuestion[] => {
      const written = lesson(id).chapters.map(({ title, startMs, endMs, question }): WatchQuizQuestion => ({
        id: `${id}:${startMs}`, videoId: id, segmentStartMs: startMs, segmentEndMs: endMs, segmentTitle: title, chapter: true,
        concept: question.concept, prompt: question.prompt, choices: question.choices, correctIndex: 0, explanation: question.explanation,
        evidenceMs: startMs + question.line * lineMs, stillMs: null, askedCount: 0, lastAskedAt: null, lastResult: null,
      }))
      return state.answers.reduce((all, answer) => withAnswer(all, answer.questionId, answer.result, answer.answeredAt), written)
    }
    const quizSetting = (id: string) => ({ ...(state.quiz[lesson(id).id] ?? { enabled: true, mode: DEFAULT_WATCH_QUIZ_MODE }), pictures: false })
    const entry = ({ id, title, chapters, durationMs }: typeof lessons[number]): PhoneInstructional => {
      const place = state.places[id] ?? null
      const point = resumePoint([{ id, durationMs }], place)
      return {
        id, title, videoCount: 1, durationMs, hasCover: true, favourite: state.favourites.includes(id), watchedMs: watchedTotal(state.watched[id] ?? [], durationMs), place,
        resume: point && { ...point, durationMs, number: 1, chapter: chapters.findLast(chapter => chapter.startMs <= point.positionMs)?.title ?? null },
        lastWatchedAt: state.watchedAt[id] ?? null, addedAt: state.openedAt,
      }
    }

    return {
      hello: () => ({ protocol: PHONE_PROTOCOL, oldestPhone: OLDEST_PHONE_PROTOCOL, version: '', ...HOST }),
      unpair: () => ({ ok: true }),
      library: () => ({ instructionals: lessons.map(entry), ...HOST }),
      catalogue: () => ({
        labels: content.labels, areas: content.areas,
        applied: lessons.map(({ id, labels }) => ({ instructionalId: id, labels: labels.map((label): [number, number] => [content.labels.findIndex(item => item.id === label), 100]) })),
      }),
      favouriteChapters: () => state.marks.filter(mark => mark.favourite).reverse().map(({ videoId, startMs }) => ({
        instructionalId: videoId, videoId, startMs, title: lesson(videoId).chapters.find(chapter => chapter.startMs === startMs)?.title ?? lesson(videoId).title, volumeLabel: null,
      })),
      instructional: ({ id }) => {
        const { title, chapters, durationMs } = lesson(id)
        return {
          id, title, favourite: state.favourites.includes(id), marks: state.marks.filter(mark => mark.videoId === id), place: state.places[id] ?? null,
          places: Object.values(state.chapterPlaces[id] ?? {}).sort((a, b) => a.updatedAt - b.updatedAt),
          videos: [{ id, title, durationMs, volumeLabel: null, chapters: chapters.map(chapter => ({ title: chapter.title, startMs: chapter.startMs })), watched: state.watched[id] ?? [] }],
        }
      },
      record: ({ videoId, startMs, endMs }) => {
        const { id } = lesson(videoId)
        save({ watched: { ...state.watched, [id]: addWatchRange(state.watched[id] ?? [], startMs, endMs) }, watchedAt: { ...state.watchedAt, [id]: now() } }, { what: 'watch', instructionalId: id })
        return { ok: true }
      },
      place: ({ instructionalId, videoId, positionMs }) => {
        const { id, durationMs, chapters } = lesson(instructionalId)
        const place = { videoId, positionMs: Math.min(positionMs, durationMs), updatedAt: now() }
        const { startMs } = chapters.findLast(chapter => chapter.startMs <= place.positionMs + EARLY_MS)!
        const left = place.positionMs >= startMs + PASSED_MS ? { [startMs]: place } : {}
        save({ places: { ...state.places, [id]: place }, chapterPlaces: { ...state.chapterPlaces, [id]: { ...state.chapterPlaces[id], ...left } } }, { what: 'place', instructionalId: id })
        return { ok: true }
      },
      setFavourite: ({ instructionalId, favourite }) => {
        const { id } = lesson(instructionalId)
        const others = state.favourites.filter(other => other !== id)
        save({ favourites: favourite ? [...others, id] : others }, { what: 'favourites', instructionalId: id })
        return { ok: true }
      },
      setMark: ({ videoId, startMs, favourite, viewed }) => {
        const { id } = lesson(videoId)
        const same = (mark: PhoneMark) => mark.videoId === id && mark.startMs === startMs
        const before = state.marks.find(same)
        const mark = { videoId: id, startMs, favourite: favourite ?? before?.favourite ?? false, viewed: viewed === undefined ? before?.viewed ?? null : viewed }
        save({ marks: [...state.marks.filter(other => !same(other)), mark] }, { what: 'marks', instructionalId: id })
        return mark
      },
      subtitles: ({ videoId }) => lesson(videoId).chapters.flatMap(chapter => chapter.lines.map((text, index) => ({ startMs: chapter.startMs + index * lineMs, endMs: chapter.startMs + (index + 1) * lineMs, text }))),
      preferences: () => state.preferences,
      setPreferences: patch => { save({ preferences: { ...state.preferences, ...patch } }, { what: 'preferences' }); return state.preferences },
      playback: () => ({ qualities: ['720p'], original: false, sourceHeight: 720, encoders: {} }),
      quizSetting: ({ instructionalId }) => quizSetting(instructionalId),
      setQuizSetting: ({ instructionalId, enabled, mode }) => {
        const before = quizSetting(instructionalId)
        save({ quiz: { ...state.quiz, [instructionalId]: { enabled: enabled ?? before.enabled, mode: mode ?? before.mode } } }, { what: 'quiz', instructionalId })
        return quizSetting(instructionalId)
      },
      quiz: ({ videoId }) => ({ videoId, status: 'ready', detail: null, questions: questions(videoId) }),
      quizAnswer: ({ questionId, choice }) => {
        const question = lessons.flatMap(({ id }) => questions(id)).find(item => item.id === questionId)
        if (!question) throw new Error('That question is no longer there.')
        const result = quizResult(question, choice)
        save({ answers: [...state.answers, { questionId, result, answeredAt: now() }] }, { what: 'quiz', instructionalId: question.videoId })
        return { result }
      },
      quizResults: ({ instructionalId }) => summariseQuiz(questions(instructionalId), state.answers, [{ id: instructionalId, label: lesson(instructionalId).title }]),
    }
  }

  return {
    request: async (method, params) => (await open())[method](params),
    media: async request => { await open(); return load(demoFile(request, chapterStarts)) },
  }
}

/** The file that has a video or picture. */
function demoFile(request: MediaRequest, chapterStarts: ReadonlyMap<string, readonly number[]>): string {
  switch (request.kind) {
    case 'play': return `${request.videoId}.mp4`
    case 'cover': return `${request.instructionalId}-cover.jpg`
    // Each chapter is one picture.
    case 'still': return `${request.videoId}-${(chapterStarts.get(request.videoId) ?? []).filter(startMs => startMs <= request.atMs).length}.jpg`
    case 'preview':
      if (!('sheet' in request)) throw new Error('No such picture.')
      return `${request.videoId}-sheet-${request.sheet}.jpg`
  }
}
