import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ELK from 'elkjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { contentsOf } from '../src/renderer/src/agent-chart/boxes'
import { layOutWithDagre } from '../src/renderer/src/agent-chart/dagre'
import { firstOf, graphOf, groupsOf } from '../src/renderer/src/agent-chart/graph'
import { type Box, extent, HEAD_ROOM, layOut, moved, thickness } from '../src/renderer/src/agent-chart/layout'
import { printable } from '../src/renderer/src/agent-chart/print/pages'
import { SceneCopy } from '../src/renderer/src/agent-chart/scene'
import { LARGEST } from '../src/renderer/src/agent-chart/spread'
import { Starts } from '../src/renderer/src/agent-chart/starts'
import { allOf, type LaidTopic, together } from '../src/renderer/src/agent-chart/together'
import { scopeOf, type Topic, topicsOf, viewName } from '../src/renderer/src/agent-chart/topics'
import type { AgentChart, ChartAction, ChartState } from '../src/shared/agent-chart'

const state = (id: string, name: string, kind: ChartState['kind'] = 'middle'): ChartState => ({ id, name, description: '', kind, you: '', they: '', places: [], ...(kind === 'terminal' ? { outcome: { winner: 'you', type: 'points' } } : {}) })
const action = (from: string, to: string): ChartAction => ({ id: `${from}-${to}`, name: `From ${from} to ${to}`, actor: 'you', from, to, condition: null, notes: [] })
/** Spider guard, from two starts that end in the same sweep; and passing, which nothing in the guard leads to. */
const chart: AgentChart = {
  title: 'Guard and passing', summary: '', players: { you: '', they: '' }, left_out: [], doubts: [],
  states: [
    state('s1', 'Spider guard, both sleeves held', 'initial'), state('p1', 'Headquarters, their shin pinned', 'initial'), state('s2', 'Lasso guard, they stand', 'initial'),
    state('s3', 'Spider guard, one foot on the biceps'), state('s4', 'Top position after the sweep', 'terminal'), state('p2', 'Knee cut, underhook won'), state('p3', 'Side control', 'terminal'),
  ],
  junctions: [{ id: 'q', name: 'Do they frame?', decided_by: 'they', places: [] }],
  actions: [action('s1', 's3'), action('s3', 's4'), action('s2', 's4'), action('p1', 'q'), action('q', 'p2'), action('q', 'p3'), action('p2', 'p3')],
  groups: [{ id: 'g', name: 'Guards', members: ['s1', 's3'] }, { id: 'legs', name: 'A leg held', members: ['s2', 's4', 'p1', 'p2'] }],
}
const ids = (items: Iterable<{ id: string }>) => [...items].map(({ id }) => id).sort()
const change = (more: Partial<AgentChart>): AgentChart => ({ ...chart, ...more })

describe('the topics of a chart', () => {
  it('are its parts that no arrow joins, in the order of their starts, and called after the first', () => {
    const [guard, passing, ...more] = topicsOf(chart)
    expect(more).toEqual([])
    expect([guard, passing].map(({ id, name }) => [id, name])).toEqual([['s1', 'Spider guard'], ['p1', 'Headquarters']])
    expect(ids(guard.chart.states)).toEqual(['s1', 's2', 's3', 's4'])
    expect(ids([...passing.chart.states, ...passing.chart.junctions])).toEqual(['p1', 'p2', 'p3', 'q'])
    expect(ids([...guard.chart.actions, ...passing.chart.actions])).toEqual(ids(chart.actions))
  })
  it('are one when something joins them, and the chart is then left as it is', () => {
    const whole = change({ actions: [...chart.actions, action('s3', 'p3')] })
    expect(topicsOf(whole)).toEqual([{ id: 's1', name: 'Guard and passing', chart: whole }])
    expect(topicsOf(whole)[0].chart).toBe(whole)
    // An arrow that leads nowhere joins nothing.
    expect(topicsOf(change({ actions: [...chart.actions, action('s3', 'nowhere')] }))).toHaveLength(2)
    expect(topicsOf(change({ states: [], junctions: [], actions: [] }))).toHaveLength(1)
  })
  it('have their whole names when the short ones are the same', () => {
    const names = (name: string) => topicsOf(change({ states: chart.states.map(item => item.id === 'p1' ? { ...item, name } : item) })).map(topic => topic.name)
    expect(names('Spider guard, from the top')).toEqual(['Spider guard, both sleeves held', 'Spider guard, from the top'])
    expect(names('')).toEqual(['Spider guard', 'Without a name'])
  })
  it('share out a group with positions in several, each part under an id of its own', () => {
    const groups = topicsOf(chart).map(topic => groupsOf(topic.chart))
    expect(groups).toEqual([
      [{ id: 'g', name: 'Guards', members: ['s1', 's3'] }, { id: 'legs@s1', name: 'A leg held', members: ['s2', 's4'] }],
      [{ id: 'legs@p1', name: 'A leg held', members: ['p1', 'p2'] }],
    ])
  })
  it('lose no box that hangs on no start, as in a chart someone is still making', () => {
    const topics = topicsOf(change({ states: [...chart.states, state('new', 'Loose')] }))
    expect(topics.map(topic => topic.chart.states.length)).toEqual([5, 3])
    expect(ids(topics[0].chart.states)).toContain('new')
  })
  it('can be shown and printed on their own, and a position in its own topic', () => {
    expect(ids(scopeOf(chart, { of: 'topic', id: 'p1' }).chart.states)).toEqual(['p1', 'p2', 'p3'])
    expect(scopeOf(chart, { of: 'topic', id: 'p1' }).part).toEqual({ of: 'all' })
    expect(ids(scopeOf(chart, { of: 'around', id: 'p2' }).chart.states)).toEqual(['p1', 'p2', 'p3'])
    expect(ids(scopeOf(chart, { of: 'around', id: 'q' }).chart.states)).toEqual(['p1', 'p2', 'p3'])
    expect(scopeOf(chart, { of: 'all' }).chart).toBe(chart)
    expect(viewName(chart, { of: 'topic', id: 'p1' })).toEqual(['All of', 'Headquarters'])
    expect(viewName(chart, { of: 'after', id: 's2' })).toEqual(['Everything from', 'Lasso guard, they stand'])
    const shown = { version: 1 as const, chart, videos: {} }
    expect(printable(shown, { of: 'topic', id: 's1' }).starts).toEqual(['s1', 's2'])
    expect(ids(printable(shown, { of: 'topic', id: 's1' }).graph.nodes)).toEqual(['s1', 's2', 's3', 's4'])
    expect(printable(shown).starts).toEqual(['s1', 'p1', 's2'])
  })
})

describe('the choice of where to start', () => {
  const words = (made: AgentChart) => renderToStaticMarkup(createElement(Starts, { shown: { version: 1, chart: made, videos: {} }, topics: topicsOf(made), whole: null, onPick: () => undefined }))
  it('has the starts of each topic under its name, which can be opened whole where that is more than one start gives', () => {
    const page = words(chart)
    const order = ['Spider guard</h3>', '4 positions', 'All of this topic', 'Spider guard, both sleeves held', 'Lasso guard, they stand', 'Headquarters</h3>', '3 positions', 'Headquarters, their shin pinned', 'Full chart', 'All 7 positions in both topics']
    expect(order.map(text => page.indexOf(text)).every((at, index, all) => at >= 0 && (!index || at > all[index - 1]))).toBe(true)
    expect(page.match(/All of this topic/g)).toHaveLength(1)
  })
  it('stays one list for a chart with one topic', () => {
    const page = words(change({ actions: [...chart.actions, action('s3', 'p3')] }))
    expect(page).not.toMatch(/<h3|All of this topic/)
    expect(page).toContain('All 7 positions, from every start')
  })
})

describe('the full chart of several topics', () => {
  const elk = new ELK()
  const lay = async (made: AgentChart, dagre = false): Promise<LaidTopic[]> => Promise.all(topicsOf(made).map(async (topic: Topic) => {
    const graph = graphOf(topic.chart, { part: { of: 'all' }, closed: false, turned: new Set(), loops: true })
    const contents = contentsOf(graph, true); const first = firstOf(graph, { of: 'all' })
    return { topic, graph, contents, placed: dagre ? layOutWithDagre(graph, contents, 'DOWN', first) : await layOut(elk, graph, contents, 'DOWN', first) }
  }))
  /** The same chart this many times over, as so many topics. */
  const times = (many: number): AgentChart => {
    const copies = Array.from({ length: many }, (_, index) => (id: string) => `${id}.${index}`)
    return change({ junctions: [], groups: [], states: copies.flatMap(as => chart.states.slice(0, 1).concat(chart.states.slice(3, 5)).map(item => ({ ...item, id: as(item.id) }))), actions: copies.flatMap(as => chart.actions.slice(0, 2).map(item => ({ ...item, id: as(item.id), from: as(item.from), to: as(item.to) }))) })
  }
  let list: LaidTopic[]
  beforeAll(async () => { list = await lay(chart) })
  const apart = (one: Box, other: Box) => one.x + one.w <= other.x || other.x + other.w <= one.x || one.y + one.h <= other.y || other.y + other.h <= one.y
  /** The room each topic takes, without its name. */
  const roomsOf = (laid: LaidTopic[], placed: ReturnType<typeof together>) => laid.map(({ graph }) => extent({
    boxes: new Map([...graph.nodes, ...graph.actions, ...graph.frames].map(({ id }) => [id, placed.boxes.get(id)!])),
    lines: new Map(graph.actions.flatMap(({ id }) => [`${id}:in`, `${id}:out`]).map(id => [id, placed.lines.get(id)!])),
  }))

  it.each(['ELK', 'Dagre'])('keeps them apart under their names, and fills a window of any shape (%s)', async name => {
    const laid = name === 'ELK' ? list : await lay(chart, true)
    for (const room of [{ w: 1800, h: 900 }, { w: 1100, h: 700 }, { w: 700, h: 1500 }]) {
      const placed = together(laid, room)
      const { w, h } = extent(placed)
      const z = Math.min(LARGEST, room.w / w, room.h / h)
      expect(w * z / room.w).toBeGreaterThan(0.96)
      expect(h * z / room.h).toBeGreaterThan(0.96)
      const rooms = roomsOf(laid, placed)
      expect(apart(rooms[0], rooms[1])).toBe(true)
      expect(placed.heads!.map(head => head.name)).toEqual(['Spider guard', 'Headquarters'])
      placed.heads!.forEach((head, index) => {
        expect(apart(head, rooms[1 - index])).toBe(true)
        // Right over its own topic, and inside its width.
        expect(Math.abs(rooms[index].y - head.y - head.h)).toBeLessThan(3)
        expect(rooms[index].x).toBeGreaterThan(head.x - 3)
        expect(rooms[index].x + rooms[index].w).toBeLessThan(head.x + head.w + 3)
        expect(head.h).toBeGreaterThan(HEAD_ROOM * thickness(z) * 0.95)
      })
    }
  })
  it('sets them side by side in a wide window, and under each other in a tall one', () => {
    const [wide, tall] = [together(list, { w: 2400, h: 700 }).heads!, together(list, { w: 600, h: 1800 }).heads!]
    expect(wide[0].y).toBe(wide[1].y)
    expect(wide[1].x).toBeGreaterThan(wide[0].x + wide[0].w)
    expect(tall[0].x).toBe(tall[1].x)
    expect(tall[1].y).toBeGreaterThan(tall[0].y + tall[0].h)
  })
  it('sets many of them in several rows, none on top of another', async () => {
    const many = await lay(times(6))
    expect(many.map(({ topic }) => topic.name)).toEqual(Array(6).fill('Spider guard, both sleeves held'))
    const placed = together(many, { w: 1600, h: 900 })
    const all = [...roomsOf(many, placed), ...placed.heads!]
    for (const [index, one] of all.entries()) for (const other of all.slice(index + 1)) expect(apart(one, other)).toBe(true)
    expect(new Set(placed.heads!.map(head => head.y)).size).toBeGreaterThan(1)
  })
  it('is all of the chart: every box and line once, and as it was when something in it is dragged', () => {
    const { graph } = allOf(list)
    const placed = together(list, { w: 1800, h: 900 })
    expect([...placed.boxes.keys()].sort()).toEqual(['g', 'legs@p1', 'legs@s1', ...ids([...chart.states, ...chart.junctions, ...chart.actions])].sort())
    expect(new Set(ids([...graph.nodes, ...graph.actions, ...graph.frames])).size).toBe(placed.boxes.size)
    expect(placed.lines.size).toBe(chart.actions.length * 2)
    expect(moved(placed, graph, { p3: [90, 40] }).heads).toBe(placed.heads)
  })
  it('has no names in a small picture of it, and has them in one that is saved', () => {
    const { graph, contents } = allOf(list)
    const copy = (placed: ReturnType<typeof together>) => renderToStaticMarkup(createElement(SceneCopy, { graph, contents, placed, pictures: null, palette: 'screen' }))
    expect(together(list, null).heads).toBeUndefined()
    expect(copy(together(list, null))).not.toContain('class="topic"')
    const saved = copy(together(list, { w: 1800, h: 900 }))
    expect(saved).toContain('>Spider guard<tspan')
    expect(saved).toContain('4 positions')
    expect(saved).not.toMatch(/role="button"|class="over"/)
  })
})
