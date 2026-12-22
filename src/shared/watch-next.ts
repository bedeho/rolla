// What to watch next: where to carry on in an instructional, and which instructionals are in
// progress, finished or were only opened. Used by the computer when it answers a phone, and by the
// phone's page (phone/src/app.ts).

/** A video this close to its end was finished: what follows is the next one. */
export const VIDEO_END_MS = 15_000
/** Less than this and an instructional was only opened, not started. */
export const STARTED_MS = 60_000
/** Watched this much of an instructional and it is finished: few people sit through every outro. */
export const FINISHED_SHARE = 0.9

export interface PlayPoint { videoId: string; positionMs: number }
interface VideoLength { id: string; durationMs: number | null; watchedMs?: number }

/** Where an instructional was left off, or the start of the next video if that one was finished. Null if it was never watched, or the last video was finished. */
export function resumePoint(videos: readonly VideoLength[], place: PlayPoint | null): PlayPoint | null {
  const index = place ? videos.findIndex(video => video.id === place.videoId) : -1
  if (!place || index < 0) return null
  const { id, durationMs } = videos[index]
  if (!durationMs || place.positionMs < durationMs - VIDEO_END_MS) return { videoId: id, positionMs: place.positionMs }
  const next = videos[index + 1]
  return next ? { videoId: next.id, positionMs: 0 } : null
}

/**
 * Where to start when an instructional is opened: where it was left off, else the first video that
 * hasn't been watched, else the first. Null only without videos.
 */
export function startingPoint(videos: readonly VideoLength[], place: PlayPoint | null): PlayPoint | null {
  const resume = resumePoint(videos, place)
  if (resume) return resume
  const unwatched = videos.find(video => !video.durationMs || (video.watchedMs ?? 0) < video.durationMs * FINISHED_SHARE)
  const video = unwatched ?? videos[0]
  return video ? { videoId: video.id, positionMs: 0 } : null
}

/** An instructional, reduced to what says how far someone got in it. */
export interface WatchedItem {
  durationMs: number
  watchedMs: number
  /** Where it was left off, on any device. */
  place: { positionMs: number; updatedAt: number } | null
  /** Where to carry on (resumePoint), with the video's number from 1. Null: nowhere. Absent: a Rolla that doesn't say. */
  resume?: { positionMs: number; number: number } | null
  /** When any of it was last watched, in ms since 1970. */
  lastWatchedAt?: number | null
}
export type WatchStatus = 'new' | 'started' | 'finished'

export function watchStatus(item: WatchedItem): WatchStatus {
  if (item.durationMs > 0 && item.watchedMs >= item.durationMs * FINISHED_SHARE) return 'finished'
  if (item.place && item.resume === null) return 'finished'
  const position = item.resume?.positionMs ?? item.place?.positionMs ?? 0
  return position >= STARTED_MS || (item.resume?.number ?? 1) > 1 || item.watchedMs >= STARTED_MS ? 'started' : 'new'
}

/** When an instructional was last opened or watched; 0 for never. */
export const lastWatched = (item: WatchedItem): number => Math.max(item.lastWatchedAt ?? 0, item.place?.updatedAt ?? 0)

/** What has been watched, the latest first: what to carry on with, and the rest (finished, or only opened). */
export function watchShelves<T extends WatchedItem>(items: readonly T[]): { continuing: T[]; recent: T[] } {
  const seen = items.filter(item => lastWatched(item) > 0).sort((a, b) => lastWatched(b) - lastWatched(a))
  const continuing = seen.filter(item => watchStatus(item) === 'started')
  return { continuing, recent: seen.filter(item => !continuing.includes(item)) }
}
