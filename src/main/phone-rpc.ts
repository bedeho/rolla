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
import type { VideoChapter, WatchPlace } from '../shared/types'
import type { PlaybackOptions } from '../shared/playback-quality'
import type { HostPlatform } from '../shared/phone-outcome'

export interface PhoneRpcContext {
  db: AppDatabase
  state: WatchState
  quiz: WatchQuizService
  /** The qualities this computer can send of a video. */
  playbackOptions(videoId: string): Promise<PlaybackOptions>
  hostName: string
  platform: HostPlatform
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

export function phoneRpc(context: PhoneRpcContext, method: string, rawParams: unknown): unknown {
  const { db, state } = context
  const params = paramsOf(rawParams)
  switch (method) {
    case 'library': {
      const favourites = new Set(db.favouriteInstructionals())
      const watched = db.watchedByVideo()
      const places = db.watchPlaces()
      const byInstructional = new Map<string, { count: number; durationMs: number; watchedMs: number; videoIds: Set<string> }>()
      for (const video of db.listVideos()) {
        const entry = byInstructional.get(video.instructionalId) ?? { count: 0, durationMs: 0, watchedMs: 0, videoIds: new Set<string>() }
        entry.count += 1
        entry.durationMs += video.durationMs ?? 0
        entry.watchedMs += watched[video.id] ?? 0
        entry.videoIds.add(video.id)
        byInstructional.set(video.instructionalId, entry)
      }
      const instructionals = db.listInstructionals()
        .filter(item => byInstructional.has(item.id))
        .map(item => {
          const entry = byInstructional.get(item.id)!
          return {
            id: item.id, title: item.title, videoCount: entry.count, durationMs: entry.durationMs, hasCover: Boolean(item.coverThumbnailPath ?? item.coverPath),
            favourite: favourites.has(item.id), watchedMs: entry.watchedMs, place: placeIn(places[item.id], entry.videoIds),
          }
        })
        .sort((a, b) => Number(b.favourite) - Number(a.favourite) || byTitle(a, b))
      return { instructionals, hostName: context.hostName, platform: context.platform }
    }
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
