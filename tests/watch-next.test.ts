import { describe, expect, it } from 'vitest'
import { daysAgo, resumePoint, startingPoint, timeLeft, watchShelves, watchStatus, type WatchedItem } from '../src/shared/watch-next'

const minutes = (count: number) => count * 60_000
const videos = [
  { id: 'one', durationMs: minutes(40), watchedMs: 0 },
  { id: 'two', durationMs: minutes(40), watchedMs: 0 },
  { id: 'three', durationMs: minutes(40), watchedMs: 0 },
]

describe('where to start an instructional', () => {
  it('carries on where it was left off', () => {
    expect(startingPoint(videos, { videoId: 'two', positionMs: minutes(12) })).toEqual({ videoId: 'two', positionMs: minutes(12) })
  })
  it('goes to the next video when one was finished', () => {
    expect(startingPoint(videos, { videoId: 'one', positionMs: minutes(40) - 5000 })).toEqual({ videoId: 'two', positionMs: 0 })
  })
  it('starts at the first video when it was never watched, or its place has gone', () => {
    expect(startingPoint(videos, null)).toEqual({ videoId: 'one', positionMs: 0 })
    expect(startingPoint(videos, { videoId: 'deleted', positionMs: 5 })).toEqual({ videoId: 'one', positionMs: 0 })
  })
  it('goes to the first video not watched when there is no place, or the last one was finished', () => {
    const seen = videos.map((video, index) => ({ ...video, watchedMs: index === 1 ? 0 : minutes(39) }))
    expect(startingPoint(seen, null)).toEqual({ videoId: 'two', positionMs: 0 })
    expect(startingPoint(seen, { videoId: 'three', positionMs: minutes(40) })).toEqual({ videoId: 'two', positionMs: 0 })
    expect(startingPoint(videos.map(video => ({ ...video, watchedMs: minutes(40) })), null)).toEqual({ videoId: 'one', positionMs: 0 })
  })
  it('has nowhere to go without videos, and nothing to resume after the last one', () => {
    expect(startingPoint([], null)).toBeNull()
    expect(resumePoint(videos, { videoId: 'three', positionMs: minutes(40) })).toBeNull()
  })
  it('keeps the place in a video of unknown length', () => {
    expect(resumePoint([{ id: 'one', durationMs: null }], { videoId: 'one', positionMs: 5000 })).toEqual({ videoId: 'one', positionMs: 5000 })
  })
})

describe('in progress, finished or only opened', () => {
  const item = (patch: Partial<WatchedItem>): WatchedItem => ({ durationMs: minutes(120), watchedMs: 0, place: null, resume: null, lastWatchedAt: null, ...patch })
  const at = (positionMs: number, number = 1, updatedAt = 1): Partial<WatchedItem> => ({ place: { positionMs, updatedAt }, resume: { positionMs, number } })
  it('counts how far in it was left, not only what was watched', () => {
    expect(watchStatus(item({}))).toBe('new')
    expect(watchStatus(item(at(5000)))).toBe('new')
    expect(watchStatus(item(at(minutes(32))))).toBe('started')
    expect(watchStatus(item(at(0, 2)))).toBe('started')
    expect(watchStatus(item({ watchedMs: minutes(3) }))).toBe('started')
  })
  it('is finished once nearly all was watched, or the last video ended', () => {
    expect(watchStatus(item({ ...at(minutes(5)), watchedMs: minutes(110) }))).toBe('finished')
    expect(watchStatus(item({ place: { positionMs: minutes(40), updatedAt: 1 }, resume: null }))).toBe('finished')
  })
  it('works from the place alone when Rolla on the computer is older', () => {
    expect(watchStatus({ durationMs: minutes(120), watchedMs: 0, place: { positionMs: minutes(5), updatedAt: 1 } })).toBe('started')
  })
  it('splits what was watched into what to carry on with and the rest, the latest first', () => {
    const started = item(at(minutes(5), 1, 10)), newer = item(at(minutes(9), 1, 30)), opened = item(at(0, 1, 40))
    const finished = item({ watchedMs: minutes(119), lastWatchedAt: 50 })
    expect(watchShelves([started, opened, item({}), newer, finished])).toEqual({ continuing: [newer, started], recent: [finished, opened] })
  })
})

describe('what a card to carry on with says', () => {
  it('says how much of the video is left', () => {
    expect(timeLeft(minutes(3), minutes(18))).toBe('15 min left')
    expect(timeLeft(minutes(5), minutes(70))).toBe('1 h 5 min left')
    expect(timeLeft(minutes(10), minutes(70))).toBe('1 h left')
    expect(timeLeft(minutes(18) - 20_000, minutes(18))).toBe('Under a minute left')
    expect(timeLeft(minutes(3), null)).toBeNull()
  })
  it('counts days by the calendar', () => {
    const now = new Date(2026, 11, 23, 9).getTime()
    const ago = (...date: [number, number, number, number]) => daysAgo(new Date(...date).getTime(), now)
    expect(ago(2026, 11, 23, 0)).toBe('Today')
    expect(ago(2026, 11, 22, 23)).toBe('Yesterday')
    expect(ago(2026, 11, 20, 12)).toBe('3 days ago')
    expect(ago(2026, 11, 2, 12)).toBe('3 weeks ago')
    expect(ago(2026, 8, 20, 12)).toBe('3 months ago')
    expect(ago(2024, 10, 1, 12)).toBe('2 years ago')
    expect(daysAgo(now + 60_000, now)).toBe('Today')
  })
})
