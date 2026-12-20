import { describe, expect, it } from 'vitest'
import { newerSharedPlace, parseClips, parsePlace, parseTabs, resumePlace, samePlace } from '../src/shared/watch-session'

describe('open instructionals', () => {
  it('reads them back', () => {
    expect(parseTabs('{"tabs":["a","b"],"active":"b"}')).toEqual({ tabs: ['a', 'b'], active: 'b' })
  })

  it('falls back to the first tab, drops repeats and junk, and survives bad JSON', () => {
    expect(parseTabs('{"tabs":["a",3,"a","",null,"b"],"active":"gone"}')).toEqual({ tabs: ['a', 'b'], active: 'a' })
    expect(parseTabs('not json')).toEqual({ tabs: [], active: null })
    expect(parseTabs(null)).toEqual({ tabs: [], active: null })
  })
})

describe('clips of an instructional', () => {
  it('reads them back with the one in front', () => {
    expect(parseClips('{"clips":[{"videoId":"v1","positionMs":1000},{"videoId":"v2","positionMs":5000}],"active":1}'))
      .toEqual({ clips: [{ videoId: 'v1', positionMs: 1000 }, { videoId: 'v2', positionMs: 5000 }], active: 1 })
  })

  it('drops malformed clips and keeps the front one in range', () => {
    expect(parseClips('{"clips":[{"videoId":"v1","positionMs":-5},{"videoId":4},{"positionMs":"x"}],"active":7}'))
      .toEqual({ clips: [{ videoId: 'v1', positionMs: 0 }], active: 0 })
    expect(parseClips('{"clips":[]}')).toBeNull()
    expect(parseClips(undefined)).toBeNull()
  })

  it('reads a single place', () => {
    expect(parsePlace('{"videoId":"v1","positionMs":42}')).toEqual({ videoId: 'v1', positionMs: 42 })
    expect(parsePlace('{"videoId":"v1"}')).toBeNull()
  })

  it('reads when a place was saved, when it says', () => {
    expect(parsePlace('{"videoId":"v1","positionMs":42,"savedAt":1700000000000}')).toEqual({ videoId: 'v1', positionMs: 42, savedAt: 1_700_000_000_000 })
    expect(parsePlace('{"videoId":"v1","positionMs":42,"savedAt":"yesterday"}')).toEqual({ videoId: 'v1', positionMs: 42 })
  })
})

describe('picking up where a phone stopped', () => {
  const local = { videoId: 'v1', positionMs: 60_000, savedAt: 1000 }

  it('goes to the shared place when it was saved later and is somewhere else', () => {
    expect(newerSharedPlace(local, { videoId: 'v2', positionMs: 5000, updatedAt: 2000 })).toEqual({ videoId: 'v2', positionMs: 5000 })
    expect(newerSharedPlace(null, { videoId: 'v2', positionMs: 5000, updatedAt: 2000 })).toEqual({ videoId: 'v2', positionMs: 5000 })
    // Saved here before the time was kept: any shared place is newer.
    expect(newerSharedPlace({ videoId: 'v1', positionMs: 0 }, { videoId: 'v1', positionMs: 90_000, updatedAt: 1 })).toEqual({ videoId: 'v1', positionMs: 90_000 })
  })

  it('stays where this window left off when that is newer, or the same place', () => {
    expect(newerSharedPlace(local, { videoId: 'v2', positionMs: 5000, updatedAt: 1000 })).toBeNull()
    expect(newerSharedPlace(local, { videoId: 'v2', positionMs: 5000, updatedAt: 500 })).toBeNull()
    // This window's own place, as the database dated it a moment later.
    expect(newerSharedPlace(local, { videoId: 'v1', positionMs: 60_400, updatedAt: 1003 })).toBeNull()
    expect(newerSharedPlace(local, null)).toBeNull()
  })

  it('counts places under a second apart in one video as the same', () => {
    expect(samePlace({ videoId: 'v1', positionMs: 1000 }, { videoId: 'v1', positionMs: 1999 })).toBe(true)
    expect(samePlace({ videoId: 'v1', positionMs: 1000 }, { videoId: 'v1', positionMs: 2000 })).toBe(false)
    expect(samePlace({ videoId: 'v1', positionMs: 1000 }, { videoId: 'v2', positionMs: 1000 })).toBe(false)
    expect(samePlace(null, { videoId: 'v1', positionMs: 0 })).toBe(false)
  })
})

describe('resuming', () => {
  const videos = [
    { id: 'v1', durationMs: 600_000, availability: 'available' },
    { id: 'v2', durationMs: 600_000, availability: 'missing' },
    { id: 'v3', durationMs: 600_000, availability: 'available' },
  ]

  it('picks up where it was left', () => {
    expect(resumePlace({ videoId: 'v1', positionMs: 120_000 }, videos)).toEqual({ videoId: 'v1', positionMs: 120_000 })
  })

  it('moves on to the next video it can play when one was finished', () => {
    expect(resumePlace({ videoId: 'v1', positionMs: 590_000 }, videos)).toEqual({ videoId: 'v3', positionMs: 0 })
  })

  it('starts over when the whole instructional was finished, or the place no longer fits', () => {
    expect(resumePlace({ videoId: 'v3', positionMs: 599_000 }, videos)).toBeNull()
    expect(resumePlace({ videoId: 'v2', positionMs: 1_000 }, videos)).toBeNull()
    expect(resumePlace({ videoId: 'deleted', positionMs: 1_000 }, videos)).toBeNull()
    expect(resumePlace(null, videos)).toBeNull()
  })
})
