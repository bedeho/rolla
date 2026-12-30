import { describe, expect, it } from 'vitest'
import { beforeFullScreen, type ChartView, lastSeen } from '../src/site/drawing/chart-views'

const view = (inside: string | null, more: Partial<ChartView> = {}): ChartView => ({ inside, spread: false, full: true, zoom: 1, pan: { x: 0, y: 0 }, top: 0, left: 0, ...more })

describe('the views of a chart someone came through', () => {
  it('finds the latest time a system was on show', () => {
    expect(lastSeen([view(null, { full: false }), view(null), view('a'), view(null)], null, true)).toBe(3)
    expect(lastSeen([view(null), view('a')], 'b', true)).toBe(-1)
  })
  it('does not go back past where full screen was opened', () => {
    expect(lastSeen([view(null, { full: false }), view('a')], null, true)).toBe(-1)
  })
  it('does not take every system open for the whole chart', () => {
    expect(lastSeen([view(null, { spread: true })], null, true)).toBe(-1)
  })
  it('forgets what was seen full-screen when that is closed', () => {
    const inline = view(null, { full: false })
    expect(beforeFullScreen([inline, view('a', { full: false }), view('a'), view(null)])).toEqual([inline])
    expect(beforeFullScreen([])).toEqual([])
    expect(beforeFullScreen([view('a')])).toEqual([])
  })
})
