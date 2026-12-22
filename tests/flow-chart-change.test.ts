// Changing a chart the way its reader asks, with the model played by canned answers.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ChartChanges, chartInText, clipsOf } from '../src/main/chart-changes'
import { AppDatabase } from '../src/main/database'
import { changeFlowChart, ChangeRefused } from '../src/main/flow-chart-changer'
import type { ChartStage, TeachingUnit } from '../src/main/flow-chart-maker'
import { chartFromSource, checkFlowCharts, flowChartMermaid, foldSystems, YOURS_MARK } from '../src/shared/flow-chart'
import { flowChartAnswer } from '../src/shared/flow-chart-answer'
import { applyChartEdits, chartEditsSchema, chartInWords, type ChangeLine } from '../src/shared/flow-chart-change'
import { CHANGES, X_GUARD } from './fixtures/x-guard'
import { removeTemp } from './helpers/temp'

const [chart] = X_GUARD.charts
const answer = flowChartAnswer(X_GUARD)
const source = answer.text.match(/```mermaid\n([\s\S]*?)\n```/)![1]
const ref = (id: string) => `P${chart.positions.findIndex(position => position.id === id) + 1}`
const moveNo = (from: string, to: string) => `M${chart.moves.findIndex(move => move.from === from && move.to === to) + 1}`
const edits = (value: object) => chartEditsSchema.parse(value)
const lines: ChangeLine[] = [1, 2, 3].map(number => ({ clip: `new${number}`, videoId: 'volume-1', atMs: number * 1000, endMs: number * 1000 + 900, text: `Line ${number}`, chapter: 'Getting underneath' }))
const named = (from: typeof chart, name: string) => from.positions.find(position => position.name === name)

describe('a chart read back from its drawing', () => {
  it('is the same chart, but for which passage teaches each move', () => {
    const back = chartFromSource(source, chart.scope)!
    const { moves, ...rest } = chart
    expect(back).toEqual({ ...rest, moves: moves.map(move => { const read = { ...move }; delete read.source; return read }) })
    expect(flowChartMermaid(back)).toBe(source)
  })
  it('keeps what the reader added and asked for', () => {
    const { chart: changed } = applyChartEdits(chart, edits({ positions: [{ id: 'a', name: 'Knee shield', system: 'Getting underneath', start: true }], moves: [{ from: 'a', to: ref('e2'), by: 'opponent', does: 'Stand up' }] }), [])
    const kept = { ...changed, changes: ['Add my knee shield'] }
    const back = chartFromSource(flowChartMermaid(kept), chart.scope)!
    expect(flowChartMermaid(back)).toBe(flowChartMermaid(kept))
    expect(back.changes).toEqual(['Add my knee shield']); expect(named(back, 'Knee shield')).toMatchObject({ yours: true, start: true })
  })
  it('is nothing for a diagram that was not made from one', () => {
    expect(chartFromSource('flowchart TD\n  a["Guard"] --> b["Mount"]', '')).toBeNull()
  })
})

describe('changing a chart', () => {
  it('marks what came from the reader and not what came from the transcript', () => {
    const { chart: changed, problems, used, touched } = applyChartEdits(chart, edits({
      positions: [{ id: 'a', name: 'Knee shield, your knee across their chest', line: null, system: 'getting underneath', start: true }, { id: 'b', name: 'Your knee is pushed down', line: 2, system: 'Getting underneath' }],
      moves: [{ from: 'a', to: 'b', by: 'opponent', does: 'push your knee down', line: null }, { from: 'b', to: ref('e3'), by: 'you', does: 'Sit up into the underhook', line: 3 }],
    }), lines)
    expect(problems).toEqual([])
    expect(named(changed, 'Knee shield, your knee across their chest')).toMatchObject({ yours: true, system: 'Getting underneath', start: true })
    expect(named(changed, 'Your knee is pushed down')).toMatchObject({ clip: 'new2' }); expect(named(changed, 'Your knee is pushed down')!.yours).toBeUndefined()
    expect(changed.moves.slice(-2).map(move => [move.action, move.yours ?? false])).toEqual([['Push your knee down', true], ['Sit up into the underhook', false]])
    expect(used.map(line => line.clip)).toEqual(['new2']); expect(touched).toEqual(['added1', 'added2', 'e3'])
    const drawn = flowChartMermaid(changed)
    expect(drawn).toContain(`${YOURS_MARK}Knee shield`); expect(drawn).toContain(`"Opponent: ${YOURS_MARK}Push your knee down"`)
    expect(foldSystems(drawn, new Set())).toMatch(/Getting underneath.*9 positions · 1 yours/)
  })
  it('takes away what only the removed part led to, and says there where the rest went', () => {
    const { chart: changed, problems } = applyChartEdits(chart, edits({ remove: [ref('t1')] }), [])
    expect(problems).toEqual([])
    expect(changed.positions.some(position => position.system === 'Tilt to the side')).toBe(false)
    expect(changed.layers).toEqual([{ system: 'Technical stand-up', inside: 'X guard' }])
    const cut = applyChartEdits(chart, edits({ remove: chart.positions.filter(position => position.system === 'Coming up on top').map(position => ref(position.id)) }), []).chart
    expect(cut.positions.find(position => position.id === 's6')!.ending).toEqual({ kind: 'cut' })
    expect(flowChartMermaid(cut)).toContain('The rest is left out')
  })
  it('works out where a second move of yours leaves no rule, and where one is no longer needed', () => {
    const more = applyChartEdits(chart, edits({ moves: [{ from: ref('x2'), to: ref('b2'), by: 'you', does: 'Stand up behind them' }] }), [])
    expect(more.problems).toEqual([]); expect(more.chart.positions.find(position => position.id === 'x2')!.noRule).toEqual({})
    const less = applyChartEdits(chart, edits({ remove: [moveNo('u3', 'o3')] }), [])
    expect(less.chart.positions.find(position => position.id === 'u3')!.noRule).toBeUndefined()
  })
  it('refuses what would leave the chart unsound, in words the model can act on', () => {
    const wrong = (value: object) => applyChartEdits(chart, edits(value), lines).problems.join(' ')
    expect(wrong({})).toContain('Nothing was changed')
    expect(wrong({ positions: [{ id: 'a', name: 'Knee shield' }] })).toContain('No path from the start reaches “Knee shield”')
    expect(wrong({ positions: [{ id: 'a', name: 'Knee shield', start: true }] })).toContain('never connected')
    expect(wrong({ moves: [{ from: ref('x2'), to: 'z', by: 'you', does: 'Roll' }] })).toContain('not on the chart: z')
    expect(wrong({ moves: [{ from: ref('x2'), to: ref('b2'), by: 'opponent', does: 'Rolls if you wait' }] })).toContain('hides a condition')
  })
  it('gives the model every position, system and move by number', () => {
    const words = chartInWords(chart)
    expect(words).toContain('## System: Technical stand-up (inside X guard)'); expect(words).toContain('P1: Seated butterfly guard, they kneel in front of you (start)')
    expect(words.match(/^M\d+: /gm)).toHaveLength(chart.moves.length)
  })
})

const units: TeachingUnit[] = [
  { title: 'Knee shield', video: 'Volume 1', chapter: true, lines: [{ videoId: 'volume-1', startMs: 5_000, endMs: 6_000, text: 'From the knee shield, push off.' }] },
  { title: 'Stories', video: 'Volume 1', chapter: true, lines: [{ videoId: 'volume-1', startMs: 9_000, endMs: 9_500, text: 'Nothing here.' }] },
]
const ADD = { positions: [{ id: 'a', name: 'Knee shield', line: 1, system: 'Getting underneath', start: true }], moves: [{ from: 'a', to: ref('e2'), by: 'opponent', does: 'Stand up', line: null }], did: 'Added the knee shield.' }
const model = (replies: Partial<Record<ChartStage, object[]>>, asked: Array<{ stage: ChartStage; system: string; prompt: string }> = []) => async (request: { stage: ChartStage; system: string; prompt: string }) => { asked.push(request); return JSON.stringify(replies[request.stage]!.shift()) }
const request = { chart, clips: X_GUARD.clips, request: 'Add the knee shield', inside: 'X guard', units, prefix: 'c' }

describe('asking the model for a change', () => {
  it('reads only the chapters the change needs, and has its mistakes put right', async () => {
    const asked: Array<{ stage: ChartStage; system: string; prompt: string }> = []
    const result = await changeFlowChart({ ...request, ask: model({ find: [{ chapters: [1] }], change: [{ remove: ['P99'] }, ADD] }, asked) })
    expect(asked.map(item => item.stage)).toEqual(['find', 'change', 'change'])
    expect(asked[1].prompt).toContain('They are looking at the system “X guard”.'); expect(asked[1].prompt).toContain('1: From the knee shield, push off.'); expect(asked[1].prompt).not.toContain('Nothing here.')
    expect(asked[2].prompt).toContain('There is no P99 to remove.')
    expect(result).toMatchObject({ did: 'Added the knee shield.', system: 'Getting underneath', touched: ['added1', 'e2'], clips: { c1: { videoId: 'volume-1', atMs: 5_000, chapter: 'Knee shield' } } })
    expect(result.chart.changes).toEqual(['Add the knee shield'])
    // The credit server only lets through what begins the way the app's own requests do.
    for (const { system } of asked) expect(system.startsWith('You turn Brazilian jiu-jitsu teaching into flow-chart data for Rolla.')).toBe(true)
  })
  it('says why when it can’t be done, and gives up without changing anything', async () => {
    await expect(changeFlowChart({ ...request, ask: model({ find: [{ chapters: [] }], change: [{ cannot: 'Leg locks are not taught here.' }] }) })).rejects.toThrow('Leg locks are not taught here.')
    await expect(changeFlowChart({ ...request, ask: model({ find: [{ chapters: [] }], change: [{}, {}, {}] }) })).rejects.toBeInstanceOf(ChangeRefused)
  })
})

describe('a changed chart in an answer', () => {
  it('replaces the chart there, keeps the words around it, and can be taken back step by step', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-change-'))
    const db = new AppDatabase(join(root, 'library.sqlite'))
    try {
      const session = db.createSession('Charts')
      const text = `Here it is.\n\n${answer.text}\n\nAnd a last word.`
      const message = db.addMessage(session.id, 'assistant', text, answer.citations)
      const owner = { kind: 'message' as const, id: message.id }
      let reply = 0
      const changes = new ChartChanges(db, { change: options => changeFlowChart({ ...options, units, ask: model({ find: [{ chapters: [1] }], change: [reply++ ? { rename: [{ position: ref('e1'), name: 'Butterfly guard' }], did: 'Renamed it.' } : ADD] }) }) })
      const statuses: string[] = []
      const update = await changes.change(owner, 0, 'Add the knee shield', null, status => statuses.push(status))
      expect(statuses).toEqual(['Finding what to read', 'Changing the chart'])
      const saved = db.messages(session.id)[0]
      expect(saved.text).toBe(update.text); expect(saved.text.startsWith('Here it is.')).toBe(true); expect(saved.text.endsWith('And a last word.')).toBe(true)
      const now = chartInText(saved.text, 0)!.chart
      const added = named(now, 'Knee shield')!
      expect(clipsOf(saved.citations)[added.clip!]).toMatchObject({ videoId: 'volume-1', atMs: 5_000 })
      const passages = new Map(saved.citations.map(citation => [citation.id!, { videoId: citation.videoId, startMs: citation.startMs, endMs: citation.endMs }]))
      expect(checkFlowCharts({ charts: [{ ...now, moves: now.moves.map(move => ({ ...move, source: added.clip })) }], leftOut: [] }, { passages, chapters: [] })).toEqual([])

      await changes.change(owner, 0, 'Call it butterfly guard', null)
      expect(named(chartInText(db.message(message.id)!.text, 0)!.chart, 'Butterfly guard')).toBeDefined()
      expect(changes.undo(owner, 0).text).toBe(update.text)
      expect(changes.undo(owner, 0).text).toBe(text)
      expect(() => changes.undo(owner, 0)).toThrow('There is no change to take back.')
    } finally { db.close(); removeTemp(root) }
  })
})

describe('the changes offered on the website', () => {
  it('each fit the chart, alone and one after another', () => {
    for (const order of [[0], [1], [2], [0, 1, 2], [2, 1, 0]]) {
      let now = chart
      for (const index of order) { const result = applyChartEdits(now, edits(CHANGES[index].edits(now)), []); expect(result.problems).toEqual([]); now = result.chart }
    }
  })
})
