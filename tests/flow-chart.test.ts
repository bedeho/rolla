import { describe, expect, it } from 'vitest'
import { DOUBLE_GUARD } from '../src/site/double-guard'
import { flowChartMermaid, foldSystems, insideSystem, systemPath, systemsIn, systemsOf, type FlowChart, type FlowMove, type FlowPosition } from '../src/site/drawing/flow-chart'
import { addFlowchartStartMarker, splitActorTransitionLabels } from '../src/site/drawing/mermaid'

const position = (id: string, more: Partial<FlowPosition> = {}): FlowPosition => ({ id, name: `Position ${id}`, clip: `P${id}`, ...more })
const move = (from: string, to: string, more: Partial<FlowMove> = {}): FlowMove => ({ from, to, actor: 'you', action: `Go ${from} to ${to}`, ...more })
const theirs = { actor: 'opponent' as const }
const finish = { ending: { kind: 'finish' as const } }

/** Guard: sweep, unless they posture down, which has an answer of its own. */
const sound = (): FlowChart => ({
  title: 'Guard', scope: 'You are on the bottom.',
  positions: [position('a', { start: true }), position('b', finish), position('c'), position('d', { ending: { kind: 'untaught' } })],
  moves: [move('a', 'b'), move('a', 'c', theirs), move('c', 'd')],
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
  })

  it('leaves any other diagram alone', () => {
    const source = 'flowchart TD\n  subgraph one["One"]\n  a["A"]\n  end\n  a -->|"You: go"| b["B"]'
    expect(foldSystems(source, new Set())).toBe(source)
  })
})

describe('the double guard chart', () => {
  const { chart } = DOUBLE_GUARD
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
