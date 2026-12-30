// The chart on the website has to hang together, and hold nothing the page may not.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { graphOf } from '../src/renderer/src/agent-chart/graph'
import { BEGINS_WITH, CHART, SHEET_BEGINS_WITH, stillOf } from '../src/site/double-guard-chart'

const page = readFileSync('site/index.html', 'utf8')

describe('the website’s chart', () => {
  it('is a chart whose actions all join positions or questions on it', () => {
    const ids = new Set([...CHART.states, ...CHART.junctions].map(({ id }) => id))
    for (const { from, to } of CHART.actions) expect(ids.has(from) && ids.has(to)).toBe(true)
  })
  it('is as large as the page says', () => {
    expect(page).toContain(`<span>${CHART.states.length} positions</span><span>${CHART.actions.length} actions</span>`)
  })
  it('begins with a position that has something from both players', () => {
    const { actions } = graphOf(CHART, { part: { of: 'around', id: BEGINS_WITH }, closed: true, turned: new Set(), loops: true })
    expect(new Set(actions.map(({ by }) => by))).toEqual(new Set(['you', 'they']))
  })
  it('has a still for every position', () => {
    for (const { id } of CHART.states) expect(existsSync(`site/${stillOf(id)}`), id).toBe(true)
  })
  it('has no clips, and nothing that is said in the videos', () => {
    const data = readFileSync('src/site/double-guard-chart.json', 'utf8')
    for (const field of ['introduced', 'shown', 'preview', 'notes', 'places']) expect(data).not.toContain(`"${field}"`)
    const drawn = graphOf(CHART, { part: { of: 'all' }, closed: false, turned: new Set(), loops: true })
    expect([...drawn.nodes, ...drawn.actions].filter(({ plays }) => plays)).toEqual([])
  })
})

describe('the printed sheet under it', () => {
  it('begins with a position of the chart above', () => {
    expect(CHART.states.map(({ id }) => id)).toContain(SHEET_BEGINS_WITH)
  })
  it('is on the page as it looks on the screen and on paper', () => {
    for (const picture of ['assets/sheet/print.webp', 'assets/sheet/screen.webp']) {
      expect(existsSync(`site/${picture}`)).toBe(true)
      expect(page).toContain(`src="${picture}"`)
    }
  })
})
