/**
 * The Watch page as it was left: which instructionals are open, the clips open in each and
 * where each clip is. Saved as JSON; these read it back, dropping anything that no longer fits.
 */
import type { TabState } from './watch-tabs'

/** A clip: a video and a time in it. */
export type SavedPlace = { videoId: string | null; positionMs: number }
/** Where this window last left an instructional, and when (ms since 1970; missing in places saved before it was kept). */
export type LocalPlace = SavedPlace & { savedAt?: number }
/** Where an instructional was left off on any device, as the shared watch state holds it. */
export type SharedPlace = { videoId: string; positionMs: number; updatedAt: number }
export type SavedClips = { clips: SavedPlace[]; active: number }

const parse = (text: string | null | undefined): unknown => {
  try { return JSON.parse(text ?? 'null') } catch { return null }
}
const isPlace = (value: unknown): value is SavedPlace => {
  const place = value as SavedPlace | null
  return !!place && typeof place === 'object' && (place.videoId === null || typeof place.videoId === 'string') && typeof place.positionMs === 'number' && Number.isFinite(place.positionMs)
}

/** The open instructionals. */
export function parseTabs(text: string | null | undefined): TabState {
  const value = parse(text) as Partial<TabState> | null
  const tabs = Array.isArray(value?.tabs) ? [...new Set(value.tabs.filter((id): id is string => typeof id === 'string' && id.length > 0))] : []
  const active = typeof value?.active === 'string' && tabs.includes(value.active) ? value.active : (tabs[0] ?? null)
  return { tabs, active }
}

/** The clips of one instructional, or null if none were saved. */
export function parseClips(text: string | null | undefined): SavedClips | null {
  const value = parse(text) as Partial<SavedClips> | null
  const clips = Array.isArray(value?.clips) ? value.clips.filter(isPlace).map((clip) => ({ videoId: clip.videoId, positionMs: Math.max(0, clip.positionMs) })) : []
  if (!clips.length) return null
  const active = typeof value?.active === 'number' && value.active >= 0 && value.active < clips.length ? Math.floor(value.active) : 0
  return { clips, active }
}

/** A place saved earlier, or null. */
export function parsePlace(text: string | null | undefined): LocalPlace | null {
  const value = parse(text)
  if (!isPlace(value)) return null
  const savedAt = (value as LocalPlace).savedAt
  return { videoId: value.videoId, positionMs: value.positionMs, ...(typeof savedAt === 'number' && Number.isFinite(savedAt) && savedAt > 0 ? { savedAt } : {}) }
}

// Places closer than this are the same place.
const SAME_PLACE_MS = 1000

/** Whether two places are the same video at nearly the same time. */
export function samePlace(a: SavedPlace | null | undefined, b: SavedPlace | null | undefined): boolean {
  return !!a && !!b && a.videoId === b.videoId && Math.abs(a.positionMs - b.positionMs) < SAME_PLACE_MS
}

/**
 * The shared place, when it should replace where this window left off: it was saved after this
 * window last saved its own (on a phone, say) and is somewhere else. Null keeps the local place.
 */
export function newerSharedPlace(local: LocalPlace | null, shared: SharedPlace | null | undefined): SavedPlace | null {
  if (!shared || shared.updatedAt <= (local?.savedAt ?? 0) || samePlace(local, shared)) return null
  return { videoId: shared.videoId, positionMs: shared.positionMs }
}

// Closer than this to the end of a video counts as having finished it.
const FINISHED_MS = 15_000

/**
 * Where to pick an instructional up again: where it was left, or the start of the next video
 * when that one was finished, or the beginning when the whole instructional was. Null when the
 * place no longer fits the instructional.
 */
export function resumePlace(place: SavedPlace | null, videos: Array<{ id: string; durationMs: number | null; availability: string }>): SavedPlace | null {
  if (!place?.videoId) return null
  const index = videos.findIndex((video) => video.id === place.videoId)
  const video = videos[index]
  if (!video || video.availability !== 'available') return null
  if (video.durationMs && place.positionMs >= video.durationMs - FINISHED_MS) {
    const next = videos.slice(index + 1).find((item) => item.availability === 'available')
    return next ? { videoId: next.id, positionMs: 0 } : null
  }
  return { videoId: video.id, positionMs: place.positionMs }
}
