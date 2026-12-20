import { describe, expect, it } from 'vitest'
import { addWatchRange, chapterEnds, parseWatchRanges, rangeCoverage, VIEWED_SHARE, watchedPercent, watchedTotal } from '../src/shared/watch-ranges'

describe('adding watched stretches', () => {
  it('merges overlapping and nearly touching stretches', () => {
    let ranges = addWatchRange([], 0, 10_000)
    ranges = addWatchRange(ranges, 5_000, 20_000)
    ranges = addWatchRange(ranges, 21_500, 30_000)
    expect(ranges).toEqual([[0, 30_000]])
  })

  it('keeps separate stretches apart and in order', () => {
    let ranges = addWatchRange([], 60_000, 70_000)
    ranges = addWatchRange(ranges, 0, 10_000)
    expect(ranges).toEqual([[0, 10_000], [60_000, 70_000]])
  })

  it('counts watching the same part twice once', () => {
    let ranges = addWatchRange([], 0, 10_000)
    ranges = addWatchRange(ranges, 2_000, 8_000)
    expect(watchedTotal(ranges)).toBe(10_000)
  })

  it('ignores slivers and backwards stretches are turned around', () => {
    expect(addWatchRange([], 1_000, 1_200)).toEqual([])
    expect(addWatchRange([], 9_000, 4_000)).toEqual([[4_000, 9_000]])
  })

  it('does not change the ranges it was given', () => {
    const ranges: Array<[number, number]> = [[0, 1_000]]
    addWatchRange(ranges, 500, 5_000)
    expect(ranges).toEqual([[0, 1_000]])
  })
})

describe('totals', () => {
  it('caps at the duration', () => {
    expect(watchedTotal([[0, 10_000], [50_000, 70_000]], 60_000)).toBe(20_000)
  })

  it('reads stored ranges, dropping anything malformed', () => {
    expect(parseWatchRanges('[[0,1000],[5,"x"],[9,3],[2000,3000]]')).toEqual([[0, 1000], [2000, 3000]])
    expect(parseWatchRanges('nonsense')).toEqual([])
    expect(parseWatchRanges(null)).toEqual([])
  })
})

describe('share of an instructional watched', () => {
  const videos = [{ id: 'a', durationMs: 60_000 }, { id: 'b', durationMs: 40_000 }, { id: 'c', durationMs: null }]

  it('is the watched time over the total length', () => {
    expect(watchedPercent(videos, { a: 30_000, b: 20_000 })).toBe(50)
  })

  it('shows any watching as at least 1% and only nearly all as 100%', () => {
    expect(watchedPercent(videos, {})).toBe(0)
    expect(watchedPercent(videos, { a: 100 })).toBe(1)
    expect(watchedPercent(videos, { a: 60_000, b: 39_000 })).toBe(99)
    expect(watchedPercent(videos, { a: 60_000, b: 39_600 })).toBe(100)
  })

  it('never counts more of a video than its length', () => {
    expect(watchedPercent(videos, { a: 600_000 })).toBe(60)
  })
})

describe('chapters viewed', () => {
  it('measures how much of a chapter the watched ranges cover', () => {
    expect(rangeCoverage([[0, 5_000], [8_000, 20_000]], 0, 10_000)).toBe(0.7)
    expect(rangeCoverage([[0, 60_000]], 10_000, 20_000)).toBe(1)
    expect(rangeCoverage([], 0, 10_000)).toBe(0)
    expect(rangeCoverage([[0, 10_000]], 10_000, 10_000)).toBe(0)
    expect(rangeCoverage([[0, 8_000]], 0, 10_000)).toBeGreaterThanOrEqual(VIEWED_SHARE)
  })

  it('ends each chapter at the next one, and the last at the end of the video', () => {
    expect(chapterEnds([0, 30_000, 90_000], 120_000)).toEqual([30_000, 90_000, 120_000])
    expect(chapterEnds([0, 30_000], null)).toEqual([30_000, null])
    expect(chapterEnds([], 120_000)).toEqual([])
    // Two lists can start a chapter at the same time; each runs to the next later start.
    expect(chapterEnds([0, 0, 30_000], 60_000)).toEqual([30_000, 30_000, 60_000])
  })
})
