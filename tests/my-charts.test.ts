import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/database'
import { fromFlowChart } from '../src/main/drawn-chart'
import { MyCharts } from '../src/main/my-charts'
import { graphOf, groupsOf } from '../src/renderer/src/agent-chart/graph'
import { chartBlock, type ShownChart } from '../src/shared/agent-chart'
import { type FlowChart, flowChartMermaid } from '../src/shared/flow-chart'
import type { Citation } from '../src/shared/types'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))

const clip = { video: 'v1', start: 10, duration: 5 }
const made = (title: string, videoId = 'video-1'): ShownChart => ({
  version: 1, videos: { v1: { id: videoId, title: 'Volume 1' } },
  chart: {
    title, summary: '', players: { you: '', they: '' }, junctions: [], groups: [], left_out: [], doubts: [],
    states: [
      { id: 'end', name: 'On top', description: '', kind: 'terminal', you: '', they: '', introduced: clip, picture: { video: 'v1', at: 30 }, outcome: { winner: 'you', type: 'points' }, places: [] },
      { id: 'start', name: 'Guard', description: '', kind: 'initial', you: '', they: '', introduced: clip, picture: { video: 'v1', at: 12 }, places: [] },
    ],
    actions: [{ id: 'sweep', name: 'Sweep', actor: 'you', from: 'start', to: 'end', condition: null, shown: clip, preview: clip, notes: [] }],
  },
})
const OLD: FlowChart = {
  title: 'Half guard', scope: 'You are on the bottom.', layers: [{ system: 'Kimura', inside: 'Bottom' }],
  positions: [
    { id: 'move1', name: 'Half guard', clip: 'c1', start: true, system: 'Bottom', noRule: { prefers: 'the sweep' } },
    { id: 'B', name: 'They post', clip: 'c2', system: 'Bottom' },
    { id: 'C', name: 'Kimura grip', yours: true, system: 'Kimura' },
    { id: 'D', name: 'Shoulder locked', clip: 'c1', ending: { kind: 'finish' }, system: 'Kimura' },
    { id: 'E', name: 'They pass', ending: { kind: 'finish' } },
    { id: 'F', name: 'On top', ending: { kind: 'untaught' } },
  ],
  moves: [
    { from: 'move1', to: 'B', actor: 'opponent', action: 'Posts a hand' }, { from: 'B', to: 'C', actor: 'you', action: 'Takes the wrist' }, { from: 'C', to: 'D', actor: 'you', action: 'Turns the arm' },
    { from: 'B', to: 'E', actor: 'opponent', action: 'Cuts the knee' }, { from: 'move1', to: 'F', actor: 'you', action: 'Sweeps' },
  ],
}
const CITATIONS: Citation[] = [{ id: 'c1', videoId: 'video-1', startMs: 5000, endMs: 9000, excerpt: '' }, { id: 'c2', videoId: 'video-2', startMs: 7000, endMs: 7000, excerpt: '' }]

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-my-charts-')); roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const covers = join(root, 'chart-covers')
  const open = () => new MyCharts(db, covers, async (source, id, folder) => {
    if (source.includes('broken')) return null
    writeFileSync(join(folder, `${id}.jpg`), 'picture')
    return join(folder, `${id}.jpg`)
  })
  return { db, covers, open, charts: open() }
}
const details = (name: string, more: { coverId?: string | null; labelIds?: string[] } = {}) => ({ name, coverId: null, labelIds: [], ...more })

describe('a chart made one’s own', () => {
  it('has the name it was given, and remembers what it was copied from', () => {
    const { charts } = setup()
    const mine = charts.create(made('Double guard'), details('  My   system ', { labelIds: ['technique:sweep', 'technique:sweep'] }))
    expect(mine).toMatchObject({ name: 'My system', origin: 'Double guard', cover: null, labelIds: ['technique:sweep'], positions: 2, actions: 1, still: { videoId: 'video-1', atMs: 12_000 } })
    expect(charts.get(mine.id)!.chart.title).toBe('My system')
    expect(() => charts.create(made('Double guard'), details('  '))).toThrow('Give the flow chart a name')
    expect(charts.list()).toHaveLength(1)
  })
  it('stays when the instructional it came from is deleted', () => {
    const { db, charts } = setup()
    const course = db.createInstructional('The Double Guard')
    db.addChart(course.id, made('Double guard'))
    const { ref } = charts.rollas().charts[0]
    const mine = charts.create(charts.rollaChart(ref)!, details('Mine'))
    db.deleteInstructional(course.id)
    expect(charts.rollas().charts).toEqual([])
    expect(charts.rollaChart(ref)).toBeNull()
    expect(charts.get(mine.id)!.chart.states).toHaveLength(2)
  })
  it('keeps what is changed in the editor, under its own name', () => {
    const { charts } = setup()
    const { id } = charts.create(made('Double guard'), details('Mine'))
    const shown = charts.get(id)!
    const drawing = { direction: 'DOWN' as const, boxes: { start: [0, 0] as [number, number] }, lines: {} }
    charts.save(id, { ...shown, chart: { ...shown.chart, states: shown.chart.states.slice(1), actions: [] }, drawing })
    expect(charts.list()[0]).toMatchObject({ name: 'Mine', positions: 1, actions: 0 })
    expect(charts.get(id)).toMatchObject({ chart: { title: 'Mine' }, drawing })
    expect(() => charts.save(id, {} as ShownChart)).toThrow('can’t be saved')
    expect(() => charts.save('gone', shown)).toThrow('no longer there')
  })
  it('can be given another name, cover and labels, and loses a label that is deleted', () => {
    const { db, charts } = setup()
    const label = db.createLabel({ kind: 'other', name: 'Competition' })
    const { id } = charts.create(made('Double guard'), details('Mine', { labelIds: ['technique:sweep', label.id] }))
    expect(charts.update(id, details('Ours', { labelIds: [label.id, 'technique:guard'] }))).toMatchObject({ name: 'Ours', labelIds: [label.id, 'technique:guard'] })
    db.deleteLabel(label.id)
    expect(charts.list()[0].labelIds).toEqual(['technique:guard'])
    charts.remove(id)
    expect(charts.list()).toEqual([])
    expect(() => charts.update(id, details('Gone'))).toThrow('no longer there')
  })
})

describe('covers', () => {
  it('are kept for as long as a chart has them', async () => {
    const { covers, charts } = setup()
    const first = await charts.addCover('/pictures/one.png'); const second = await charts.addCover('/pictures/two.png')
    const a = charts.create(made('A'), details('A', { coverId: first.id })); const b = charts.create(made('A'), details('B', { coverId: first.id }))
    expect(a.cover).toEqual(first)
    charts.update(a.id, details('A', { coverId: second.id }))
    expect(existsSync(first.path)).toBe(true)
    charts.remove(b.id)
    expect(readdirSync(covers)).toEqual([`${second.id}.jpg`])
    await expect(charts.addCover('/pictures/broken.png')).rejects.toThrow('couldn’t read that picture')
  })
  it('that were never saved go at the next start, and one that is not there is not kept', async () => {
    const { covers, charts, open } = setup()
    const kept = await charts.addCover('/pictures/one.png'); await charts.addCover('/pictures/two.png')
    charts.create(made('A'), details('A', { coverId: kept.id }))
    open()
    expect(readdirSync(covers)).toEqual([`${kept.id}.jpg`])
    expect(charts.create(made('A'), details('B', { coverId: '../../library' })).cover).toBeNull()
  })
  it('does not mind a folder that is empty or missing', () => {
    const { covers, open } = setup()
    expect(open().list()).toEqual([])
    mkdirSync(covers)
    expect(open().list()).toEqual([])
  })
})

describe('the charts Rolla made', () => {
  it('are told once each, wherever they are, and drawings that were not made from data are counted', () => {
    const { db, charts } = setup()
    const course = db.createInstructional('The Double Guard')
    db.addChart(course.id, made('Double guard'), '2026-12-01T10:00:00.000Z')
    const session = db.createSession('What to do from half guard')
    db.addMessage(session.id, 'user', 'Draw ```mermaid\nflowchart TD\n``` please')
    db.addMessage(session.id, 'assistant', `Here:\n\n${chartBlock(made('Double guard'))}\n\nand\n\n\`\`\`mermaid\n${flowChartMermaid(OLD)}\n\`\`\`\n\n\`\`\`mermaid\nflowchart TD\n  a[One] --> b[Two]\n\`\`\``, CITATIONS)
    const { charts: list, older } = charts.rollas()
    expect(older).toBe(1)
    expect(list.map(({ title, from }) => [title, from.kind, from.title])).toEqual([['Half guard', 'conversation', 'What to do from half guard'], ['Double guard', 'instructional', 'The Double Guard']])
    expect(list.map(({ ref }) => charts.rollaChart(ref)!.chart.title)).toEqual(['Half guard', 'Double guard'])
    expect(charts.rollaChart('message:gone:0')).toBeNull()
  })
})

describe('a chart from before the chart agent', () => {
  const { chart, videos } = fromFlowChart(OLD, CITATIONS, id => ({ 'video-1': 'Volume 1' })[id])
  const state = (id: string) => chart.states.find(item => item.id === id)!
  it('keeps its positions, clips and moves', () => {
    expect(videos).toEqual({ v1: { id: 'video-1', title: 'Volume 1' }, v2: { id: 'video-2', title: '' } })
    expect(state('move1')).toMatchObject({ kind: 'initial', introduced: { video: 'v1', start: 5, duration: 4 }, picture: { video: 'v1', at: 5 }, description: expect.stringContaining('prefers the sweep') })
    expect(state('B').introduced).toEqual({ video: 'v2', start: 7, duration: 1 })
    expect(state('C')).not.toHaveProperty('introduced')
    expect(chart.actions.map(({ name, actor, from, to }) => [actor, name, from, to])).toEqual(OLD.moves.map(move => [move.actor === 'you' ? 'you' : 'they', move.action, move.from, move.to]))
  })
  it('says who won by who made the last move', () => {
    expect(state('D').outcome!.winner).toBe('you')
    expect(state('E').outcome!.winner).toBe('they')
    expect(state('F')).toMatchObject({ kind: 'middle', description: 'Not taught further.' })
  })
  it('has an id of its own for everything, and its systems as groups', () => {
    const ids = [...chart.states, ...chart.actions, ...chart.groups].map(item => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(groupsOf(chart).map(({ name, members }) => [name, members])).toEqual([['Kimura', ['C', 'D']], ['Bottom', ['move1', 'B']]])
  })
  it('offers a clip only where there is one', () => {
    const graph = graphOf(chart, { part: { of: 'all' }, closed: false, turned: new Set(), loops: true })
    expect(graph.nodes.filter(node => node.plays).map(node => node.id).sort()).toEqual(['B', 'D', 'move1'])
    expect(graph.actions.some(action => action.plays)).toBe(false)
  })
})
