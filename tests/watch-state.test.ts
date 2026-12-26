import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { AppDatabase } from '../src/main/database'
import { ChangeThrottle, WatchState } from '../src/main/watch-state'
import { DEFAULT_PLAYER_PREFERENCES } from '../src/shared/player'
import type { WatchChange } from '../src/shared/types'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => { roots.splice(0).forEach(root => removeTemp(root)); vi.useRealTimers() })

function library() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-watch-')); roots.push(root)
  const path = join(root, 'library.sqlite')
  const db = new AppDatabase(path)
  const course = db.createInstructional('Half guard')
  const first = db.createVideo({ instructionalId: course.id, title: 'Part 1', sourcePath: '/tmp/half-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  const second = db.createVideo({ instructionalId: course.id, title: 'Part 2', sourcePath: '/tmp/half-2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  db.updateVideo(first.id, { durationMs: 600_000 })
  const other = db.createInstructional('Leg locks')
  const elsewhere = db.createVideo({ instructionalId: other.id, title: 'Heel hook', sourcePath: '/tmp/legs-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  return { db, path, course, first, second, other, elsewhere }
}

function sharedState(db: AppDatabase) {
  let settings: Record<string, unknown> = {}
  const toWindow: WatchChange[] = []
  const toPhones: WatchChange[] = []
  const state = new WatchState({
    db,
    readSettings: () => settings,
    writeSettings: patch => { settings = { ...settings, ...patch } },
    toWindow: change => toWindow.push(change),
    toPhones: change => toPhones.push(change),
  })
  return { state, toWindow, toPhones, settings: () => settings }
}

describe('where an instructional was left off', () => {
  it('is saved once per instructional, with the time it was saved', () => {
    const { db, course, first, second } = library()
    expect(db.watchPlace(course.id)).toBeNull()
    expect(db.setWatchPlace(course.id, first.id, 12_345.6, 1000)).toEqual({ videoId: first.id, positionMs: 12_346, updatedAt: 1000 })
    const now = Date.now()
    const later = db.setWatchPlace(course.id, second.id, 0)
    expect(later.updatedAt).toBeGreaterThanOrEqual(now)
    expect(db.watchPlace(course.id)).toEqual(later)
    expect(db.watchPlaces()).toEqual({ [course.id]: later })
  })

  it('is saved for each chapter too, or for the video when it has none', () => {
    const { db, course, first, second, other, elsewhere } = library()
    db.replaceVideoChapters(first.id, 'publisher', [{ title: 'Sweep', startMs: 120_000 }, { title: 'Grips', startMs: 5000 }], {})
    db.setWatchPlace(course.id, first.id, 30_000, 1)
    db.setWatchPlace(course.id, first.id, 60_000, 2)
    db.setWatchPlace(course.id, first.id, 200_000, 3)
    // Only passed by, or a moment before a chapter that was gone to: neither chapter's place changes.
    db.setWatchPlace(course.id, first.id, 7000, 6)
    db.setWatchPlace(course.id, first.id, 119_700, 7)
    db.setWatchPlace(course.id, second.id, 30_000, 4)
    db.setWatchPlace(other.id, elsewhere.id, 7000, 5)
    expect(db.chapterPlaces(course.id)).toEqual([
      { videoId: first.id, positionMs: 60_000, updatedAt: 2 },
      { videoId: first.id, positionMs: 200_000, updatedAt: 3 },
      { videoId: second.id, positionMs: 30_000, updatedAt: 4 },
    ])
    db.clearWatched(course.id)
    expect(db.chapterPlaces(course.id)).toEqual([])
    db.deleteInstructional(other.id)
    expect(db.chapterPlaces(other.id)).toEqual([])
  })

  it('refuses a video of another instructional, or a time before the start', () => {
    const { db, course, first, elsewhere } = library()
    expect(() => db.setWatchPlace(course.id, elsewhere.id, 0)).toThrow('not part of that instructional')
    expect(() => db.setWatchPlace(course.id, 'gone', 0)).toThrow('not part of that instructional')
    expect(() => db.setWatchPlace(course.id, first.id, -1)).toThrow('time from its start')
    expect(() => db.setWatchPlace(course.id, first.id, Number.NaN)).toThrow('time from its start')
    expect(db.watchPlace(course.id)).toBeNull()
  })

  it('names a video by its current id, whichever id it was saved under', () => {
    const { db, path, course, first } = library()
    const connection = new Database(path)
    try {
      connection.prepare('INSERT INTO video_aliases(id,video_id) VALUES (?,?)').run('historic-id', first.id)
      expect(db.setWatchPlace(course.id, 'historic-id', 5000, 1).videoId).toBe(first.id)
      // A place saved before the video got its new id.
      connection.prepare('UPDATE watch_places SET video_id=? WHERE instructional_id=?').run('historic-id', course.id)
      expect(db.watchPlace(course.id)?.videoId).toBe(first.id)
      expect(db.watchPlaces()[course.id]?.videoId).toBe(first.id)
    } finally { connection.close() }
  })

  it('goes with its instructional', () => {
    const { db, course, first } = library()
    db.setWatchPlace(course.id, first.id, 1000)
    db.deleteInstructional(course.id)
    expect(db.watchPlace(course.id)).toBeNull()
  })

  it('takes the places Rolla’s window kept before, only where there is none yet, dated as well as it can', () => {
    const { db, path, course, first, second, other, elsewhere } = library()
    db.setWatchPlace(course.id, second.id, 9000, 50)
    db.recordWatched(elsewhere.id, 0, 30_000)
    const connection = new Database(path)
    const watchedAt = Date.parse(connection.prepare('SELECT updated_at FROM watch_ranges').pluck().get() as string)
    connection.close()
    const unwatched = db.createInstructional('Passing')
    const pass = db.createVideo({ instructionalId: unwatched.id, title: 'Pass', sourcePath: '/tmp/pass.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const saved = db.importWatchPlaces([
      { instructionalId: course.id, videoId: first.id, positionMs: 1000, savedAt: 99 },
      // No time of its own: dated by when its videos were last watched.
      { instructionalId: other.id, videoId: elsewhere.id, positionMs: 2000 },
      { instructionalId: unwatched.id, videoId: pass.id, positionMs: 0, savedAt: 1234 },
      { instructionalId: 'gone', videoId: first.id, positionMs: 0 },
      { instructionalId: other.id, videoId: first.id, positionMs: 0 },
    ])
    expect(saved).toBe(2)
    expect(db.watchPlace(course.id)).toEqual({ videoId: second.id, positionMs: 9000, updatedAt: 50 })
    expect(db.watchPlace(other.id)).toEqual({ videoId: elsewhere.id, positionMs: 2000, updatedAt: watchedAt })
    expect(db.watchPlace(unwatched.id)).toEqual({ videoId: pass.id, positionMs: 0, updatedAt: 1234 })
    expect(Object.keys(db.watchPlaces())).toHaveLength(3)
  })
})

describe('the shared watch state', () => {
  it('tells the phones about changes made in Rolla’s window, and both sides about changes made on a phone', () => {
    const { db, course, first } = library()
    const { state, toWindow, toPhones } = sharedState(db)
    state.setFavourite(course.id, true, 'window')
    expect(toPhones).toEqual([{ what: 'favourites', instructionalId: course.id }])
    expect(toWindow).toEqual([])
    state.setMark(first.id, 60_000, { favourite: true }, 'phone')
    expect(toPhones.at(-1)).toEqual({ what: 'marks', instructionalId: course.id })
    expect(toWindow).toEqual([{ what: 'marks', instructionalId: course.id }])
    expect(db.chapterMarks(course.id)).toEqual([{ videoId: first.id, startMs: 60_000, favourite: true, viewed: null }])
    state.stop()
  })

  it('records watching and places for the video’s own instructional', () => {
    const { db, course, first } = library()
    const { state, toWindow } = sharedState(db)
    expect(state.record(first.id, 0, 30_000, 'phone').total).toBe(30_000)
    expect(toWindow).toEqual([{ what: 'watch', instructionalId: course.id }])
    // A place past the end of the video is its end.
    expect(state.setPlace(course.id, first.id, 700_000, 'phone').positionMs).toBe(600_000)
    expect(state.place(course.id)?.positionMs).toBe(600_000)
    state.clearWatched(course.id, 'phone')
    expect(db.watchRanges(course.id)).toEqual({})
    state.stop()
  })

  it('refuses what doesn’t fit, saying why, and changes nothing', () => {
    const { db, course, first, elsewhere } = library()
    const { state, toPhones } = sharedState(db)
    expect(() => state.record('gone', 0, 1000, 'phone')).toThrow('no longer in the library')
    expect(() => state.record(first.id, 5000, 1000, 'phone')).toThrow('end after it starts')
    expect(() => state.record(first.id, -1, 1000, 'phone')).toThrow('end after it starts')
    expect(() => state.setPlace(course.id, elsewhere.id, 0, 'phone')).toThrow('not part of that instructional')
    expect(() => state.setPlace('gone', first.id, 0, 'phone')).toThrow('no longer in the library')
    expect(() => state.setPlace(course.id, first.id, Number.POSITIVE_INFINITY, 'phone')).toThrow('time from its start')
    expect(() => state.setFavourite(course.id, 'yes', 'phone')).toThrow('true or false')
    expect(() => state.setFavourite(42, true, 'phone')).toThrow('no longer in the library')
    expect(() => state.setMark(first.id, -5, { favourite: true }, 'phone')).toThrow('chapter’s start')
    expect(() => state.setMark(first.id, 0, { viewed: 'yes' }, 'phone')).toThrow('true, false or null')
    expect(() => state.setMark(first.id, 0, {}, 'phone')).toThrow('Say which mark')
    expect(() => state.setPreferences({ rate: 3 }, 'phone')).toThrow('speed must be one of')
    expect(toPhones).toEqual([])
    expect(db.watchPlace(course.id)).toBeNull()
    state.stop()
  })

  it('keeps the player’s settings in the settings file, and takes the window’s old ones only once', () => {
    const { db } = library()
    const { state, settings, toPhones } = sharedState(db)
    expect(state.preferences()).toEqual(DEFAULT_PLAYER_PREFERENCES)
    expect(state.importPreferences({ rate: 1.5, subtitles: false, subtitleSize: 'huge' })).toEqual({ rate: 1.5, subtitles: false, subtitleSize: 'medium' })
    expect(state.importPreferences({ rate: 2 })).toEqual({ rate: 1.5, subtitles: false, subtitleSize: 'medium' })
    expect(state.setPreferences({ subtitleSize: 'large' }, 'phone')).toEqual({ rate: 1.5, subtitles: false, subtitleSize: 'large' })
    expect(settings().player).toEqual({ rate: 1.5, subtitles: false, subtitleSize: 'large' })
    expect(toPhones).toEqual([{ what: 'preferences' }, { what: 'preferences' }])
    state.stop()
  })
})

describe('telling the other side', () => {
  it('passes the first change at once and the latest of the rest when the interval ends, per instructional', () => {
    vi.useFakeTimers()
    const sent: WatchChange[] = []
    const throttle = new ChangeThrottle(change => sent.push(change), 2000)
    throttle.push({ what: 'watch', instructionalId: 'a' })
    throttle.push({ what: 'watch', instructionalId: 'a' })
    throttle.push({ what: 'watch', instructionalId: 'a' })
    throttle.push({ what: 'watch', instructionalId: 'b' })
    throttle.push({ what: 'place', instructionalId: 'a' })
    expect(sent).toEqual([{ what: 'watch', instructionalId: 'a' }, { what: 'watch', instructionalId: 'b' }, { what: 'place', instructionalId: 'a' }])
    vi.advanceTimersByTime(2000)
    expect(sent).toHaveLength(4)
    expect(sent[3]).toEqual({ what: 'watch', instructionalId: 'a' })
    // Quiet for an interval: the next one goes at once again.
    vi.advanceTimersByTime(2000)
    throttle.push({ what: 'watch', instructionalId: 'a' })
    expect(sent).toHaveLength(5)
    throttle.stop()
  })

  it('passes changes that come rarely at once, every time', () => {
    vi.useFakeTimers()
    const sent: WatchChange[] = []
    const throttle = new ChangeThrottle(change => sent.push(change), 2000)
    throttle.push({ what: 'marks', instructionalId: 'a' })
    throttle.push({ what: 'marks', instructionalId: 'a' })
    throttle.push({ what: 'favourites', instructionalId: 'a' })
    throttle.push({ what: 'preferences' })
    expect(sent).toHaveLength(4)
    throttle.stop()
  })
})
