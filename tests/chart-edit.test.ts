import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { type Arranged, arrange, freeOffset, landed, movesOf, tidied } from '../src/renderer/src/agent-chart/arrange'
import { addGroup, addNode, begun, blankChart, connect, moveBoxes, nameGroup, pieceOf, putIn, redone, remove, setAction, setClip, setGroup, setKind, setPicture, setState, step, twinsOf, undone } from '../src/renderer/src/agent-chart/edit'
import { groupsOf } from '../src/renderer/src/agent-chart/graph'
import type { Box, Point } from '../src/renderer/src/agent-chart/layout'
import { route, runsThrough } from '../src/renderer/src/agent-chart/route'
import { chartBlock, chartsIn, type ShownChart } from '../src/shared/agent-chart'

const ELK = createRequire(import.meta.url)('elkjs/lib/elk.bundled.js') as new () => Parameters<typeof tidied>[0]
const square = (x: number, y: number, w = 100, h = 100): Box => ({ x, y, w, h })
const upright = (line: Point[]) => line.every(([x, y], index) => !index || x === line[index - 1][0] || y === line[index - 1][1])

/** `wide` positions in each of `deep` rows, each leading to two in the next, and the first two in a group. */
function grid(wide: number, deep: number): ShownChart {
  const id = (row: number, column: number) => `s${row}-${column % wide}`
  const shown = blankChart()
  const states = Array.from({ length: wide * deep }, (_, index) => ({ ...shown.chart.states[0], id: id(Math.floor(index / wide), index), name: `Position ${index}`, kind: 'middle' as const }))
  const actions = Array.from({ length: wide * (deep - 1) }, (_, index) => [0, 1].map(by => ({ id: `a${index}-${by}`, name: 'Moves the foot', actor: 'you' as const, from: states[index].id, to: id(Math.floor(index / wide) + 1, index + by), condition: null, notes: [] }))).flat()
  return { ...shown, videos: { v1: { id: 'video-1', title: 'One' } }, drawing: undefined, chart: { ...shown.chart, states, actions, groups: [{ id: 'g1', name: 'Start', members: [states[0].id, states[1].id] }] } }
}
const tidy = async (shown: ShownChart) => arrange(await tidied(new ELK(), shown, 'DOWN'))
/** Lines that run behind a box, and lines that don't reach theirs. */
function faults({ graph, placed }: Arranged): string[] {
  const frames = new Set(graph.frames.map(frame => frame.id))
  const reach = ([x, y]: Point, box: Box) => x >= box.x - 2 && x <= box.x + box.w + 2 && y >= box.y - 2 && y <= box.y + box.h + 2
  return graph.actions.flatMap(action => ([['in', action.from, action.id], ['out', action.id, action.to]] as const).flatMap(([end, from, to]) => {
    const line = placed.lines.get(`${action.id}:${end}`)!
    const behind = [...placed.boxes].filter(([id, box]) => !frames.has(id) && runsThrough(line, box)).map(([id]) => `${action.id}:${end} behind ${id}`)
    return reach(line[0], placed.boxes.get(from)!) && reach(line.at(-1)!, placed.boxes.get(to)!) && upright(line) ? behind : [...behind, `${action.id}:${end} loose`]
  }))
}

describe('the way of an arrow', () => {
  it('goes straight down when nothing is in between', () => {
    expect(route(square(0, 0), square(0, 300), [], [], 'DOWN')).toEqual([[50, 100], [50, 300]])
    expect(route(square(0, 0), square(300, 0), [], [], 'RIGHT')).toEqual([[100, 50], [300, 50]])
  })
  it('goes around what stands in its way, beside another arrow and not on it', () => {
    const wall = square(-60, 160, 220, 80)
    const first = route(square(0, 0), square(0, 300), [wall], [], 'DOWN')!
    expect(upright(first)).toBe(true)
    expect(runsThrough(first, wall)).toBe(false)
    expect(route(square(0, 0), square(0, 300), [wall], [first], 'DOWN')).not.toEqual(first)
  })
  it('finds the long way round, and says when there is none', () => {
    const far = square(-2000, 160, 4100, 80)
    expect(runsThrough(route(square(0, 0), square(0, 300), [far], [], 'DOWN')!, far)).toBe(false)
    expect(route(square(0, 0), square(0, 300), [square(-20, 280, 140, 140)], [], 'DOWN')).toBeNull()
  })
})

describe('boxes that stay where they are put', () => {
  it('leaves everything but the arrows of the box that moved', async () => {
    const before = await tidy(grid(5, 5))
    expect(faults(before)).toEqual([])
    const moved = new Set(['s2-2'])
    const boxes = landed(before, moved, [430, 250])
    const after = arrange(moveBoxes(before.shown, boxes))
    expect(faults(after)).toEqual([])
    const own = new Set(['s2-2', ...before.graph.actions.filter(action => action.from === 's2-2' || action.to === 's2-2').map(action => action.id)])
    expect(Object.keys(boxes).sort()).toEqual([...own].sort())
    for (const [id, box] of before.placed.boxes) if (!own.has(id) && id !== 'g1') expect(after.placed.boxes.get(id)).toEqual(box)
    // An arrow that was in nobody's way is the very same.
    const same = [...before.placed.lines].filter(([id, line]) => after.placed.lines.get(id) === line)
    expect(same.length).toBeGreaterThan(before.placed.lines.size / 2)
  })
  it('gives the same drawing for a drawing that is settled', async () => {
    const once = await tidy(grid(4, 4))
    expect(arrange(JSON.parse(JSON.stringify(once.shown)) as ShownChart).shown).toEqual(once.shown)
    // To the letter, also when some arrows were led anew: a chart that did not change is not saved again.
    const moved = arrange(moveBoxes(once.shown, landed(once, new Set(['s1-1']), [260, 90]))).shown
    expect(JSON.stringify(arrange(moved).shown)).toBe(JSON.stringify(moved))
  })
  it('puts a box down beside what it was dropped on', () => {
    expect(freeOffset([square(0, 0)], [square(500, 0)])).toEqual([0, 0])
    const [dx, dy] = freeOffset([square(10, 0)], [square(0, 0)])
    expect(Math.max(Math.abs(dx + 10), Math.abs(dy))).toBeGreaterThanOrEqual(128)
  })
  it('takes what is between two moved boxes along, and leaves other words half way', async () => {
    const { graph } = await tidy(grid(3, 3))
    const moves = movesOf(graph, new Set(['s0-0', 's1-0']), [100, 40])
    expect(moves['a0-0']).toEqual([100, 40])
    expect(moves['a0-1']).toEqual([50, 20])
    expect(moves['a1-0']).toBeUndefined()
  })
  it('is quick enough for a chart of a hundred positions', async () => {
    const large = await tidy(grid(10, 10))
    const began = performance.now()
    arrange(moveBoxes(large.shown, landed(large, new Set(['s5-5']), [300, 180])))
    // Some 20 ms on a desktop; this is only to notice when it becomes something else entirely.
    expect(performance.now() - began).toBeLessThan(4000)
  }, 30_000)
})

describe('editing a chart', () => {
  it('begins with one position, and grows', () => {
    const second = addNode(blankChart(), 'state', [0, 400])
    const question = addNode(second.shown, 'junction', [500, 400])
    const joined = connect(connect(question.shown, 's-1', second.id).shown, second.id, second.id)
    const { shown, graph } = arrange(joined.shown)
    expect(faults(arrange(joined.shown))).toEqual([])
    expect(graph.nodes.map(node => [node.kind, node.mark])).toEqual([['state', 'start'], ['state', null], ['junction', null]])
    expect(Object.keys(shown.drawing.boxes)).toHaveLength(5)
    expect(chartsIn(chartBlock(shown))[0].drawing).toEqual(shown.drawing)
  })
  it('takes the arrows of what is deleted, and a group with one position left', async () => {
    const { shown } = await tidy(grid(3, 3))
    const left = remove(shown, new Set(['s0-0']))
    expect(left.chart.actions.some(action => action.from === 's0-0')).toBe(false)
    expect(left.chart.groups).toEqual([])
    expect(shown.chart.states).toHaveLength(9)
    const drawn = arrange(left)
    expect(Object.keys(drawn.shown.drawing.lines)).toHaveLength(left.chart.actions.length * 2)
    expect(drawn.shown.drawing.boxes).not.toHaveProperty('s0-0')
  })
  it('marks where it starts and who wins', () => {
    const won = setKind(blankChart(), 's-1', 'terminal', 'they').chart.states[0]
    expect(won).toMatchObject({ kind: 'terminal', outcome: { winner: 'they' } })
    expect(setKind({ ...blankChart(), chart: { ...blankChart().chart, states: [won] } }, 's-1', 'middle').chart.states[0]).not.toHaveProperty('outcome')
  })
  it('leads an action somewhere else', async () => {
    const { shown } = await tidy(grid(3, 3))
    const next = arrange(setAction(shown, 'a0-0', { to: 's2-2' }))
    expect(faults(next)).toEqual([])
    expect(next.shown.drawing.boxes['a0-0']).not.toEqual(shown.drawing.boxes['a0-0'])
  })
  it('copies what was picked, with the actions between and new ids', async () => {
    const { shown } = await tidy(grid(3, 3))
    const piece = pieceOf(shown, new Set(['s0-0', 's0-1', 's1-0', 'a0-0']))!
    expect([piece.states.length, piece.actions.map(action => action.id), piece.groups.length]).toEqual([3, ['a0-0'], 1])
    const { shown: twice, ids } = putIn(shown, piece, [2000, 0])
    expect(ids).toHaveLength(3)
    expect(new Set([...twice.chart.states, ...twice.chart.actions, ...twice.chart.groups].map(item => item.id)).size).toBe(9 + 3 + 12 + 1 + 2)
    expect(groupsOf(twice.chart).map(group => group.members.length)).toEqual([2, 2])
    expect(faults(arrange(twice))).toEqual([])
    expect(pieceOf(shown, new Set(['a0-0']))).toBeNull()
  })
  it('keeps clips on their own videos in another chart', () => {
    const clip = { video: 'v1', start: 4, duration: 3 }
    const from: ShownChart = { ...setState(blankChart(), 's-1', { introduced: clip, picture: { video: 'v1', at: 5 } }), videos: { v1: { id: 'video-9', title: 'Nine' } } }
    const into: ShownChart = { ...blankChart(), videos: { v1: { id: 'video-1', title: 'One' } } }
    const { shown } = putIn(into, pieceOf(from, new Set(['s-1']))!, [900, 0])
    expect(shown.videos).toEqual({ v1: { id: 'video-1', title: 'One' }, v2: { id: 'video-9', title: 'Nine' } })
    expect(shown.chart.states[1]).toMatchObject({ introduced: { ...clip, video: 'v2' }, picture: { video: 'v2', at: 5 } })
    expect(Object.keys(putIn(from, pieceOf(from, new Set(['s-1']))!, [900, 0]).shown.videos)).toEqual(['v1'])
  })
  it('takes a clip and its picture from a moment of any video, and leaves no video behind', () => {
    const shown = setClip(blankChart(), 's-1', { videoId: 'video-7', title: 'Seven', at: 61.5 })
    expect(shown.videos).toEqual({ v1: { id: 'video-7', title: 'Seven' } })
    expect(shown.chart.states[0]).toMatchObject({ introduced: { video: 'v1', start: 61.5, duration: 10 }, picture: { video: 'v1', at: 61.5 } })
    const pictured = setPicture(shown, 's-1', { videoId: 'video-8', title: 'Eight', at: 9 })
    expect(pictured.chart.states[0]).toMatchObject({ introduced: { video: 'v1' }, picture: { video: 'v2', at: 9 } })
    const none = setClip(pictured, 's-1', null)
    expect(none.videos).toEqual({})
    expect(Object.keys(none.chart.states[0])).toEqual(Object.keys(blankChart().chart.states[0]))
    // The video of a clip that stays keeps its name, which other clips go by.
    const second = addNode(pictured, 'state', [0, 500])
    expect(remove(setClip(second.shown, second.id, { videoId: 'video-8', title: 'Eight', at: 3 }), new Set(['s-1'])).videos).toEqual({ v2: { id: 'video-8', title: 'Eight' } })
  })
  it('makes groups, moves positions between them, and drops one that is left with too few', async () => {
    const { shown } = await tidy(grid(4, 2))
    const { shown: two, id } = addGroup(shown, new Set(['s0-1', 's0-2', 's0-3', 'a0-0']))
    // The first group had s0-0 and s0-1, and one is not a group.
    expect(groupsOf(two.chart).map(({ name, members }) => [name, members])).toEqual([['New group', ['s0-1', 's0-2', 's0-3']]])
    expect(groupsOf(nameGroup(two, id, 'Passing').chart)[0].name).toBe('Passing')
    expect(groupsOf(setGroup(two, new Set(['s0-0']), id).chart)[0].members).toHaveLength(4)
    expect(setGroup(two, new Set(['s0-1', 's0-2']), null).chart.groups).toEqual([])
    expect(arrange(two).placed.boxes.get(id)).toBeDefined()
  })
  it('joins an inserted chart to the boxes that are in both', async () => {
    const [ours, theirs] = [await tidy(grid(4, 3)), await tidy(grid(4, 3))]
    const named = (shown: ShownChart, names: Record<string, string>) => ({ ...shown, chart: { ...shown.chart, states: shown.chart.states.map(state => ({ ...state, name: names[state.id] ?? `${state.name} there` })) } })
    // Two of theirs are ours too, whatever the letters' size; a move between them is there already.
    const other = named(theirs.shown, { 's0-0': ' position 0', 's1-0': 'POSITION 4' })
    const piece = pieceOf(other, new Set(other.chart.states.map(state => state.id)))!
    const twins = twinsOf(ours.shown, piece)
    expect(twins.map(({ id, here }) => [id, here])).toEqual([['s0-0', 's0-0'], ['s1-0', 's1-0']])
    const shared = other.chart.actions.filter(action => action.from === 's0-0' && action.to === 's1-0').length
    expect(shared).toBe(1)

    const { shown, ids } = putIn(ours.shown, piece, [3000, 0], new Map(twins.map(({ id, here }) => [id, here])))
    expect(ids).toHaveLength(10)
    expect(shown.chart.states).toHaveLength(22)
    expect(shown.chart.states.slice(0, 12)).toEqual(ours.shown.chart.states)
    expect(shown.chart.actions).toHaveLength(ours.shown.chart.actions.length * 2 - shared)
    // Their group had the joined box and one more, which alone is not a group.
    expect(shown.chart.groups).toEqual(ours.shown.chart.groups)
    const settled = arrange(shown)
    expect(faults(settled)).toEqual([])
    for (const [id, box] of ours.placed.boxes) expect(settled.placed.boxes.get(id)).toEqual(box)

    const apart = putIn(ours.shown, piece, [3000, 0])
    expect(apart.shown.chart.states).toHaveLength(24)
    expect(faults(arrange(apart.shown))).toEqual([])
  })
  it('does not take two boxes nobody has named for the same one', () => {
    const one = addNode(addNode(blankChart(), 'state', [0, 400]).shown, 'state', [0, 800]).shown
    expect(twinsOf(one, pieceOf(one, new Set(one.chart.states.map(state => state.id)))!).map(twin => twin.name)).toEqual(['Starting position'])
  })
  it('undoes a word at once, and one step at a time', () => {
    const typed = step(step(step(begun('a'), 'b', 'name'), 'bc', 'name'), 'd')
    const back = undone(typed)!
    expect(back.now).toBe('bc')
    expect(undone(back)!.now).toBe('a')
    expect(undone(undone(back)!)).toBeNull()
    expect(redone(redone(undone(back)!)!)!.now).toBe('d')
    expect(redone(step(back, 'x'))).toBeNull()
  })
})
