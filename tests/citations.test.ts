import { describe, expect, it } from 'vitest'
import { canonicalizeCitationLinks, consolidateCitations } from '../src/shared/citations'
import type { Citation } from '../src/shared/types'

const citation = (id: string, startMs: number, endMs: number): Citation => ({ id, kind: 'transcript', videoId: 'video-1', startMs, endMs, excerpt: id })

describe('citation consolidation', () => {
  it('merges contiguous subtitle fragments and aliases their links', () => {
    const result = consolidateCitations([citation('E1', 18_080, 22_840), citation('E2', 22_840, 25_600), citation('E3', 25_600, 29_640)])
    expect(result.citations).toHaveLength(1)
    expect(result.citations[0]).toMatchObject({ id: 'E1', startMs: 18_080, endMs: 29_640 })
    expect(canonicalizeCitationLinks('Claim [▶](citation:E1) [▶](citation:E2) [▶](citation:E3)', result.citationById)).toBe('Claim [▶](citation:E1)')
  })

  it('keeps separate passages separate', () => {
    const result = consolidateCitations([citation('E1', 0, 2_000), citation('E2', 20_000, 22_000)])
    expect(result.citations).toHaveLength(2)
  })
})
