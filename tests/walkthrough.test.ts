import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { clicksIn, issueFor, limitProblems, planFor, walkthroughPage, walkthroughProblems, walkthroughSummary } from '../scripts/lib/walkthrough.mjs'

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

const lists = JSON.parse(readFileSync('scripts/install-walkthrough/expected.json', 'utf8'))
/** Everything someone meets today on a system, pressed once where there is something to press. */
const today = (system: string, from: string, leave: string[] = []) => {
  const waits = ['store-installer', 'model', 'frozen', 'installing', 'ready']
  return planFor(lists, { system, from }).steps.filter(item => !leave.includes(item.id)).map(item => ({ id: item.id, title: item.title, clicked: waits.includes(item.id) ? [] : ['OK'] }))
}

describe('planFor', () => {
  it('leaves out what the browser asks for an installer that is not public yet', () => {
    const plan = planFor(lists, { system: 'Windows 11 Enterprise', from: 'installer' })
    expect(plan.steps[0].id).toBe('smartscreen')
    expect(plan.limits).toEqual({ presses: 5, warnings: 2, frozenSeconds: 60 })
  })
  it('expects a warning only on the systems that always show it', () => {
    const optional = (system: string) => planFor(lists, { system, from: 'website' }).steps.find(item => item.id === 'smartscreen')?.optional
    expect(optional('Windows 11 Enterprise')).toBe(false)
    expect(optional('Windows Server 2025 Datacenter')).toBe(true)
  })
  it('has limits for every system, which the install of today just meets', () => {
    for (const [system, from] of [['Windows 11 Enterprise', 'store'], ['Windows 11 Enterprise', 'website'], ['Windows 11 Enterprise', 'installer'], ['macOS 26', 'website'], ['macOS 26', 'installer']]) {
      const plan = planFor(lists, { system, from }), seen = today(system, from)
      expect(walkthroughProblems(plan.steps, seen)).toEqual([])
      expect(limitProblems(plan, seen)).toEqual([])
      expect(clicksIn(seen)).toBe(plan.limits.presses)
    }
  })
  it('accepts an install without the problems we know of', () => {
    const plan = planFor(lists, { system: 'Windows 11 Enterprise', from: 'website' })
    expect(walkthroughProblems(plan.steps, today('Windows 11 Enterprise', 'website', ['model', 'frozen']))).toEqual([])
  })
})

describe('a fault that was fixed', () => {
  const problems = (version: string | null) => walkthroughProblems(planFor(lists, { system: 'Windows 11 Enterprise', from: 'website', version }).steps, today('Windows 11 Enterprise', 'website'))
  it('is allowed before the version that fixed it, and a problem when it comes back', () => {
    expect(problems('0.3.15.0')).toEqual([])
    for (const version of ['0.3.16', '0.3.16.0', '0.3.100', '0.10.0']) expect(problems(version).join(' ')).toContain('A black window downloads the speech model')
  })
})

describe('limitProblems', () => {
  it('reports more presses, more warnings and a window that hangs for longer', () => {
    const plan = planFor(lists, { system: 'macOS 26', from: 'website' })
    const seen = [...today('macOS 26', 'website'), { id: 'downloaded-app', title: 'Again', clicked: ['Open'] }]
    expect(limitProblems(plan, seen, 9)).toEqual([
      'It takes 8 presses to install Rolla, and the limit is 7.',
      'People get past 2 warnings, and the limit is 1.',
      'The installer stopped answering for 9 seconds, and the limit is 0.'
    ])
  })
})

describe('walkthroughSummary', () => {
  it('leads with what is wrong, and says what a first try saw', () => {
    const summary = walkthroughSummary([{ name: 'Windows 11', seen: [step('website', { clicked: ['Download'] })], problems: ['It stopped.'], faults: ['A black window.'], earlier: ['Edge hung.'], warnings: 0, frozenSeconds: 12 }])
    expect(summary).toContain('### ❌ Windows 11: 1 screens, 1 presses, 12 seconds frozen\n- **It stopped.**')
    expect(summary).toContain('Known problem, still there: A black window.')
    expect(summary).toContain('The first try went differently: Edge hung.')
  })
})

describe('issueFor', () => {
  const links = { run: 'https://run', pictures: 'https://pictures' }
  it('opens one issue, stays quiet about the same problems, and closes it when they are gone', () => {
    const created = issueFor(undefined, ['Windows 11: a new -- warning.'], links)
    expect(created).toMatchObject({ action: 'create' })
    expect(created.body).toContain('https://pictures')
    const open = { number: 7, body: created.body as string }
    expect(issueFor(open, ['Windows 11: a new -- warning.'], { run: 'https://later', pictures: 'https://later' })).toEqual({ action: 'none' })
    expect(issueFor(open, ['macOS 26: it stopped.'], links)).toMatchObject({ action: 'update', comment: expect.stringContaining('macOS 26: it stopped.') })
    expect(issueFor(open, [], links)).toMatchObject({ action: 'close' })
    expect(issueFor(undefined, [], links)).toEqual({ action: 'none' })
  })
})
