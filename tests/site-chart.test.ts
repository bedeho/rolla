// The chart on the website has to hang together, and hold nothing the page may not.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DOUBLE_GUARD, DOUBLE_GUARD_SHEET, pictureOf } from '../src/site/double-guard'
import { systemsOf } from '../src/site/drawing/flow-chart'

const { chart } = DOUBLE_GUARD

describe('the website’s chart', () => {
  it('is a chart of five systems whose moves all join positions on it', () => {
    expect(systemsOf(chart)).toHaveLength(5)
    const ids = new Set(chart.positions.map(({ id }) => id))
    for (const { from, to } of chart.moves) expect(ids.has(from) && ids.has(to)).toBe(true)
  })
  it('has a still for every position', () => {
    for (const { clip } of chart.positions) {
      const at = DOUBLE_GUARD.clips[clip!]
      expect(existsSync(`site/${pictureOf(at.videoId, at.atMs)}`)).toBe(true)
    }
  })
  it('carries nothing that is said in the videos', () => {
    expect(readFileSync('src/site/double-guard.json', 'utf8')).not.toContain('"text"')
  })
})

describe('the printed sheet under it', () => {
  it('is a chart of its own, all of it from the chart above', () => {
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
