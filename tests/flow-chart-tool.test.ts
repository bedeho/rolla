import { describe, expect, it } from 'vitest'
import { placeCharts, replaceChartMarkers } from '../src/main/flow-chart-tool'
import { chartPlace, chartPlacesIn, withChartsTold } from '../src/shared/agent-chart'

describe('a flow chart asked for in a conversation', () => {
  it('goes where the analyst put it, once', () => {
    expect(placeCharts('First.\n\n[chart:a]\n\nThen [chart:a] again.', new Set(['a']))).toBe('First.\n\n[chart:a]\n\nThen  again.')
  })
  it('goes last when the analyst forgot it, and one nobody asked for is left out', () => {
    expect(placeCharts('Words. [chart:made-up]', new Set(['a', 'b']))).toBe('Words.\n\n[chart:a]\n\n[chart:b]')
  })
  it('takes out a drawing the analyst wrote itself', () => {
    expect(placeCharts('Words.\n```mermaid\nflowchart TD\n a --> b\n```', new Set(['a']))).toBe('Words.\n\n[chart:a]')
  })
  it('is kept as a place that names its instructional, and is remembered in words', () => {
    const saved = replaceChartMarkers('Here: [chart:a] Enjoy.', () => chartPlace('i1'))
    expect(chartPlacesIn(saved)).toEqual(['i1'])
    const told = withChartsTold(saved, id => `Title ${id}`)
    expect(told).toContain('“Title i1”')
    expect(told).not.toContain('```')
  })
})
