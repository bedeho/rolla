import ELK from 'elkjs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Part } from '../src/renderer/src/agent-chart/graph'
import { drawPages, layPages, pagesOf, type Printed, printable } from '../src/renderer/src/agent-chart/print/pages'
import { SMALLEST } from '../src/renderer/src/agent-chart/print/linked'
import { codeOf, fit, FONT, letter, overlines, roomOn, shorten } from '../src/renderer/src/agent-chart/print/paper'
import { sheetRoom } from '../src/renderer/src/agent-chart/print/tiled'
import { endsOf, type Walk } from '../src/renderer/src/agent-chart/print/walk'
import { widthOf } from '../src/renderer/src/agent-chart/words'
import type { AgentChart, ChartAction, ChartState } from '../src/shared/agent-chart'
import { chartPagesHtml, chartPrintouts, exportName, freeNames, printoutName } from '../src/shared/chart-pages'

const clip = { video: 'v1', start: 10, duration: 5 }
const state = (id: string, more: Partial<ChartState> = {}): ChartState => ({ id, name: `Position ${id}`, description: '', kind: 'middle', you: '', they: '', introduced: clip, picture: { video: 'v1', at: 12 }, places: [], ...more })
const action = (from: string, to: string, more: Partial<ChartAction> = {}): ChartAction => ({ id: `${from}-${to}`, name: `Go from ${from} to ${to}`, actor: 'you', from, to, condition: null, shown: clip, preview: clip, notes: [], ...more })
const chartOf = (states: ChartState[], actions: ChartAction[], questions: string[] = []): AgentChart => ({ title: 'Test chart', summary: '', players: { you: '', they: '' }, left_out: [], doubts: [], groups: [], states, actions, junctions: questions.map(id => ({ id, name: `Question ${id}?`, decided_by: 'they', places: [] })) })

const elk = new ELK()
async function print(chart: AgentChart, { starts, pictures = true, part, loops }: { starts?: string[]; pictures?: boolean; part?: Part; loops?: boolean } = {}): Promise<{ printed: Printed; walk: Walk; starts: readonly string[] }> {
  const { graph, walk, starts: all, about } = printable({ version: 1, chart, videos: {} } as Parameters<typeof printable>[0], part, loops)
  const chosen = starts ?? all
  return { walk, starts: chosen, printed: await layPages(elk, { graph, walk, starts: chosen, about, title: chart.title, heading: part && 'id' in part ? `About ${part.id}` : null, credit: 'From Something by Someone', pictures: pictures ? new Map(chart.states.map(({ id }) => [id, 'data:image/gif;base64,R0lGODlhAQABAAAAACw='])) : null }) }
}
interface Area { x: number; y: number; w: number; h: number }
const meet = (a: Area, b: Area) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const within = (a: Area, b: Area) => a.x >= b.x - 0.1 && a.y >= b.y - 0.1 && a.x + a.w <= b.x + b.w + 0.1 && a.y + a.h <= b.y + b.h + 0.1

/** What has to hold for any chart: nothing cut, nothing missing, and every green card leads to where it says. */
async function check({ printed, walk, starts }: Awaited<ReturnType<typeof print>>): Promise<void> {
  const { linked, tiled } = printed
  const met = walk.reachable(starts)
  const wanted = new Set(met.flatMap(id => walk.choiceOf(id).map(one => one.id)))
  const [first, second] = await drawPages(printed, ['linked', 'tiled'])

  const before = linked.map ? 2 : 1
  const shown = new Set<string>()
  const places = new Map<string, string>()
  linked.pages.forEach(({ pieces, placed, boxes, room, scale, turn, actions }, index) => {
    const { svg } = first.pages[index + before - 1]
    expect(scale).toBeGreaterThanOrEqual(SMALLEST - 1e-6)
    expect(within({ x: 0, y: 0, w: room.w * scale, h: room.h * scale }, { x: 0, y: 0, ...roomOn(turn) })).toBe(true)
    const all = [...placed.boxes.values()]
    for (const [at, one] of all.entries()) {
      expect(within(one, room)).toBe(true)
      for (const other of all.slice(at + 1)) expect(meet(one, other)).toBe(false)
    }
    for (const id of boxes.keys()) expect(svg).toContain(`data-id="${id}"`)
    for (const { id } of actions) shown.add(id)
    for (const { id, part } of pieces) if (part === 1) { expect(places.has(id)).toBe(false); places.set(id, codeOf(linked.spots.get(id)!)) }
    for (const id of endsOf(walk, actions)) {
      if (!walk.choiceOf(id).length && !starts.includes(id)) continue
      const spot = linked.spots.get(id)!
      expect(linked.pages[spot.page - before].pieces.some(piece => piece.id === id && piece.part === 1)).toBe(true)
      if (spot.page !== index + before) expect(svg.toLowerCase()).toContain(`page ${spot.page}, position ${spot.letter.toLowerCase()}`)
    }
  })
  expect(shown).toEqual(wanted)
  const codes = [...places.values()].filter(code => /[A-Z]/.test(code))
  expect(new Set(codes).size).toBe(codes.length)

  for (const { w, h } of tiled.tiles) expect(within({ x: 0, y: 0, w, h }, { x: 0, y: 0, ...sheetRoom(tiled.turn) })).toBe(true)
  for (const [id, box] of tiled.placed.boxes) {
    const on = tiled.tiles.flatMap((tile, index) => (within(box, tile) ? [index] : []))
    expect(on).toHaveLength(1)
    expect(second.pages[on[0] + second.pages.length - tiled.tiles.length].svg).toContain(`data-id="${id}"`)
  }
  for (const id of [...met, ...wanted]) expect(tiled.placed.boxes.has(id)).toBe(true)
  for (const [id, from, to] of tiled.links) {
    const line = tiled.placed.lines.get(id)!
    for (const [[x, y], box] of [[line[0], tiled.placed.boxes.get(from)!], [line.at(-1)!, tiled.placed.boxes.get(to)!]] as const) expect(within({ x, y, w: 0, h: 0 }, { x: box.x - 1.5, y: box.y - 1.5, w: box.w + 3, h: box.h + 3 })).toBe(true)
    line.slice(1).forEach(([x, y], index) => expect(Math.min(Math.abs(x - line[index][0]), Math.abs(y - line[index][1]))).toBeLessThan(0.5))
  }
}

/** Two starts, a question, a circle, and an end. */
const small = chartOf(
  [state('a', { kind: 'initial' }), state('b'), state('c'), state('d', { kind: 'terminal', outcome: { winner: 'you', type: 'submission' } }), state('e', { kind: 'initial' })],
  [action('a', 'b'), action('a', 'q'), action('q', 'c', { actor: 'they' }), action('q', 'd'), action('b', 'a'), action('c', 'b'), action('e', 'c')], ['q'])
/** `depth` positions in a row, each with three moves. */
const large = (depth: number): AgentChart => {
  const ids = Array.from({ length: depth }, (_, index) => `n${index}`)
  return chartOf(ids.map((id, index) => state(id, index ? {} : { kind: 'initial' })), ids.flatMap((id, index) => [1, 2, 5].flatMap(step => (ids[index + step] ? [action(id, ids[index + step])] : []))))
}

describe('what a chart is printed from', () => {
  it('starts at the starts, and goes through a question to what it leads to', () => {
    const { walk } = printable({ version: 1, chart: small, videos: {} } as Parameters<typeof printable>[0])
    expect(walk.starts).toEqual(['a', 'e'])
    expect(walk.choiceOf('a').map(({ id }) => id).sort()).toEqual(['a-b', 'a-q', 'q-c', 'q-d'])
    expect(walk.reachable(['a']).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(walk.waysOut('a').map(way => way.map(({ id }) => id).sort())).toEqual([['a-b'], ['a-q', 'q-c'], ['a-q', 'q-d']])
  })
  it('finds somewhere to start in any chart, and between them the starts lead to every box', () => {
    for (const [chart, starts] of [
      [chartOf([state('a'), state('b'), state('c')], [action('a', 'b')]), ['a', 'c']],
      [chartOf([state('a'), state('b')], [action('a', 'b'), action('b', 'a')]), ['a']],
      [chartOf([state('a', { kind: 'initial' }), state('b'), state('c')], [action('a', 'a'), action('b', 'c'), action('c', 'b')]), ['a', 'b']],
      [chartOf([state('a')], [action('q', 'a')], ['q']), ['q']],
    ] as Array<[AgentChart, string[]]>) expect(printable({ version: 1, chart, videos: {} } as Parameters<typeof printable>[0]).walk.starts).toEqual(starts)
  })
  it('takes a choice apart into single ways, each from the position to an end and none left out', () => {
    const states = [state('a'), state('x'), state('y')]
    const waysOf = (chart: AgentChart) => { const { walk } = printable({ version: 1, chart, videos: {} } as Parameters<typeof printable>[0]); return walk.waysOut('a').map(way => way.map(({ id }) => id)) }
    // Two moves to the same question: the second is not without an answer.
    expect(waysOf(chartOf(states, [action('a', 'q'), action('a', 'q', { id: 'other' }), action('q', 'x'), action('q', 'y')], ['q']))).toEqual([['a-q', 'q-x'], ['a-q', 'q-y'], ['other', 'q-x']])
    // Questions that only lead to each other.
    expect(waysOf(chartOf(states, [action('a', 'x'), action('a', 'q'), action('q', 'p'), action('p', 'q')], ['q', 'p']))).toEqual([['a-x'], ['a-q', 'q-p', 'p-q']])
  })
})

describe('printing what is on show', { timeout: 30_000 }, () => {
  const of = (part: Part, loops = true) => {
    const { graph, starts, about } = printable({ version: 1, chart: { ...small, actions: [...small.actions, action('b', 'b')] }, videos: {} } as Parameters<typeof printable>[0], part, loops)
    return { nodes: graph.nodes.map(({ id }) => id).sort().join(''), loops: graph.actions.some(({ id }) => id === 'b-b'), starts, about }
  }
  it('takes only the part that is on show, and loops only if they are', () => {
    expect(of({ of: 'all' })).toEqual({ nodes: 'abcdeq', loops: true, starts: ['a', 'e'], about: null })
    expect(of({ of: 'all' }, false).loops).toBe(false)
    expect(of({ of: 'after', id: 'c' }, false)).toEqual({ nodes: 'abcdq', loops: false, starts: ['c'], about: null })
    expect(of({ of: 'around', id: 'c' }, false)).toEqual({ nodes: 'abceq', loops: false, starts: ['a', 'e'], about: 'c' })
    expect(of({ of: 'around', id: 'b' }, false).loops).toBe(true)
  })
  it('prints every position of any part, and marks the one it is about', async () => {
    for (const { id } of small.states) for (const kind of ['after', 'around'] as const) {
      const result = await print(small, { part: { of: kind, id } })
      await check(result)
      const [{ pages }, { pages: sheets }] = await drawPages(result.printed, ['linked', 'tiled'])
      for (const printed of [pages, sheets]) {
        const svg = printed.map(page => page.svg).join('')
        expect(svg).toContain(`About ${id}`)
        expect(svg.includes('This position')).toBe(kind === 'around')
        expect(/Start( here|, or)/.test(svg)).toBe(kind === 'after')
      }
    }
    // Reached from so many positions that it takes several pages, and nothing follows from it.
    const many = Array.from({ length: 30 }, (_, index) => `m${index}`)
    await check(await print(chartOf([...many, 'end'].map(id => state(id)), many.map(id => action(id, 'end'))), { part: { of: 'around', id: 'end' } }))
  })
})

// A page is laid out many times before it is settled, which takes a slow computer a while.
describe('the pages', { timeout: 30_000 }, () => {
  /** On several pages, laid out once for the tests that need it. */
  let long: ReturnType<typeof print>
  beforeAll(() => { long = print(large(16)) })
  it('prints a small chart on one page each way, without codes or a page about the others', async () => {
    const result = await print(small)
    await check(result)
    expect(pagesOf(result.printed, 'linked')).toHaveLength(1)
    const [{ pages: [{ svg }] }] = await drawPages(result.printed, ['linked'])
    expect(svg).toContain('Start here')
    expect(svg).not.toContain('Go to page')
  })
  it('keeps every position whole and every green card right, for each choice of starts and with or without pictures', async () => {
    for (const pictures of [true, false]) for (const starts of [undefined, ['a'], ['e']]) await check(await print(small, { starts, pictures }))
  })
  it('does so on several pages too', async () => {
    await check(await long)
    await check(await print(large(16), { pictures: false }))
  })
  it('puts a page about the others first when there are several', async () => {
    const { printed } = await long
    const [linked, tiled] = [pagesOf(printed, 'linked'), pagesOf(printed, 'tiled')]
    expect(linked.length).toBeGreaterThan(2)
    expect(tiled).toHaveLength(printed.tiled.tiles.length + 1)
    const [first, second] = await drawPages(printed, ['linked', 'tiled'])
    expect(first.pages[0].svg).toContain('Where everything is')
    expect(first.pages[1].svg).toContain(`Page 2 of ${linked.length}`)
    expect(second.pages[0].svg).toContain('How to lay it out')
  })
  it('goes on on another page with a choice that is too large for one', async () => {
    const ends = Array.from({ length: 30 }, (_, index) => `e${index}`)
    const result = await print(chartOf([state('a', { kind: 'initial' }), ...ends.map(id => state(id))], ends.map(id => action('a', id))))
    await check(result)
    const parts = result.printed.linked.pages.flatMap(({ pieces }) => pieces)
    expect(parts.length).toBeGreaterThan(1)
    expect(new Set(parts.map(({ id }) => id))).toEqual(new Set(['a']))
    const [{ pages }] = await drawPages(result.printed, ['linked'])
    expect(pages[1].svg).toContain('More on page')
    expect(pages[2].svg).toContain('More from 2A')
  })
  it('prints odd charts too: circles, a box on its own, only questions, and the longest words there can be', async () => {
    const word = 'x'.repeat(160)
    const words = 'Grip the far sleeve and keep the elbow in '.repeat(6).slice(0, 240)
    for (const chart of [
      chartOf([state('a')], []),
      chartOf([state('a'), state('b'), state('c')], [action('a', 'b'), action('b', 'a'), action('a', 'a')]),
      chartOf([state('a')], [action('q', 'p'), action('p', 'q'), action('p', 'a')], ['q', 'p']),
      chartOf([state('a', { name: word }), state('b', { name: words.slice(0, 160), entries: [words, word] } as Partial<ChartState>)], [action('a', 'b', { name: words, condition: { text: words, about: 'they' } as unknown as ChartAction['condition'] }), action('b', 'a', { name: 'y'.repeat(240) })]),
    ]) await check(await print(chart))
  })
})

describe('words on paper', () => {
  it('never lets a line be wider than its box, or a box be taller than a page', () => {
    for (const text of ['Closed guard', 'x'.repeat(400), 'one two three '.repeat(80)]) {
      const lines = fit(text, 140, FONT.name)
      expect(lines.length).toBeLessThanOrEqual(18)
      for (const line of lines) expect(widthOf(line, FONT.name)).toBeLessThanOrEqual(141)
      expect(widthOf(shorten(text, 100, FONT.name), FONT.name)).toBeLessThanOrEqual(100)
    }
  })
  it('counts on after Z, and says where the chart is from once', () => {
    expect([0, 25, 26, 52].map(letter)).toEqual(['A', 'Z', 'AA', 'BA'])
    expect(overlines('The Double Guard Pull System', 'From The Double Guard Pull System by Tommi Pulkkanen')).toEqual(['The Double Guard Pull System by Tommi Pulkkanen'])
    expect(overlines('My escapes', 'From Pin Escapes by Someone')).toEqual(['My escapes', 'From Pin Escapes by Someone'])
    expect(overlines('My own', '')).toEqual(['My own'])
  })
})

describe('the files', () => {
  it('names them so that they are told apart, and can be saved anywhere', () => {
    expect(printoutName('Half guard', 'linked')).toBe('Half guard - linked pages')
    expect(printoutName('Half guard', 'tiled')).toBe('Half guard - one big sheet')
    expect(printoutName('a/b: c?', 'linked')).not.toMatch(/[/:?\\]/)
    // A picture has the title alone.
    expect(exportName('Half guard: in and out of "Z"')).toBe('Half guard in and out of Z')
    expect(exportName(' ?. ')).toBe('Flow chart')
    expect(freeNames(['A', 'B'], () => false)).toEqual(['A', 'B'])
    expect(freeNames(['A', 'B'], name => name === 'B' || name === 'A 2')).toEqual(['A 3', 'B 3'])
  })
  it('takes only pages from the window', () => {
    const good = [{ way: 'linked', pages: [{ turn: 'portrait', svg: '<svg xmlns="x"></svg>' }] }]
    expect(chartPrintouts(good)).toEqual(good)
    for (const bad of [null, [], {}, [{ way: 'other', pages: good[0].pages }], [{ way: 'linked', pages: [] }], [{ way: 'linked', pages: [{ turn: 'sideways', svg: '<svg></svg>' }] }], [{ way: 'linked', pages: [{ turn: 'portrait', svg: '<p>' }] }], [good[0], good[0]]]) expect(() => chartPrintouts(bad)).toThrow()
  })
  it('gives each page its own size on paper', () => {
    const html = chartPagesHtml('A <b>', [{ turn: 'portrait', svg: '<svg>1</svg>' }, { turn: 'landscape', svg: '<svg>2</svg>' }], '')
    expect(html).not.toContain('<b>')
    expect(html).toContain('@page portrait{size:210mm 297mm')
    expect(html).toContain('@page landscape{size:297mm 210mm')
    expect(html.indexOf('<svg>1')).toBeLessThan(html.indexOf('<svg>2'))
  })
})
