// The sample library: two short instructionals inside the app, so anyone can see how Rolla works
// without a computer that runs it, App Store and Play reviewers included. It answers the same
// requests as a computer would. The pictures are generated when the app is built (sample-media.mjs), so
// no one's footage is in the app. What is watched and starred in it is kept only until the app closes.
import type { Backend, MediaChannel, MediaHandlers } from '../../phone/src/connection'
import type { MediaRequest, PhoneEvent, PhoneInstructional, PhoneInstructionalDetail, PhoneMark, PhonePlace, PhoneRpc, PhoneRpcMethod, PhoneVideo, PlayerPreferences } from '../../src/renderer/src/phone-link'
import { OLDEST_PHONE_PROTOCOL, PHONE_PROTOCOL } from '../../src/shared/phone-pairing'
import { resumePoint } from '../../src/shared/watch-next'
import { quizResult, summariseQuiz, withAnswer, type QuizAnswerRow, type WatchQuizQuestion, type WatchQuizSetting } from '../../src/shared/watch-quiz'
import { watchedTotal } from '../../src/shared/watch-ranges'
import content from './sample-content.json'

const LINE_MS = content.secondsPerLine * 1000
const allVideos = content.instructionals.flatMap(item => item.videos)
type SampleVideo = (typeof allVideos)[number]
const lengthMs = (video: SampleVideo) => video.lines.length * LINE_MS

export function sampleLibrary(): Backend {
  const watched = new Map<string, Array<[number, number]>>()
  const watchedAt = new Map<string, number>()
  const places = new Map<string, PhonePlace>()
  const favourites = new Set<string>()
  let marks: PhoneMark[] = []
  const quizzes = new Map<string, WatchQuizSetting>()
  let answers: QuizAnswerRow[] = []
  let questions: WatchQuizQuestion[] = allVideos.map(video => {
    const { line, concept, prompt, choices, correct, explanation } = video.question
    const at = video.chapters.findLastIndex(chapter => chapter.line <= line)
    return {
      id: `${video.id}-q`, videoId: video.id, segmentStartMs: video.chapters[at].line * LINE_MS, segmentEndMs: (video.chapters[at + 1]?.line ?? video.lines.length) * LINE_MS,
      segmentTitle: video.chapters[at].title, chapter: true, concept, prompt, choices, correctIndex: correct, explanation, evidenceMs: line * LINE_MS, askedCount: 0, lastAskedAt: null, lastResult: null,
    }
  })
  // The lessons are told in the subtitles, so they start on.
  let preferences: PlayerPreferences = { rate: 1, subtitles: true, subtitleSize: 'medium' }
  const listeners = new Set<(event: PhoneEvent) => void>()
  const tell = (what: PhoneEvent['what'], instructionalId?: string) => { for (const listener of listeners) listener({ event: 'changed', what, ...(instructionalId ? { instructionalId } : {}) }) }

  const instructionalOf = (id: string) => {
    const found = content.instructionals.find(item => item.id === id)
    if (!found) throw new Error('This is not in the sample library.')
    return found
  }
  const videoOf = (id: string) => {
    const found = allVideos.find(item => item.id === id)
    if (!found) throw new Error('This is not in the sample library.')
    return found
  }
  const ownerOf = (videoId: string) => content.instructionals.find(item => item.videos.some(video => video.id === videoId))!.id
  const lengths = (id: string) => instructionalOf(id).videos.map(video => ({ id: video.id, durationMs: lengthMs(video), watchedMs: watchedTotal(watched.get(video.id) ?? [], lengthMs(video)) }))
  const chapterAt = (video: SampleVideo, ms: number) => video.chapters.findLast(chapter => chapter.line * LINE_MS <= ms) ?? video.chapters[0]

  const summary = (item: (typeof content.instructionals)[number]): PhoneInstructional => {
    const videos = lengths(item.id)
    const place = places.get(item.id) ?? null
    const at = place && resumePoint(videos, place)
    const index = at ? item.videos.findIndex(video => video.id === at.videoId) : -1
    return {
      id: item.id, title: item.title, videoCount: videos.length, durationMs: videos.reduce((sum, video) => sum + video.durationMs, 0), hasCover: true, favourite: favourites.has(item.id),
      watchedMs: videos.reduce((sum, video) => sum + video.watchedMs, 0), place,
      resume: at && index >= 0 ? { videoId: at.videoId, positionMs: at.positionMs, durationMs: videos[index].durationMs, number: index + 1, label: item.videos[index].title, chapter: chapterAt(item.videos[index], at.positionMs).title } : null,
      lastWatchedAt: watchedAt.get(item.id) ?? null, addedAt: Date.UTC(2026, 0, 1) + content.instructionals.indexOf(item),
    }
  }

  const methods: { [M in PhoneRpcMethod]: (params: PhoneRpc[M]['params']) => PhoneRpc[M]['result'] } = {
    hello: () => ({ protocol: PHONE_PROTOCOL, oldestPhone: OLDEST_PHONE_PROTOCOL, version: '', hostName: 'Sample library', platform: 'other' }),
    unpair: () => ({ ok: true }),
    library: () => ({ instructionals: content.instructionals.map(summary), hostName: 'Sample library', platform: 'other' }),
    catalogue: () => ({
      labels: content.labels.map(label => ({ ...label, kind: 'technique' as const })), areas: content.areas,
      applied: content.instructionals.map(item => ({ instructionalId: item.id, labels: item.labels.map((label): [number, number] => [content.labels.findIndex(other => other.id === label), 1]) })),
    }),
    instructional: ({ id }): PhoneInstructionalDetail => {
      const item = instructionalOf(id)
      return {
        id, title: item.title, favourite: favourites.has(id), place: places.get(id) ?? null, marks: marks.filter(mark => item.videos.some(video => video.id === mark.videoId)),
        videos: item.videos.map((video): PhoneVideo => ({ id: video.id, title: video.title, durationMs: lengthMs(video), volumeLabel: video.title, watched: watched.get(video.id) ?? [], chapters: video.chapters.map(chapter => ({ title: chapter.title, startMs: chapter.line * LINE_MS })) })),
      }
    },
    favouriteChapters: () => marks.filter(mark => mark.favourite).map(mark => ({ instructionalId: ownerOf(mark.videoId), videoId: mark.videoId, startMs: mark.startMs, title: chapterAt(videoOf(mark.videoId), mark.startMs).title, volumeLabel: videoOf(mark.videoId).title })),
    record: ({ videoId, startMs, endMs }) => {
      videoOf(videoId)
      // Joined where they overlap, as the computer keeps them.
      const joined: Array<[number, number]> = []
      for (const [from, to] of [...(watched.get(videoId) ?? []), [startMs, endMs] as [number, number]].sort((a, b) => a[0] - b[0])) {
        const last = joined.at(-1)
        if (last && from <= last[1]) last[1] = Math.max(last[1], to)
        else joined.push([from, to])
      }
      watched.set(videoId, joined)
      watchedAt.set(ownerOf(videoId), Date.now())
      tell('watch', ownerOf(videoId))
      return { ok: true }
    },
    place: ({ instructionalId, videoId, positionMs }) => { places.set(instructionalId, { videoId, positionMs, updatedAt: Date.now() }); tell('place', instructionalId); return { ok: true } },
    setFavourite: ({ instructionalId, favourite }) => { if (favourite) favourites.add(instructionalId); else favourites.delete(instructionalId); tell('favourites', instructionalId); return { ok: true } },
    setMark: ({ videoId, startMs, ...patch }) => {
      const mark = { favourite: false, viewed: null, ...marks.find(item => item.videoId === videoId && item.startMs === startMs), videoId, startMs, ...patch }
      marks = [mark, ...marks.filter(item => item.videoId !== videoId || item.startMs !== startMs)]
      tell('marks', ownerOf(videoId))
      return mark
    },
    subtitles: ({ videoId }) => videoOf(videoId).lines.map((text, index) => ({ startMs: index * LINE_MS, endMs: (index + 1) * LINE_MS - 200, text })),
    preferences: () => preferences,
    setPreferences: patch => preferences = { ...preferences, ...patch },
    playback: () => ({ qualities: ['360p'], original: false, sourceHeight: 360, encoders: {} }),
    quizSetting: ({ instructionalId }) => quizzes.get(instructionalId) ?? { enabled: false, mode: 'chapter' },
    setQuizSetting: ({ instructionalId, ...patch }) => {
      const setting = { ...(quizzes.get(instructionalId) ?? { enabled: false, mode: 'chapter' as const }), ...patch }
      quizzes.set(instructionalId, setting)
      return setting
    },
    quiz: ({ videoId }) => ({ videoId, status: 'ready', detail: null, questions: questions.filter(question => question.videoId === videoId) }),
    quizAnswer: ({ questionId, choice }) => {
      const question = questions.find(item => item.id === questionId)
      if (!question) throw new Error('This is not in the sample library.')
      const result = quizResult(question, choice)
      questions = withAnswer(questions, questionId, result, Date.now())
      answers = [...answers, { questionId, result, answeredAt: Date.now() }]
      return { result }
    },
    quizResults: ({ instructionalId }) => {
      const videos = instructionalOf(instructionalId).videos.map(video => ({ id: video.id, label: video.title }))
      return summariseQuiz(questions.filter(question => videos.some(video => video.id === question.videoId)), answers, videos)
    },
  }

  return {
    // As if it came from a computer: later, and as a copy.
    rpc: (method, params) => Promise.resolve().then(() => structuredClone((methods[method] as (params: unknown) => unknown)(params))),
    openMedia: (request, handlers) => sendFile(request, handlers),
    onEvent: listener => { listeners.add(listener) },
  }
}

/** Sends a cover, or a video from the piece the position is in, as fast as the player allows. */
function sendFile(request: MediaRequest, handlers: MediaHandlers): MediaChannel {
  let credit = handlers.initialCredit
  let received = 0
  let closed = false
  let more: () => void = () => undefined
  const send = async () => {
    const file = await fetch(request.kind === 'cover' ? `sample/${request.instructionalId}.jpg` : `sample/${request.videoId}.bin`)
    if (!file.ok) throw new Error('The sample is missing from this app.')
    let bytes = await file.arrayBuffer()
    if (request.kind === 'play') {
      bytes = fromPosition(bytes, request.startMs)
      // Each piece says its own time in the video, so the stream is on the timeline as it is.
      handlers.onStart?.({ startMs: 0, quality: '360p' })
    }
    for (let at = 0; at < bytes.byteLength;) {
      while (credit <= 0 && !closed) await new Promise<void>(resolve => { more = resolve })
      if (closed) return
      const piece = bytes.slice(at, at + 64 * 1024)
      at += piece.byteLength
      credit -= piece.byteLength
      received += piece.byteLength
      handlers.onBytes(piece)
    }
    if (!closed) handlers.onEnd()
  }
  void Promise.resolve().then(send).catch((error: Error) => { if (!closed) handlers.onError(error.message) })
  return { grant: bytes => { credit += bytes; more() }, close: () => { closed = true; more() }, received: () => received }
}

/**
 * A fragmented MP4 from the piece that holds a position on: its header, then those pieces. Each piece
 * is two boxes, moof and mdat, one second long: sample-media.mjs puts a keyframe at every second.
 */
export function fromPosition(file: ArrayBuffer, positionMs: number): ArrayBuffer {
  const view = new DataView(file)
  const pieces: number[] = []
  let headerEnd = 0
  for (let at = 0; at + 8 <= file.byteLength;) {
    const size = view.getUint32(at)
    const type = String.fromCharCode(...new Uint8Array(file, at + 4, 4))
    if (size < 8) break
    if (type === 'moof') pieces.push(at)
    else if (type === 'moov') headerEnd = at + size
    at += size
  }
  const start = pieces[Math.min(pieces.length - 1, Math.floor(positionMs / 1000))]
  if (!headerEnd || start === undefined) return file
  const cut = new Uint8Array(headerEnd + file.byteLength - start)
  cut.set(new Uint8Array(file, 0, headerEnd))
  cut.set(new Uint8Array(file, start), headerEnd)
  return cut.buffer
}
