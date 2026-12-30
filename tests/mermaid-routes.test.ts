import { describe, expect, it } from 'vitest'
import { clearTabPlace } from '../src/renderer/src/agent-chart/tab-place'
import { routeBetween } from '../src/site/drawing/mermaid-routes'

const box = (left: number, top: number, width = 200, height = 100) => ({ left, top, right: left + width, bottom: top + height })

describe('leading an arrow around its neighbours', () => {
  it('crosses over below a taller state beside the one it leaves', () => {
    const route = routeBetween(box(0, 0), box(600, 200), [box(300, -20, 200, 150)])
    // Down past the neighbour's foot (130), across in the strip above the target (200).
    expect(route).toBe('M172,100L172,130C172,165 628,165 628,200')
  })
  it('crosses over above a state beside the one it goes to', () => {
    expect(routeBetween(box(0, 0), box(600, 200), [box(300, 170)])).toBe('M172,100C172,135 628,135 628,170L628,200')
  })
  it('gives up when nothing between the rows is clear, or the two stand side by side', () => {
    expect(routeBetween(box(0, 0), box(600, 200), [box(300, 50, 200, 145)])).toBeNull()
    expect(routeBetween(box(0, 0), box(600, 50), [])).toBeNull()
  })
  it('stops short of the target to leave room for the arrow head', () => {
    expect(routeBetween(box(0, 0), box(0, 200), [], 4)).toBe('M100,100C100,150 100,150 100,196')
  })

  it('leads an arrow back up from the top of its state to the bottom of a higher one', () => {
    const upper = { left: 0, right: 100, top: 0, bottom: 50 }; const lower = { left: 300, right: 400, top: 200, bottom: 250 }
    expect(routeBetween(lower, upper, [], 4)).toBe('M328,200C328,125 72,125 72,54')
    // Something beside the higher state: cross under it, then go up.
    expect(routeBetween(lower, upper, [{ left: 120, right: 280, top: 20, bottom: 90 }], 4)).toBe('M328,200C328,145 72,145 72,90L72,54')
    expect(routeBetween(lower, { ...upper, bottom: 220 }, [])).toBeNull()
  })
})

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
