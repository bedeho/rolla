import { describe, expect, it } from 'vitest'
import { checkFlowCharts, flowChartMermaid, flowChartSetSchema, flowFormat, foldSystems, insideSystem, MAX_POSITIONS, systemPath, systemsIn, systemsOf, type Chapter, type FlowChart, type FlowMove, type FlowPosition, type Passage } from '../src/shared/flow-chart'
import doubleGuard from './fixtures/double-guard-chart.json'
import { addFlowchartStartMarker, splitActorTransitionLabels } from '../src/shared/mermaid'

const position = (id: string, more: Partial<FlowPosition> = {}): FlowPosition => ({ id, name: `Position ${id}`, clip: `P${id}`, ...more })
const move = (from: string, to: string, more: Partial<FlowMove> = {}): FlowMove => ({ from, to, actor: 'you', action: `Go ${from} to ${to}`, source: `M${from}${to}`, ...more })
const theirs = { actor: 'opponent' as const }
const finish = { ending: { kind: 'finish' as const } }

/** Guard: sweep, unless they posture down, which has an answer of its own. */
const sound = (): FlowChart => ({
  title: 'Guard', scope: 'You are on the bottom.',
  positions: [position('a', { start: true }), position('b', finish), position('c'), position('d', { ending: { kind: 'untaught' } })],
  moves: [move('a', 'b'), move('a', 'c', theirs), move('c', 'd')],
})
const evidence = (charts: FlowChart[], chapters: Chapter[] = []) => ({
  passages: new Map<string, Passage>(charts.flatMap(chart => [...chart.positions.map(item => item.clip), ...chart.moves.map(item => item.source)]).flatMap(key => key ?? []).map(key => [key, { videoId: 'v', startMs: 0, endMs: 1000 }])),
  chapters,
})
const problems = (chart: FlowChart, more: FlowChart[] = []) => checkFlowCharts({ charts: [chart, ...more], leftOut: [] }, evidence([chart, ...more])).map(problem => `${problem.test}: ${problem.message}`)
const formats = (chart: FlowChart) => flowFormat(chart).format

describe('flow chart checks', () => {
  it('passes a sound chart', () => {
    expect(problems(sound())).toEqual([])
    expect(flowChartSetSchema.safeParse({ charts: [sound()] }).success).toBe(true)
  })

  it('allows one move of yours from a position, unless it says no rule is taught', () => {
    const chart = sound(); chart.moves.push(move('a', 'd'))
    expect(problems(chart)).toEqual([expect.stringContaining('unambiguous: From “Position a” you have 2 moves (“Go a to b”, “Go a to d”)')])
    chart.positions[0].noRule = {}
    expect(problems(chart)).toEqual([])
    chart.positions[2].noRule = { prefers: 'the sweep' }
    expect(problems(chart)).toEqual([expect.stringContaining('“Position c” says no rule is taught, but there is nothing to choose between')])
  })

  it('has no place for a condition or an order, not even inside the words of a move', () => {
    for (const extra of [{ when: 'they post a hand' }, { choice: 1 }, { free: true }]) {
      const chart = sound(); Object.assign(chart.moves[0], extra)
      expect(flowChartSetSchema.safeParse({ charts: [chart] }).success).toBe(false)
    }
    const chart = sound(); chart.moves[0].action = 'Sweep if they post a hand'
    expect(problems(chart)).toEqual([expect.stringContaining('hides a condition')])
  })

  it('rejects one opponent move that leads to two places', () => {
    const chart = sound(); chart.moves[1].action = 'Stands up'; chart.moves.push(move('a', 'd', { ...theirs, action: 'stands up' }))
    expect(problems(chart)).toEqual([expect.stringContaining('leads to two places')])
  })

  it('rejects thinking as a move and a question as a position', () => {
    const chart = sound(); chart.moves[2].action = 'Assess the grip'; chart.positions[3].name = 'Opponent response'
    expect(problems(chart)).toEqual([expect.stringContaining('is a question, not a position'), expect.stringContaining('is not a move')])
  })

  it('needs every path to end for a stated reason and every position to be reached', () => {
    const chart = sound(); delete chart.positions[1].ending; chart.positions.push(position('e', finish))
    expect(problems(chart)).toEqual([expect.stringContaining('has no move out'), expect.stringContaining('No path from the start reaches “Position e”')])
    const again = sound(); again.positions[0].ending = { kind: 'finish' }
    expect(problems(again)).toEqual([expect.stringContaining('marked as an ending but has moves out')])
    const lost = sound(); delete lost.positions[0].start
    expect(problems(lost)).toEqual([expect.stringContaining('No position is marked as the start')])
  })

  it('accepts a loop back to an earlier position', () => {
    const chart = sound(); delete chart.positions[3].ending; chart.moves.push(move('d', 'a'))
    expect(problems(chart)).toEqual([])
  })

  it('rejects two charts that share a position, because they are one chart', () => {
    const next: FlowChart = { title: 'Top', scope: 'You are on top.', positions: [position('x', { start: true, name: 'Position b' }), position('y', finish)], moves: [move('x', 'y')] }
    expect(problems(sound(), [next])).toEqual([expect.stringContaining('is on “Guard” too, so the two are one chart')])
    next.positions[0].name = 'Position x'
    expect(problems(sound(), [next])).toEqual([])
  })

  it('needs a passage behind every position and move, and a clip of its own for each position', () => {
    const chart = sound(); const known = evidence([chart])
    known.passages.delete('Pb'); known.passages.delete('Mac'); chart.positions[3].clip = 'Pa'
    const found = checkFlowCharts({ charts: [chart], leftOut: [] }, known)
    expect(found.map(problem => problem.test)).toEqual(['sourced', 'sourced', 'sourced'])
  })

  it('needs every chapter charted or left out', () => {
    const chart = sound(); const chapters = [{ videoId: 'v', title: 'Sweep', startMs: 0, endMs: 5000 }, { videoId: 'v', title: 'Theory', startMs: 5000, endMs: 9000 }]
    expect(checkFlowCharts({ charts: [chart], leftOut: [] }, evidence([chart], chapters)).map(problem => problem.message)).toEqual(['The chapter “Theory” is on no chart and not listed as left out.'])
    expect(checkFlowCharts({ charts: [chart], leftOut: [{ chapter: 'Theory', why: 'A concept.' }] }, evidence([chart], chapters))).toEqual([])
  })

  it('refuses text that would break the drawing', () => {
    const chart = sound(); chart.moves[0].action = 'Go "over" | under'
    expect(flowChartSetSchema.safeParse({ charts: [chart] }).success).toBe(false)
  })
})

describe('flow chart format', () => {
  it('draws a chart when what the opponent does decides what you do', () => {
    expect(formats(sound())).toBe('chart')
  })
  it('gives steps for one path, and a list for options nothing separates', () => {
    const chart = sound(); chart.moves = [move('a', 'b'), move('b', 'c'), move('c', 'd')]
    expect(formats(chart)).toBe('steps')
    chart.moves = [move('a', 'b'), move('a', 'c'), move('a', 'd')]; chart.positions[0].noRule = {}
    expect(formats(chart)).toBe('list')
  })
  it('gives none without moves, and splits unconnected charts and oversized parts', () => {
    const chart = sound(); chart.moves = []
    expect(formats(chart)).toBe('none')
    chart.moves = [move('a', 'b')]
    expect(formats(chart)).toBe('split')
    const large = sound()
    for (let index = 0; index < MAX_POSITIONS; index++) { large.positions.push(position(`n${index}`, finish)); large.moves.push(move('a', `n${index}`, { ...theirs, action: `Case ${index}` })) }
    expect(formats(large)).toBe('split')
    large.positions.slice(4).forEach(item => { item.system = 'Cases' })
    expect(formats(large)).toBe('chart')
  })
})

/** Two systems: S holds a and c, T holds b and d. Two of your moves go from S to T, and one of theirs. */
const divided = (): FlowChart => {
  const chart = sound()
  chart.positions.forEach((item, index) => { item.system = index % 2 ? 'Top' : 'Guard' })
  chart.moves.push(move('c', 'b', theirs))
  return chart
}

describe('flow chart drawing source', () => {
  it('writes positions, what stands on their foot, systems and moves', () => {
    const chart = sound(); chart.positions[1].system = 'Sweeps'; chart.positions[2].noRule = { prefers: 'the sweep' }; chart.positions[0].noRule = {}
    const source = flowChartMermaid(chart)
    expect(source).toContain('a["\u2063Position a [▶](citation:Pa)<br/>\u2062No rule taught for choosing"]')
    expect(source).toContain('b["Position b [▶](citation:Pb)<br/>\u2062Finish"]')
    expect(source).toContain('\u2062No rule, prefers the sweep"]')
    expect(source).toContain('subgraph rollaSystem0["Sweeps"]')
    expect(addFlowchartStartMarker(source)).toBe(source)
    expect(splitActorTransitionLabels(source)).toContain('|"You WW<br/>Go a to b"|')
    expect(splitActorTransitionLabels(source)).toContain('|"Opponent WW<br/>Go a to c"|')
  })

  it('folds each closed system into one card, joined by the moves that cross its edge', () => {
    const chart = divided(); const source = flowChartMermaid(chart)
    expect(systemsIn(source)).toEqual([{ id: 'rollaSystem0', title: 'Guard', parent: null }, { id: 'rollaSystem1', title: 'Top', parent: null }])
    const folded = foldSystems(source, new Set())
    expect(folded.split('\n')).toEqual([
      'flowchart TD', '  %% title: Guard',
      '  rollaSystem0["\u2063\u2061Guard [▶](citation:Pa) [▶](citation:Pc)<br/>2 positions"]',
      '  rollaSystem1["\u2061Top [▶](citation:Pb) [▶](citation:Pd)<br/>2 positions · 1 finish"]',
      '  rollaSystem0 -->|"You: • Go a to b<br/>• Go c to d"| rollaSystem1',
      '  rollaSystem0 -->|"Opponent: Go c to b"| rollaSystem1',
    ])
  })

  it('joins an open system to a folded one at the exact position', () => {
    const chart = divided(); chart.positions[0].noRule = {}
    const source = flowChartMermaid(chart)
    const half = foldSystems(source, new Set(['rollaSystem1']))
    expect(half).toContain('subgraph rollaSystem1["Top"]')
    expect(half).toContain('<br/>\u2062No rule for 1 choice"]')
    expect(half).toContain('rollaSystem0 -->|"You: Go a to b"| b')
    expect(half).toContain('rollaSystem0 -->|"You: Go c to d"| d')
    expect(half).not.toContain('Go a to c')
    expect(foldSystems(source, new Set(['rollaSystem0', 'rollaSystem1']))).toBe(source)
  })

  it('goes inside a system, with only what its moves lead to around it', () => {
    const chart = divided(); chart.positions.push(position('e', finish)); chart.positions.at(-1)!.system = 'Far'; chart.moves.push(move('b', 'e'))
    chart.positions[1].ending = undefined
    const source = flowChartMermaid(chart); const inside = insideSystem(source, 'rollaSystem0')
    expect(inside).toContain('subgraph rollaSystem0["Guard"]')
    expect(inside).toContain('  class rollaSystem0 rollaInside')
    expect(inside).toMatch(/ {2}rollaSystem1\["\u2061Top .*\n {2}class rollaSystem1 rollaOutside/)
    expect(inside).toContain('a -->|"You: Go a to b"| rollaSystem1')
    expect(inside).not.toContain('Far')
  })

  it('puts systems inside systems, and goes in a layer at a time', () => {
    const chart = divided(); chart.layers = [{ system: 'Top', inside: 'Guard' }]
    expect(systemsOf(chart)).toEqual([{ name: 'Guard', inside: null }, { name: 'Top', inside: 'Guard' }])
    const source = flowChartMermaid(chart); const systems = systemsIn(source)
    expect(systems.map(system => system.parent)).toEqual([null, 'rollaSystem0'])
    expect(systemPath(systems, 'rollaSystem1').map(system => system.title)).toEqual(['Guard', 'Top'])
    const folded = foldSystems(source, new Set())
    expect(folded).toContain('4 positions · 1 system inside · 1 finish')
    expect(folded).not.toContain('-->')
    // One layer in, the inner system is a card; two layers in, the position outside it is itself.
    expect(insideSystem(source, 'rollaSystem0')).toMatch(/ {2}rollaSystem1\["\u2061Top/)
    const inner = insideSystem(source, 'rollaSystem1')
    expect(inner).toContain('  class a rollaOutside')
    expect(inner).toContain('a -->|"You: Go a to b"| b')
    chart.layers.push({ system: 'Guard', inside: 'Top' })
    expect(checkFlowCharts({ charts: [chart], leftOut: [] }, { passages: new Map(), chapters: [] }).map(problem => problem.message)).toContain('The system “Top” sits inside itself.')
  })

  it('leaves any other diagram alone', () => {
    const source = 'flowchart TD\n  subgraph one["One"]\n  a["A"]\n  end\n  a -->|"You: go"| b["B"]'
    expect(foldSystems(source, new Set())).toBe(source)
  })
})

// The Double Guard Pull System, modelled by hand from its transcript: the worked example of the method.
describe('the double guard chart', () => {
  const { chapters, passages, ...data } = doubleGuard
  const set = flowChartSetSchema.parse(data)
  const [chart] = set.charts
  it('passes every check as one connected chart', () => {
    expect(checkFlowCharts(set, { chapters, passages: new Map(Object.entries(passages)) })).toEqual([])
    expect(set.charts).toHaveLength(1)
    expect(formats(chart)).toBe('chart')
  })
  it('loses no position or crossing move whichever systems are open', () => {
    const source = flowChartMermaid(chart); const systems = systemsIn(source)
    for (const open of [[], ...systems.map(system => [system])]) {
      const names = new Set(open.map(system => system.title))
      const shown = foldSystems(source, new Set(open.map(system => system.id)))
      for (const item of chart.positions) expect(shown.includes(`  ${item.id}["`)).toBe(names.has(item.system ?? ''))
      const home = new Map(chart.positions.map(item => [item.id, names.has(item.system ?? '') ? item.id : systems.find(system => system.title === item.system)!.id]))
      for (const item of chart.moves) {
        const [from, to] = [home.get(item.from)!, home.get(item.to)!]
        const drawn = shown.split('\n').some(line => line.startsWith(`  ${from} -->|"${item.actor === 'you' ? 'You' : 'Opponent'}: `) && line.endsWith(`| ${to}`) && line.includes(item.action))
        expect(drawn, `${from} ${item.action} ${to}`).toBe(from !== to)
      }
    }
  })
})
