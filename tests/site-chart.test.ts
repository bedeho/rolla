// The chart on the website has to be as sound as the ones the app shows, and hold nothing the page may not.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DOUBLE_GUARD, DOUBLE_GUARD_SHEET, pictureOf } from '../src/site/double-guard'
import { chartFromSource, flowChartMermaid, flowFormat, systemsOf } from '../src/shared/flow-chart'
import { flowChartAnswer } from '../src/shared/flow-chart-answer'

const [chart] = DOUBLE_GUARD.charts

describe('the website’s chart', () => {
  it('is a chart of five systems and is read back from its drawing unchanged', () => {
    expect(flowFormat(chart).format).toBe('chart')
    expect(systemsOf(chart)).toHaveLength(5)
    const source = flowChartAnswer(DOUBLE_GUARD).text.match(/```mermaid\n([\s\S]*?)\n```/)![1]
    expect(flowChartMermaid(chartFromSource(source, chart.scope)!)).toBe(source)
  })
  it('has a still for every position', () => {
    for (const { clip } of chart.positions) {
      const at = DOUBLE_GUARD.clips[clip!]
      expect(existsSync(`site/${pictureOf(at.videoId, at.atMs)}`)).toBe(true)
    }
  })
  it('carries nothing that is said in the videos', () => {
    expect(Object.values(DOUBLE_GUARD.clips).every(clip => !clip.text)).toBe(true)
    expect(readFileSync('src/site/double-guard.json', 'utf8')).not.toContain('"text"')
  })
})

describe('the printed sheet under it', () => {
  it('is a chart of its own, all of it from the chart above', () => {
    expect(flowFormat(DOUBLE_GUARD_SHEET).format).toBe('chart')
    expect(DOUBLE_GUARD_SHEET.positions).toHaveLength(7)
    for (const position of DOUBLE_GUARD_SHEET.positions) expect(chart.positions).toContainEqual({ ...position, system: expect.any(String) })
    for (const move of DOUBLE_GUARD_SHEET.moves) expect(chart.moves).toContainEqual(move)
  })
  it('is on the page as it looks on the screen and on paper', () => {
    const page = readFileSync('site/index.html', 'utf8')
    for (const picture of ['assets/sheet/print.webp', 'assets/sheet/screen.webp']) {
      expect(existsSync(`site/${picture}`)).toBe(true)
      expect(page).toContain(`src="${picture}"`)
    }
  })
})
