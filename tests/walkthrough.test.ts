import { describe, expect, it } from 'vitest'
import { clicksIn, walkthroughPage, walkthroughProblems } from '../scripts/lib/walkthrough.mjs'

const expected = [
  { id: 'website', title: 'The website' },
  { id: 'smartscreen', title: 'Windows protected your PC', optional: true },
  { id: 'licence', title: 'The licence' },
  { id: 'app', title: 'Rolla opens' }
]
const step = (id: string, extra = {}) => ({ id, title: expected.find(item => item.id === id)?.title ?? id, picture: `${id}.png`, ...extra })

describe('walkthroughProblems', () => {
  it('accepts the expected steps, with or without the optional ones', () => {
    expect(walkthroughProblems(expected, ['website', 'smartscreen', 'licence', 'app'].map(id => step(id)))).toEqual([])
    expect(walkthroughProblems(expected, ['website', 'licence', 'app'].map(id => step(id)))).toEqual([])
  })
  it('reports a window nobody expected, even when Rolla still installs', () => {
    const problems = walkthroughProblems(expected, [step('website'), step('unknown', { window: 'Smart App Control' }), step('licence'), step('app')])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('Smart App Control')
  })
  it('reports a step that never came', () => {
    expect(walkthroughProblems(expected, [step('website'), step('app')])).toEqual(['Missing step: "The licence" never appeared.'])
  })
  it('says where an install stopped, without listing every step after it', () => {
    expect(walkthroughProblems(expected, [step('website'), step('stuck')], 'nothing opened after the download.')).toEqual(['The install stopped: nothing opened after the download.'])
  })
  it('reports steps in another order', () => {
    expect(walkthroughProblems(expected, [step('licence'), step('website'), step('app')])[0]).toContain('came later than it should')
  })
})

describe('walkthroughPage', () => {
  it('shows each picture with what was clicked, and escapes window names', () => {
    const seen = [step('website', { clicked: ['Download for Windows'] }), step('unknown', { title: '<b>Odd</b>', clicked: ['More info', 'Run anyway'] })]
    const page = walkthroughPage([{ name: 'Windows', seen, problems: ['New step'] }], { version: '1.2.3', date: '2026-12-24' })
    expect(clicksIn(seen)).toBe(3)
    expect(page).toContain('src="website.png"')
    expect(page).toContain('→ More info, then Run anyway')
    expect(page).not.toContain('<b>Odd</b>')
  })
})
