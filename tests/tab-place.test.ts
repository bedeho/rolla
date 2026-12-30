import { describe, expect, it } from 'vitest'
import { clearTabPlace } from '../src/renderer/src/agent-chart/tab-place'

describe('keeping a system’s name clear of the arrows into it', () => {
  it('stays in its usual place while nothing is behind it', () => {
    expect(clearTabPlace(16, 900, 160, [])).toBe(16)
    expect(clearTabPlace(16, 900, 160, [[400, 400], [2, 2]])).toBe(16)
  })
  it('moves along to the first place that is clear', () => {
    expect(clearTabPlace(16, 900, 160, [[60, 60], [130, 130]])).toBe(138)
    // Too little room between the first two arrows.
    expect(clearTabPlace(16.3, 900, 160, [[60.7, 60.7], [180.1, 180.1]])).toBeCloseTo(188.1)
  })
  it('hides as few arrows as it can where the whole edge is taken', () => {
    expect(clearTabPlace(16, 320, 160, [[40, 40], [90, 90], [250, 250]])).toBe(48)
  })
})
