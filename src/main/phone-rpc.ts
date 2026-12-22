// What a phone may ask the computer on its rpc channel, and the answers (protocol in
// src/renderer/src/phone-link.ts, PhoneRpc). Kept apart from the window and WebRTC work in
// phone-viewer.ts so it can be tested on its own.
//
// Everything here arrives from a phone, so each parameter is checked, and a request that doesn't
// fit gets an error that says why. Changes go through the shared watch state, which tells Rolla's
// window and the other phones.
import type { AppDatabase } from './database'
import type { WatchState } from './watch-state'
import type { WatchQuizService } from './watch-quiz-service'
import type { Video, VideoChapter, WatchPlace } from '../shared/types'
import type { LabelLibrary } from '../shared/labels'
import { resumePoint } from '../shared/watch-next'
import type { PlaybackOptions } from '../shared/playback-quality'
import type { HostPlatform } from '../shared/phone-outcome'
import { OLDEST_PHONE_PROTOCOL, PHONE_PROTOCOL } from '../shared/phone-pairing'

export interface PhoneRpcContext {
  db: AppDatabase
  state: WatchState
  quiz: WatchQuizService
  labels(): LabelLibrary
  /** The qualities this computer can send of a video. */
  playbackOptions(videoId: string): Promise<PlaybackOptions>
  hostName: string
  platform: HostPlatform
  /** Rolla's version. */
  version: string
}

type Params = Record<string, unknown>

/** The request's parameters: an object, or nothing for a request that takes none. */
function paramsOf(params: unknown): Params {
  if (params === undefined || params === null) return {}
  if (typeof params !== 'object' || Array.isArray(params)) throw new Error('A request’s parameters must be an object.')
  return params as Params
}

function text(params: Params, name: string): string {
  const value = params[name]
  if (typeof value !== 'string' || !value) throw new Error(`The request needs ${name}.`)
  return value
}

function time(params: Params, name: string): number {
  const value = params[name]
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number of milliseconds, 0 or more.`)
  return value
}

const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })

/** A place that still fits the instructional's videos, or null. */
function placeIn(place: WatchPlace | null | undefined, videoIds: ReadonlySet<string>): WatchPlace | null {
  return place && videoIds.has(place.videoId) ? place : null
}

/** Each video's chapters, every one sorted by start, as Rolla's outline shows them. */
function chaptersByVideo(chapters: VideoChapter[]): Map<string, VideoChapter[]> {
  const map = new Map<string, VideoChapter[]>()
  for (const chapter of chapters) map.set(chapter.videoId, [...(map.get(chapter.videoId) ?? []), chapter])
  for (const list of map.values()) list.sort((a, b) => a.startMs - b.startMs)
  return map
}

/** Where to carry on in an instructional, named by its volume and chapter so a card can say so. */
function resumeIn(db: AppDatabase, videos: Video[], place: WatchPlace | null) {
  const point = resumePoint(videos, place)
  const index = point ? videos.findIndex(video => video.id === point.videoId) : -1
  if (!point || index < 0) return null
  const chapters = db.videoChapters(point.videoId)
  return {
    ...point, durationMs: videos[index].durationMs, number: index + 1, label: chapters[0]?.volumeLabel || videos[index].title || null,
    chapter: chapters.findLast(chapter => chapter.startMs <= point.positionMs)?.title ?? null,
  }
}

export function phoneRpc(context: PhoneRpcContext, method: string, rawParams: unknown): unknown {
  const { db, state } = context
  const params = paramsOf(rawParams)
  switch (method) {
    case 'hello':
      return { protocol: PHONE_PROTOCOL, oldestPhone: OLDEST_PHONE_PROTOCOL, version: context.version, hostName: context.hostName, platform: context.platform }
    case 'library': {
      const favourites = new Set(db.favouriteInstructionals())
      const watched = db.watchedByVideo()
      const places = db.watchPlaces()
      const lastWatched = db.lastWatchedByInstructional()
      const byInstructional = new Map<string, { durationMs: number; watchedMs: number; videos: Video[] }>()
      for (const video of db.listVideosInChapterOrder()) {
        const entry = byInstructional.get(video.instructionalId) ?? { durationMs: 0, watchedMs: 0, videos: [] }
        entry.durationMs += video.durationMs ?? 0
        entry.watchedMs += watched[video.id] ?? 0
        entry.videos.push(video)
        byInstructional.set(video.instructionalId, entry)
      }
      const instructionals = db.listInstructionals()
        .filter(item => byInstructional.has(item.id))
        .map(item => {
          const entry = byInstructional.get(item.id)!
          const place = placeIn(places[item.id], new Set(entry.videos.map(video => video.id)))
          return {
            id: item.id, title: item.title, videoCount: entry.videos.length, durationMs: entry.durationMs, hasCover: Boolean(item.coverThumbnailPath ?? item.coverPath),
            favourite: favourites.has(item.id), watchedMs: entry.watchedMs, place,
            resume: resumeIn(db, entry.videos, place), lastWatchedAt: lastWatched[item.id] ?? null, addedAt: Date.parse(item.createdAt) || 0,
          }
        })
        .sort((a, b) => Number(b.favourite) - Number(a.favourite) || byTitle(a, b))
      return { instructionals, hostName: context.hostName, platform: context.platform }
    }
    case 'catalogue': {
      const { labels, assignments, categories } = context.labels()
      const known = new Map(labels.map(label => [label.id, label]))
      // Only labels in use are sent, and each instructional names them by their place in that list.
      const used = new Map<string, number>()
      const applied = new Map<string, Array<[number, number]>>()
      for (const { instructionalId, labelId, status, score } of [...assignments].sort((a, b) => b.score - a.score)) {
        if (status === 'rejected' || !known.has(labelId)) continue
        if (!used.has(labelId)) used.set(labelId, used.size)
        applied.set(instructionalId, [...(applied.get(instructionalId) ?? []), [used.get(labelId)!, Math.round(score)]])
      }
      return {
        labels: [...used.keys()].map(id => { const { kind, name, category } = known.get(id)!; return { id, kind, name, category } }),
        areas: categories.map(({ id, name }) => ({ id, name })),
        applied: [...applied].map(([instructionalId, list]) => ({ instructionalId, labels: list })),
      }
    }
    case 'favouriteChapters':
      return db.favouriteChapters()
    case 'instructional': {
      const id = text(params, 'id')
      const instructional = db.listInstructionals().find(item => item.id === id)
      if (!instructional) throw new Error('That instructional is no longer in the library.')
      const ranges = db.watchRanges(id)
      const chapters = chaptersByVideo(db.instructionalChapters(id))
      const videos = db.listVideosInChapterOrder()
        .filter(video => video.instructionalId === id)
        .map(video => {
          const list = chapters.get(video.id) ?? []
          return {
            id: video.id, title: video.title, durationMs: video.durationMs, volumeLabel: list[0]?.volumeLabel || null,
            chapters: list.map(chapter => ({ title: chapter.title, startMs: chapter.startMs })), watched: ranges[video.id] ?? [],
          }
        })
      return {
        id, title: instructional.title, favourite: db.favouriteInstructionals().includes(id), videos,
        marks: db.chapterMarks(id).map(({ videoId, startMs, favourite, viewed }) => ({ videoId, startMs, favourite, viewed })),
        place: placeIn(db.watchPlace(id), new Set(videos.map(video => video.id))),
      }
    }
    case 'record': {
      const videoId = text(params, 'videoId')
      if (!db.getVideo(videoId)) throw new Error('That video is no longer in the library.')
      const startMs = time(params, 'startMs')
      const endMs = time(params, 'endMs')
      if (endMs <= startMs) throw new Error('endMs must come after startMs.')
      state.record(videoId, startMs, endMs, 'phone')
      return { ok: true }
    }
    case 'place': {
      state.setPlace(text(params, 'instructionalId'), text(params, 'videoId'), time(params, 'positionMs'), 'phone')
      return { ok: true }
    }
    case 'setFavourite': {
      const instructionalId = text(params, 'instructionalId')
      if (typeof params.favourite !== 'boolean') throw new Error('favourite must be true or false.')
      state.setFavourite(instructionalId, params.favourite, 'phone')
      return { ok: true }
    }
    case 'setMark': {
      const videoId = text(params, 'videoId')
      const startMs = time(params, 'startMs')
      const mark = state.setMark(videoId, startMs, { favourite: params.favourite, viewed: params.viewed }, 'phone')
      return { videoId: mark.videoId, startMs: mark.startMs, favourite: mark.favourite, viewed: mark.viewed }
    }
    case 'subtitles': {
      const videoId = text(params, 'videoId')
      if (!db.getVideo(videoId)) throw new Error('That video is no longer in the library.')
      return db.subtitles(videoId).map(({ startMs, endMs, text: line }) => ({ startMs, endMs, text: line }))
    }
    case 'preferences':
      return state.preferences()
    case 'setPreferences':
      return state.setPreferences(params, 'phone')
    case 'playback': {
      const videoId = text(params, 'videoId')
      if (!db.getVideo(videoId)) throw new Error('That video is no longer in the library.')
      return context.playbackOptions(videoId)
    }
    case 'quizSetting':
      return context.quiz.setting(text(params, 'instructionalId'))
    case 'setQuizSetting':
      return context.quiz.setSetting(text(params, 'instructionalId'), { enabled: params.enabled, mode: params.mode }, 'phone')
    case 'quiz':
      return context.quiz.video(text(params, 'videoId'))
    case 'quizAnswer':
      return context.quiz.answer(text(params, 'questionId'), params.choice ?? null, 'phone')
    case 'quizResults':
      return context.quiz.results(text(params, 'instructionalId'))
    default:
      throw new Error(`Unknown request: ${method}`)
  }
}
