import { describe, expect, it } from 'vitest'
import { parseClips, parsePlace, parseTabs, resumePlace } from '../src/shared/watch-session'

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
