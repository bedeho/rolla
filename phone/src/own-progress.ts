// The progress of a phone that keeps its own. The computer sends what is in its library and the videos, and
// nothing of what was watched there; what is watched here stays on this phone, and only the phone knows it. So
// the requests about that (PhoneRpc in src/renderer/src/phone-link.ts) are answered here, and the rest go
// to the computer. The screens don't notice. It is kept while the phone shares the computer's instead.
import type { PhoneEvent, PhoneInstructionalDetail, PhoneRpc, PhoneRpcMethod } from '../../src/renderer/src/phone-link'
import { DEFAULT_WATCH_QUIZ_MODE, summariseQuiz } from '../../src/shared/watch-quiz'
import { watchState, type Outline, type StateStorage } from './watch-state'

/** Answers a request. */
export type Ask = <M extends PhoneRpcMethod>(method: M, params: PhoneRpc[M]['params']) => Promise<PhoneRpc[M]['result']>

interface Kept { outlines: Record<string, Outline> }
const key = (library: string) => `rolla-progress:${library}`
/** Forgets what was done in a library. */
export const forgetProgress = (library: string): void => localStorage.removeItem(key(library))

const outlineOf = ({ id, title, videos }: PhoneInstructionalDetail): Outline => ({
  id, title, videos: videos.map(video => ({ id: video.id, title: video.title, durationMs: video.durationMs, volumeLabel: video.volumeLabel, chapters: video.chapters.map(({ title: name, startMs }) => ({ title: name, startMs })) })),
})

/** ask: the computer. library: which one, for keeping what is done in it apart. */
export function ownProgress(ask: Ask, { library, storage, changed, now = Date.now }: { library: string; storage: StateStorage; changed(event: PhoneEvent): void; now?(): number }): Ask {
  /** What was opened since the app started. One that something was done with is also kept, since the list must say how far that got. */
  const opened = new Map<string, Outline>()
  const outlines = (): Record<string, Outline> => own.state.outlines
  const known = (id: string): Outline | undefined => opened.get(id) ?? outlines()[id]
  const own = watchState<Kept>({
    storage, key: key(library), changed, now,
    extra: { outlines: {} },
    // A star can be given before it was ever opened.
    outline: id => known(id) ?? { id, title: '', videos: [] },
    instructionalOf: videoId => {
      const found = [...opened.values(), ...Object.values(outlines())].find(outline => outline.videos.some(video => video.id === videoId))
      if (!found) throw new Error('That video is no longer in the library.')
      return found.id
    },
  })
  /** Keeps the outline of an instructional that something is done with. */
  const keepOutline = (id: string) => {
    const outline = opened.get(id)
    if (outline && JSON.stringify(outlines()[id]) !== JSON.stringify(outline)) outlines()[id] = outline
  }
  const instructionalWith = (videoId: string) => [...opened.values()].find(outline => outline.videos.some(video => video.id === videoId))?.id

  const answers: { [M in PhoneRpcMethod]?: (params: PhoneRpc[M]['params']) => Promise<PhoneRpc[M]['result']> | PhoneRpc[M]['result'] } = {
    ...own.handlers,
    library: async () => {
      const result = await ask('library', {})
      return { ...result, instructionals: result.instructionals.map(item => ({ ...item, ...own.entry(item.id, known(item.id)?.videos ?? []) })) }
    },
    instructional: async ({ id }) => {
      const detail = await ask('instructional', { id })
      opened.set(id, outlineOf(detail))
      if (outlines()[id]) keepOutline(id)
      return { ...detail, ...own.detail(id, detail.videos.map(video => video.id)), videos: detail.videos.map(video => ({ ...video, watched: own.state.watched[video.id] ?? [] })) }
    },
    record: params => { keepOutline(instructionalWith(params.videoId) ?? ''); return own.handlers.record(params) },
    place: params => { keepOutline(params.instructionalId); return own.handlers.place(params) },
    setMark: params => { keepOutline(instructionalWith(params.videoId) ?? ''); return own.handlers.setMark(params) },
    // Questions come with sharing: the computer's AI writes them, and keeps how they went.
    quizSetting: () => ({ enabled: false, mode: DEFAULT_WATCH_QUIZ_MODE, pictures: false }),
    setQuizSetting: () => ({ enabled: false, mode: DEFAULT_WATCH_QUIZ_MODE, pictures: false }),
    quiz: ({ videoId }) => ({ videoId, status: 'ready', detail: null, questions: [] }),
    quizResults: () => summariseQuiz([], [], []),
  }
  return async (method, params) => {
    const answer = answers[method]
    return answer ? await answer(params) : ask(method, params)
  }
}
