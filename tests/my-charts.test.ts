import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/database'
import { MyCharts } from '../src/main/my-charts'
import { graphOf } from '../src/renderer/src/agent-chart/graph'
import { chartBlock, type ShownChart } from '../src/shared/agent-chart'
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
    const { ref } = charts.rollas()[0]
    const mine = charts.create(charts.rollaChart(ref)!, details('Mine'))
    db.deleteInstructional(course.id)
    expect(charts.rollas()).toEqual([])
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
  it('are told once each, wherever they are', () => {
    const { db, charts } = setup()
    const course = db.createInstructional('The Double Guard')
    db.addChart(course.id, made('Double guard'), '2026-12-01T10:00:00.000Z')
    const session = db.createSession('What to do from half guard')
    db.addMessage(session.id, 'user', 'Draw me one')
    db.addMessage(session.id, 'assistant', `Here:\n\n${chartBlock(made('Double guard'))}\n\nand\n\n${chartBlock(made('Half guard'))}`)
    const list = charts.rollas()
    expect(list.map(({ title, from }) => [title, from.kind, from.title])).toEqual([['Half guard', 'conversation', 'What to do from half guard'], ['Double guard', 'instructional', 'The Double Guard']])
    expect(list.map(({ ref }) => charts.rollaChart(ref)!.chart.title)).toEqual(['Half guard', 'Double guard'])
    expect(charts.rollaChart('message:gone:0')).toBeNull()
  })
})

it('offers a clip only where there is one', () => {
  const { chart } = made('Double guard')
  const [end, start] = chart.states
  const [sweep] = chart.actions
  const bare = { ...chart, states: [{ ...end, introduced: undefined }, start], actions: [{ ...sweep, shown: undefined, preview: undefined }] }
  const graph = graphOf(bare, { part: { of: 'all' }, closed: false, turned: new Set(), loops: true })
  expect(graph.nodes.filter(node => node.plays).map(node => node.id)).toEqual(['start'])
  expect(graph.actions.some(action => action.plays)).toBe(false)
})
