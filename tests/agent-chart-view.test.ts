import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ELK from 'elkjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { contentsOf } from '../src/renderer/src/agent-chart/boxes'
import { layOutWithDagre } from '../src/renderer/src/agent-chart/dagre'
import { drawableActions, firstOf, type Graph, graphOf, groupsOf, isDefault, isFaded, type Look, whatFollows } from '../src/renderer/src/agent-chart/graph'
import { extent, heads, layOut, moved, nearestLine, pathOf, type Placed, tabPlaces } from '../src/renderer/src/agent-chart/layout'
import { SceneCopy } from '../src/renderer/src/agent-chart/scene'
import { LARGEST, spread } from '../src/renderer/src/agent-chart/spread'
import { type Step, withoutTurns } from '../src/renderer/src/agent-chart/trail'
import { wrap, wrapInto } from '../src/renderer/src/agent-chart/words'
import type { AgentChart, ChartAction, ChartState } from '../src/shared/agent-chart'
import { svgViewBox } from '../src/shared/chart-picture'

const clip = { video: 'v1', start: 10, duration: 5 }
const state = (id: string, more: Partial<ChartState> = {}): ChartState => ({ id, name: `State ${id}`, description: '', kind: 'middle', you: '', they: '', introduced: clip, picture: { video: 'v1', at: 12 }, places: [], ...more })
const action = (id: string, from: string, to: string, more: Partial<ChartAction> = {}): ChartAction => ({ id, name: `Do ${id}`, actor: 'you', from, to, condition: null, shown: clip, preview: clip, notes: [], ...more })
/** a → b or c; b → question → c or d; d is the end. a and b are a group; c loops, and goes back to b. */
const chart: AgentChart = {
  title: 'Test', summary: '', players: { you: '', they: '' }, left_out: [], doubts: [],
  states: [state('a', { kind: 'initial' }), state('b'), state('c', { entries: ['a scramble'] }), state('d', { kind: 'terminal', outcome: { winner: 'you', type: 'submission' } })],
  junctions: [{ id: 'q', name: 'Do they stand?', decided_by: 'they', places: [] }],
  actions: [
    action('ab', 'a', 'b'), action('ac', 'a', 'c', { condition: { text: 'They stand <up>', about: 'they' } }), action('bq', 'b', 'q'),
    action('qc', 'q', 'c', { actor: 'they', condition: { text: 'They stand', about: 'they' } }), action('qd', 'q', 'd'), action('cc', 'c', 'c'), action('cb', 'c', 'b'), action('lost', 'c', 'nowhere'),
  ],
  groups: [{ id: 'g', name: 'Start', members: ['a', 'b'] }, { id: 'one', name: 'Alone', members: ['c'] }],
}
const look = (more: Partial<Look> = {}): Look => ({ part: { of: 'all' }, closed: false, turned: new Set(), loops: true, ...more })
const ids = (items: Array<{ id: string }>) => items.map(item => item.id).sort()
const none = new Set<string>()

describe('what of a chart is drawn', () => {
  it('leaves out arrows to nowhere, groups of one, and anything twice', () => {
    expect(ids(drawableActions(chart))).not.toContain('lost')
    expect(groupsOf(chart)).toEqual([{ id: 'g', name: 'Start', members: ['a', 'b'] }])
    expect(groupsOf({ ...chart, groups: [{ id: 'g', name: '', members: ['a', 'b'] }, { id: 'h', name: '', members: ['g', 'c', 'd'] }, { id: 'x', name: '', members: ['x', 'y'] }] }).map(group => group.members)).toEqual([['a', 'b'], ['c', 'd']])
  })
  it('says what stands in place of a condition', () => {
    const calm = (id: string) => graphOf(chart, look()).actions.find(item => item.id === id)!.calm
    expect(calm('ab')).toBe('By default')
    expect(calm('cb')).toBe('Your choice')
    expect(calm('qd')).toBe('Otherwise')
    expect(calm('ac')).toBeNull()
    // Only what is done when nothing else is called for is drawn as the default, not one choice of several.
    expect(ids(graphOf(chart, look()).actions.filter(isDefault))).toEqual(['ab', 'bq', 'qd'])
  })
  it('closes a group into one box, with one arrow for several actions and none for those inside it', () => {
    const graph = graphOf(chart, look({ closed: true }))
    expect(ids(graph.nodes)).toEqual(['c', 'd', 'g', 'q'])
    expect(graph.frames).toEqual([])
    expect(ids(graph.actions)).toEqual(['ac', 'bq', 'cb', 'cc', 'qc', 'qd'])
    expect(graph.nodes.find(node => node.id === 'g')!.mark).toBe('start')
    const both = graphOf({ ...chart, actions: [...chart.actions, action('bc', 'b', 'c')] }, look({ closed: true }))
    expect(both.actions.find(item => item.by === 'many')).toMatchObject({ from: 'g', to: 'c', does: '2 actions', items: ['ac', 'bc'] })
    expect(graphOf(chart, look({ closed: true, turned: new Set(['g']) })).frames).toHaveLength(1)
  })
  it('shows one position with what leads to it and what it leads to, through questions both ways', () => {
    const around = (id: string) => graphOf(chart, look({ part: { of: 'around', id } }))
    expect(ids(around('b').nodes)).toEqual(['a', 'b', 'c', 'd', 'q'])
    expect(ids(around('b').actions)).toEqual(['ab', 'bq', 'cb', 'qc', 'qd'])
    // How the question is reached, but not its other answers.
    expect(ids(around('d').nodes)).toEqual(['b', 'd', 'q'])
    expect(ids(around('d').actions)).toEqual(['bq', 'qd'])
    expect(ids(around('c').actions)).toEqual(['ac', 'bq', 'cb', 'cc', 'qc'])
  })
  it('begins with what only leads to the position, or with the position itself', () => {
    const first = (part: Look['part']) => [...firstOf(graphOf(chart, look({ part })), part)]
    expect(first({ of: 'all' })).toEqual(['a'])
    expect(first({ of: 'around', id: 'b' })).toEqual(['a'])
    expect(first({ of: 'around', id: 'a' })).toEqual(['a'])
    expect(first({ of: 'after', id: 'b' })).toEqual(['b'])
    const circle = { ...chart, actions: [action('ab', 'a', 'b'), action('ba', 'b', 'a')] }
    expect([...firstOf(graphOf(circle, look({ part: { of: 'around', id: 'b' } })), { of: 'around', id: 'b' })]).toEqual(['b'])
  })
  it('shows everything that follows from a position, and nothing before it', () => {
    const graph = graphOf(chart, look({ part: { of: 'after', id: 'd' } }))
    expect(ids(graph.nodes)).toEqual(['d'])
    expect(ids(graphOf(chart, look({ part: { of: 'after', id: 'c' } })).nodes)).toEqual(['b', 'c', 'd', 'q'])
  })
  it('hides loops, but never the way back to an earlier position', () => {
    expect(ids(graphOf(chart, look({ loops: false })).actions)).toEqual(['ab', 'ac', 'bq', 'cb', 'qc', 'qd'])
  })
  it('follows a position to the end, but not through what is faded', () => {
    const graph = graphOf(chart, look())
    expect([...whatFollows(graph, 'b', none).nodes].sort()).toEqual(['b', 'c', 'd', 'q'])
    expect([...whatFollows(graph, 'b', new Set(['c'])).actions].sort()).toEqual(['bq', 'qd'])
    expect([...whatFollows(graph, 'a', none).next].sort()).toEqual(['ab', 'ac'])
    expect(isFaded(graph, new Set(['c']), 'qc')).toBe(true)
    expect(isFaded(graph, new Set(['c']), 'qd')).toBe(false)
  })
})

describe('the way back', () => {
  it('forgets steps that only opened a group once all groups are opened or closed', () => {
    const step = (at: Step['at'], turned: string[] = []): Step => ({ at, turned: new Set(turned), place: null })
    const trail = [step({ of: 'starts' }), step({ of: 'all' }), step({ of: 'all' }, ['g']), step({ of: 'after', id: 'a' }, ['g']), step({ of: 'after', id: 'b' }, ['g'])]
    expect(withoutTurns(trail, { of: 'after', id: 'b' })).toEqual([step({ of: 'starts' }), step({ of: 'all' }), step({ of: 'after', id: 'a' })])
  })
})

describe('where it is drawn', () => {
  const elk = new ELK()
  let graph: Graph
  let placed: Placed
  beforeAll(async () => {
    graph = graphOf(chart, look())
    placed = await layOut(elk, graph, contentsOf(graph, true), 'DOWN', new Set(['a']))
  })
  it.each(['ELK', 'Dagre'])('places every box without overlaps, the start first, and joins the boxes with lines (%s)', name => {
    const laid = name === 'ELK' ? placed : layOutWithDagre(graph, contentsOf(graph, true), 'DOWN', new Set(['a']))
    const boxes = [...graph.nodes, ...graph.actions].map(({ id }) => laid.boxes.get(id)!)
    expect(boxes).toHaveLength(graph.nodes.length + graph.actions.length)
    for (const [index, one] of boxes.entries()) for (const other of boxes.slice(index + 1))
      expect(one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h && other.y < one.y + one.h).toBe(false)
    expect(laid.boxes.get('a')!.y).toBe(Math.min(...graph.nodes.map(node => laid.boxes.get(node.id)!.y)))
    expect([...laid.lines.keys()].sort()).toEqual(graph.actions.flatMap(({ id }) => [`${id}:in`, `${id}:out`]).sort())
    const frame = laid.boxes.get('g')!
    for (const id of ['a', 'b', 'ab']) expect(laid.boxes.get(id)!.x).toBeGreaterThan(frame.x)
  })
  it('takes the lines and the frame along with a box that is dragged, and nothing else', () => {
    for (const by of [[400, 0], [-300, 90], [0, 1500], [3, 2]] as Array<[number, number]>) {
      const next = moved(placed, graph, { b: by })
      const box = next.boxes.get('b')!
      expect([box.x - placed.boxes.get('b')!.x, box.y - placed.boxes.get('b')!.y]).toEqual(by)
      const [x, y] = next.lines.get('ab:out')!.at(-1)!
      expect(x >= box.x - 2 && x <= box.x + box.w + 2 && y >= box.y - 2 && y <= box.y + box.h + 2).toBe(true)
      expect(next.lines.get('qd:out')).toBe(placed.lines.get('qd:out'))
      const frame = next.boxes.get('g')!
      expect(frame.x <= box.x && frame.y <= box.y && frame.x + frame.w >= box.x + box.w && frame.y + frame.h >= box.y + box.h).toBe(true)
    }
    expect(moved(placed, graph, {})).toBe(placed)
  })
  it.each(['ELK', 'Dagre'])('spreads out to fill a window of any shape, with its lines still on its boxes (%s)', name => {
    const laid = name === 'ELK' ? placed : layOutWithDagre(graph, contentsOf(graph, true), 'DOWN', new Set(['a']))
    for (const room of [{ w: 1800, h: 900 }, { w: 1000, h: 1000 }, { w: 700, h: 1400 }]) {
      const next = spread(laid, graph, room)
      const { w, h } = extent(next)
      const z = Math.min(LARGEST, room.w / w, room.h / h)
      expect(w * z / room.w).toBeGreaterThan(0.97)
      expect(h * z / room.h).toBeGreaterThan(0.97)
      const boxes = [...graph.nodes, ...graph.actions].map(({ id }) => next.boxes.get(id)!)
      for (const [index, one] of boxes.entries()) for (const other of boxes.slice(index + 1))
        expect(one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h && other.y < one.y + one.h).toBe(false)
      for (const { id, from, to } of graph.actions) for (const [line, box] of [[next.lines.get(`${id}:in`)!.at(0)!, from], [next.lines.get(`${id}:in`)!.at(-1)!, id], [next.lines.get(`${id}:out`)!.at(0)!, id], [next.lines.get(`${id}:out`)!.at(-1)!, to]] as const) {
        const { x, y, w: wide, h: high } = next.boxes.get(box)!
        expect(line[0] >= x - 2 && line[0] <= x + wide + 2 && line[1] >= y - 2 && line[1] <= y + high + 2).toBe(true)
      }
      if (name === 'ELK') for (const line of next.lines.values()) for (const [index, point] of line.slice(1).entries())
        expect(Math.min(Math.abs(point[0] - line[index][0]), Math.abs(point[1] - line[index][1]))).toBeLessThan(2)
    }
    expect(spread(laid, graph, null)).toBe(laid)
  })
  it('finds the line at a point, and draws it with heads that point along it', () => {
    const [[x, y]] = placed.lines.get('qd:out')!
    expect(nearestLine(placed.lines, x + 3, y + 1, 8)).toBe('qd:out')
    expect(nearestLine(placed.lines, -5000, 0, 8)).toBeNull()
    expect(pathOf([[0, 0], [0, 50], [50, 50]])).toBe('M0,0L0,41Q0,50 9,50L50,50')
    expect(heads([[0, 0], [0, 40]])).toEqual([{ x: 0, y: 40, turn: Math.PI / 2, at: 'end' }])
  })
  it('puts the name of a group beside the arrows into it, and leaves it where it is without any', () => {
    const frame = { x: 100, y: 200, w: 900, h: 300 }
    const into = (x: number): Array<[number, number]> => [[x, 100], [x, 260]]
    expect(tabPlaces(frame, 120, new Map())).toEqual({ near: 18, far: 18 })
    expect(tabPlaces(frame, 120, new Map([['past', [[0, 100], [900, 100]]]]))).toEqual({ near: 18, far: 18 })
    const two = new Map([['one', into(150)], ['two', into(300)]])
    // Between the two arrows when it is short enough, as it is not from far away, and past both when it is longer.
    const { near, far } = tabPlaces(frame, 120, two)
    expect(near + 100).toBeGreaterThan(150)
    expect(near + 100 + 120).toBeLessThan(300)
    expect(far + 100).toBeGreaterThan(300)
    expect(tabPlaces(frame, 200, two).near + 100).toBeGreaterThan(300)
    // Nowhere is clear in a narrow frame: it stays inside.
    expect(tabPlaces({ ...frame, w: 160 }, 120, new Map([['one', into(150)]])).near).toBe(18)
  })
  it('leaves the app as one drawing, with its colours explained and only safe text', () => {
    const svg = renderToStaticMarkup(createElement(SceneCopy, { graph, contents: contentsOf(graph, true), placed, pictures: new Map([['a', 'rolla-media://local/a.jpg?x=1&y=2']]), palette: 'print' }))
    const { w, h } = extent(placed)
    expect(svgViewBox(svg)!.width).toBeGreaterThan(w)
    expect(svgViewBox(svg)!.height).toBeGreaterThan(h)
    expect(svg).toContain('href="rolla-media://local/a.jpg?x=1&amp;y=2"')
    expect(svg).toContain('What they do')
    expect(svg).toContain('&lt;up&gt;')
    expect(svg).not.toMatch(/data-do|class="far"/)
  })
})

describe('the words', () => {
  const font = { size: 10, weight: 500, line: 12 }
  it('breaks lines between words, and cuts short only what fits in no size', () => {
    expect(wrap('one two three', 45, font)).toEqual(['one two', 'three'])
    expect(wrap('', 45, font)).toEqual([])
    expect(wrapInto('one two three', 45, 24, [{ ...font, size: 30 }, font])).toEqual({ lines: ['one two', 'three'], font })
    expect(wrapInto('one two three', 45, 12, [font]).lines).toEqual(['one two…'])
  })
})
