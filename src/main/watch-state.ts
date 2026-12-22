// The watch state Rolla's window and every paired phone share: what was watched, where each
// instructional was left off, favourites, chapter marks and the player's settings.
//
// Every change goes through here, wherever it comes from, so each one is told to the other side:
// a change made in Rolla's window goes to the phones, and a change made on a phone goes to the
// phones (that one included) and to Rolla's window. Rolla's window already shows its own changes,
// so they aren't sent back to it, and its reloads only read, so nothing goes round in a loop.
import type { AppDatabase } from './database'
import type { ChapterMark, WatchChange, WatchPlace } from '../shared/types'
import { patchPlayerPreferences, readPlayerPreferences, type PlayerPreferences } from '../shared/player'
import type { WatchRange } from '../shared/watch-ranges'

/** Where a change came from: a phone, or Rolla's window (or Rolla itself, which already tells its window). */
export type ChangeOrigin = 'window' | 'phone'

/**
 * At most one notice per instructional this often for what changes every few seconds while a video
 * plays, and for the library and its labels, which change once per video as an import finishes.
 */
export const CHANGE_INTERVAL_MS = 2000
const FREQUENT: ReadonlySet<WatchChange['what']> = new Set(['watch', 'place', 'library', 'labels'])

/**
 * Passes changes on, but the frequent ones (what was watched and where it is, every few seconds while
 * a video plays; the library during an import) at most once per interval for each instructional:
 * the first at once, and the latest of any that came meanwhile when the interval ends. Others pass
 * at once.
 */
export class ChangeThrottle {
  private waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; pending: WatchChange | null }>()

  constructor(private readonly send: (change: WatchChange) => void, private readonly intervalMs = CHANGE_INTERVAL_MS) {}

  push(change: WatchChange): void {
    if (!FREQUENT.has(change.what)) { this.send(change); return }
    const key = `${change.what}|${change.instructionalId ?? ''}`
    const entry = this.waiting.get(key)
    if (entry) { entry.pending = change; return }
    this.send(change)
    this.wait(key)
  }

  stop(): void {
    for (const entry of this.waiting.values()) clearTimeout(entry.timer)
    this.waiting.clear()
  }

  private wait(key: string): void {
    const entry = {
      pending: null as WatchChange | null,
      timer: setTimeout(() => {
        this.waiting.delete(key)
        if (!entry.pending) return
        this.send(entry.pending)
        this.wait(key)
      }, this.intervalMs),
    }
    this.waiting.set(key, entry)
  }
}

export interface WatchStateOptions {
  db: AppDatabase
  readSettings(): Record<string, unknown>
  writeSettings(patch: Record<string, unknown>): void
  /** Tells Rolla's window. */
  toWindow(change: WatchChange): void
  /** Tells every connected phone. */
  toPhones(change: WatchChange): void
  intervalMs?: number
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

export class WatchState {
  private readonly window: ChangeThrottle
  private readonly phones: ChangeThrottle

  constructor(private readonly options: WatchStateOptions) {
    this.window = new ChangeThrottle(options.toWindow, options.intervalMs)
    this.phones = new ChangeThrottle(options.toPhones, options.intervalMs)
  }

  /** Tells the other side about a change. */
  changed(change: WatchChange, from: ChangeOrigin): void {
    this.phones.push(change)
    if (from === 'phone') this.window.push(change)
  }

  /** Tells both sides about a change neither of them made, such as a video's quiz questions being ready. */
  announce(change: WatchChange): void {
    this.phones.push(change)
    this.window.push(change)
  }

  stop(): void {
    this.window.stop()
    this.phones.stop()
  }

  /** Adds a stretch of a video that was watched. */
  record(videoId: string, startMs: number, endMs: number, from: ChangeOrigin): { total: number; ranges: WatchRange[] } {
    const video = this.video(videoId)
    if (!isTime(startMs) || !isTime(endMs) || endMs <= startMs) throw new Error('A watched stretch must start at or after 0 and end after it starts.')
    const result = this.options.db.recordWatched(video.id, Math.round(startMs), Math.round(endMs))
    this.changed({ what: 'watch', instructionalId: video.instructionalId }, from)
    return result
  }

  /** Forgets what was watched of an instructional. Hand-set viewed marks go too. */
  clearWatched(instructionalId: string, from: ChangeOrigin): void {
    this.instructional(instructionalId)
    this.options.db.clearWatched(instructionalId)
    this.changed({ what: 'watch', instructionalId }, from)
    this.changed({ what: 'marks', instructionalId }, from)
  }

  place(instructionalId: string): WatchPlace | null {
    this.instructional(instructionalId)
    return this.options.db.watchPlace(instructionalId)
  }

  setPlace(instructionalId: unknown, videoId: unknown, positionMs: unknown, from: ChangeOrigin): WatchPlace {
    const id = this.instructional(instructionalId)
    const video = this.video(videoId)
    if (video.instructionalId !== id) throw new Error('That video is not part of that instructional.')
    if (!isTime(positionMs)) throw new Error('A place in a video must be a time from its start, in milliseconds.')
    const place = this.options.db.setWatchPlace(id, video.id, Math.min(positionMs, video.durationMs ?? positionMs))
    this.changed({ what: 'place', instructionalId: id }, from)
    return place
  }

  /** Places Rolla's window kept before they were shared; see AppDatabase.importWatchPlaces. */
  importPlaces(places: unknown): number {
    if (!Array.isArray(places)) throw new Error('The places must be a list.')
    const valid = places.filter((place): place is { instructionalId: string; videoId: string; positionMs: number; savedAt?: number } =>
      isObject(place) && typeof place.instructionalId === 'string' && typeof place.videoId === 'string' && isTime(place.positionMs) && (place.savedAt === undefined || isTime(place.savedAt)))
    const saved = this.options.db.importWatchPlaces(valid)
    if (saved) this.changed({ what: 'place' }, 'window')
    return saved
  }

  setFavourite(instructionalId: unknown, favourite: unknown, from: ChangeOrigin): void {
    const id = this.instructional(instructionalId)
    if (typeof favourite !== 'boolean') throw new Error('A favourite must be true or false.')
    this.options.db.setInstructionalFavourite(id, favourite)
    this.changed({ what: 'favourites', instructionalId: id }, from)
  }

  /** Changes a chapter's favourite or viewed mark; viewed null goes back to "from what was watched". */
  setMark(videoId: unknown, startMs: unknown, patch: unknown, from: ChangeOrigin): ChapterMark {
    const video = this.video(videoId)
    if (!isTime(startMs)) throw new Error('A chapter mark needs the chapter’s start, in milliseconds from the start of the video.')
    if (!isObject(patch)) throw new Error('Say which mark to change.')
    const { favourite, viewed } = patch
    if (favourite !== undefined && typeof favourite !== 'boolean') throw new Error('A favourite must be true or false.')
    if (viewed !== undefined && viewed !== null && typeof viewed !== 'boolean') throw new Error('Viewed must be true, false or null.')
    if (favourite === undefined && viewed === undefined) throw new Error('Say which mark to change: favourite or viewed.')
    const mark = this.options.db.setChapterMark(video.id, startMs, { favourite, viewed })
    this.changed({ what: 'marks', instructionalId: video.instructionalId }, from)
    return mark
  }

  preferences(): PlayerPreferences {
    return readPlayerPreferences(this.options.readSettings().player)
  }

  setPreferences(patch: unknown, from: ChangeOrigin): PlayerPreferences {
    const next = patchPlayerPreferences(this.preferences(), patch)
    this.options.writeSettings({ player: next })
    this.changed({ what: 'preferences' }, from)
    return next
  }

  /** Settings Rolla's window kept before they were shared: saved only if none are yet. Values that aren't valid are left out. */
  importPreferences(patch: unknown): PlayerPreferences {
    if (this.options.readSettings().player !== undefined) return this.preferences()
    const saved = readPlayerPreferences(patch)
    this.options.writeSettings({ player: saved })
    this.changed({ what: 'preferences' }, 'window')
    return saved
  }

  private instructional(id: unknown): string {
    if (typeof id !== 'string' || !this.options.db.listInstructionals().some(item => item.id === id)) throw new Error('That instructional is no longer in the library.')
    return id
  }

  private video(id: unknown): { id: string; instructionalId: string; durationMs: number | null } {
    const video = typeof id === 'string' ? this.options.db.getVideo(id) : undefined
    if (!video) throw new Error('That video is no longer in the library.')
    return video
  }
}
