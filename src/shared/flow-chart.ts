// A flow chart as data. A chart has two building blocks: a position (what a paused frame would show)
// and a move (who does what, and the position it leads to). There is no decision box and no written
// condition. A condition you can see is a different position, so what the opponent does is a move of
// theirs, leading to a position of its own with your answer to it. That leaves you at most one move
// from any position, unless the instructor shows several and never says how to choose; the position
// then says so. Positions belong to systems, each of which can be folded into one card.
// The analyst supplies this data, the checks below decide whether it is a sound chart, and
// flowChartMermaid turns it into the drawing.
import { z } from 'zod'

const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^"|[\]{}<>\r\n]*$/, 'must not contain quotes, bars, brackets or line breaks')
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,30}$/)

const endingSchema = z.discriminatedUnion('kind', [
  /** The exchange is over: a submission, a pin or the back. */
  z.object({ kind: z.literal('finish') }),
  /** The instructor stops here. */
  z.object({ kind: z.literal('untaught') }),
  /** More is taught, and the reader had it taken off the chart. */
  z.object({ kind: z.literal('cut') }),
])

const positionSchema = z.strictObject({
  id,
  /** What a paused frame shows: where both people are and who controls what. */
  name: text(90),
  /** The passage that shows it, by citation id. Only a position the reader added can be without one. */
  clip: z.string().min(1).optional(),
  /** The reader added it in their own words: nothing in the instructional shows it. */
  yours: z.boolean().optional(),
  start: z.boolean().optional(),
  /** The system it belongs to: a frame that folds into one card. It carries no moves of its own. */
  system: text(30).optional(),
  /** Several of your moves are taught from here and nothing says which to pick, except perhaps what the instructor likes. */
  noRule: z.strictObject({ prefers: text(20).optional() }).optional(),
  ending: endingSchema.optional(),
})

const moveSchema = z.strictObject({
  from: id,
  to: id,
  actor: z.enum(['you', 'opponent']),
  action: text(70),
  /** The passage that teaches it, by citation id. Only a move the reader added can be without one. */
  source: z.string().min(1).optional(),
  yours: z.boolean().optional(),
})

export const flowChartSchema = z.object({
  title: text(40),
  /** Whose side "you" is, and the exchange covered. */
  scope: z.string().trim().min(1).max(240),
  /** Systems that sit inside another one, which then holds them beside its own positions. */
  layers: z.array(z.strictObject({ system: text(30), inside: text(30) })).optional(),
  positions: z.array(positionSchema).min(1),
  moves: z.array(moveSchema),
  /** What the reader asked to have changed, in their words, oldest first. */
  changes: z.array(z.string()).optional(),
})

/** Every system on a chart, outer ones before those inside them, each with the one it sits in. */
export function systemsOf(chart: Pick<z.infer<typeof flowChartSchema>, 'positions' | 'layers'>): { name: string; inside: string | null }[] {
  const inside = new Map(chart.layers?.map(layer => [layer.system, layer.inside]))
  const found = new Map<string, string | null>()
  const add = (name: string, under: string[] = []) => {
    if (found.has(name) || under.includes(name)) return
    const outer = inside.get(name) ?? null
    if (outer) add(outer, [...under, name])
    found.set(name, outer)
  }
  for (const position of chart.positions) if (position.system) add(position.system)
  return [...found].map(([name, outer]) => ({ name, inside: outer }))
}

/** Everything drawn for one request. Whatever is connected is one chart; several share no position. */
export const flowChartSetSchema = z.object({
  charts: z.array(flowChartSchema).min(1).max(8),
  /** Chapters in scope that no chart shows, each with the reason. */
  leftOut: z.array(z.object({ chapter: z.string().min(1), why: z.string().trim().min(1) })).default([]),
})

export type FlowPosition = z.infer<typeof positionSchema>
export type FlowMove = z.infer<typeof moveSchema>
export type FlowChart = z.infer<typeof flowChartSchema>
export type FlowChartSet = z.infer<typeof flowChartSetSchema>

/** More positions than this do not fit on one readable drawing, so a larger chart is divided into systems of at most this many. */
export const MAX_POSITIONS = 18

export interface Passage { videoId: string; startMs: number; endMs: number }
export interface Chapter { videoId: string; title: string; startMs: number; endMs: number }

/** What can be checked without judging the technique. Whether a move is possible from its position is not among them. */
export type FlowTest = 'moves' | 'unambiguous' | 'sourced' | 'complete' | 'closed'
export interface FlowProblem { test: FlowTest; chart: string | null; message: string }

const same = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
// Looking and thinking change nothing on the mat: what to look for belongs in the position it is seen in.
const NOT_A_MOVE = /^(?:assess|identify|read|check|recogni[sz]e|decide|choose|select|evaluate|look for|determine|consider)\b/i
const CONDITION = /\b(?:if|when|once|unless|whenever)\b/i
const NOT_A_POSITION = /^(?:opponent(?:'s|’s)? (?:response|reaction)|your (?:choice|options?)|what happens next|available\b|choose\b|select\b)/i

/** Every reason this is not yet a sound set of charts; empty when it is. */
export function checkFlowCharts(set: FlowChartSet, evidence: { passages: ReadonlyMap<string, Passage>; chapters: Chapter[] }): FlowProblem[] {
  const problems: FlowProblem[] = []
  const used = new Set<string>()
  const drawnOn = new Map<string, string>()
  if (new Set(set.charts.map(chart => same(chart.title))).size !== set.charts.length) problems.push({ test: 'closed', chart: null, message: 'Two charts have the same title.' })

  for (const chart of set.charts) {
    const report = (test: FlowTest, message: string) => problems.push({ test, chart: chart.title, message })
    const positions = new Map(chart.positions.map(position => [position.id, position]))
    const nameOf = (key: string) => `“${positions.get(key)?.name ?? key}”`
    if (positions.size !== chart.positions.length) report('moves', 'Two positions have the same id.')
    const names = new Map<string, FlowPosition>(); const clips = new Map<string, string>()
    for (const position of chart.positions) {
      // Nothing is decided where the exchange ends, so each system may show the end it leads to.
      const twin = names.get(same(position.name))
      if (twin && !(twin.ending && position.ending && twin.system !== position.system)) report('unambiguous', `The position ${nameOf(position.id)} is drawn twice; draw it once.`)
      names.set(same(position.name), position)
      const elsewhere = drawnOn.get(same(position.name))
      if (elsewhere && elsewhere !== chart.title) report('closed', `${nameOf(position.id)} is on “${elsewhere}” too, so the two are one chart. Join them.`)
      else drawnOn.set(same(position.name), chart.title)
      if (NOT_A_POSITION.test(position.name)) report('moves', `${nameOf(position.id)} is a question, not a position. Let its moves leave the position before it.`)
      if (!position.clip) { if (!position.yours) report('sourced', `The position ${nameOf(position.id)} has no clip.`); continue }
      if (!evidence.passages.has(position.clip)) report('sourced', `The position ${nameOf(position.id)} has no clip.`)
      const other = clips.get(position.clip)
      if (other) report('sourced', `${nameOf(other)} and ${nameOf(position.id)} show the same clip.`)
      clips.set(position.clip, position.id); used.add(position.clip)
    }

    const known = chart.moves.filter(move => {
      const missing = [move.from, move.to].filter(key => !positions.has(key))
      for (const key of missing) report('moves', `“${move.action}” joins a position that is not on the chart: ${key}.`)
      return !missing.length
    })
    for (const move of known) {
      if (NOT_A_MOVE.test(move.action)) report('moves', `“${move.action}” is not a move: nothing changes on the mat. Name the position after what is seen there instead.`)
      if (CONDITION.test(move.action)) report('unambiguous', `“${move.action}” hides a condition. What the opponent does is a move of theirs, to a position of its own.`)
      if (move.from === move.to) report('moves', `“${move.action}” leads from ${nameOf(move.from)} to itself.`)
      if (move.source ? !evidence.passages.has(move.source) : !move.yours) report('sourced', `The move “${move.action}” has no passage that teaches it.`)
      if (move.source) used.add(move.source)
    }

    for (const position of chart.positions) {
      const exits = known.filter(move => move.from === position.id)
      const yours = exits.filter(move => move.actor === 'you'); const theirs = exits.filter(move => move.actor === 'opponent')
      if (yours.length > 1 && !position.noRule) report('unambiguous', `From ${nameOf(position.id)} you have ${yours.length} moves (${yours.map(move => `“${move.action}”`).join(', ')}) and nothing decides between them. Lead to each from what the opponent does, or say that no rule is taught.`)
      if (yours.length < 2 && position.noRule) report('unambiguous', `${nameOf(position.id)} says no rule is taught, but there is nothing to choose between.`)
      const seen = new Set<string>()
      for (const move of theirs) {
        const key = same(move.action)
        if (seen.has(key)) report('unambiguous', `From ${nameOf(position.id)}, the opponent’s “${move.action}” leads to two places.`)
        seen.add(key)
      }

      const { ending } = position
      if (!exits.length && !ending) report('closed', `${nameOf(position.id)} has no move out and doesn’t say why.`)
      if (exits.length && ending) report('closed', `${nameOf(position.id)} is marked as an ending but has moves out.`)
    }

    const systems = systemsOf(chart)
    for (const { system, inside } of chart.layers ?? []) {
      if (!systems.some(item => item.name === system)) report('closed', `The system “${system}” holds no position.`)
      const above = [system]
      for (let outer: string | undefined = inside; outer; outer = chart.layers?.find(layer => layer.system === outer)?.inside) {
        if (above.includes(outer)) { report('closed', `The system “${system}” sits inside itself.`); break }
        above.push(outer)
      }
    }

    const starts = chart.positions.filter(position => position.start).map(position => position.id)
    if (!starts.length) report('closed', 'No position is marked as the start.')
    const reached = new Set(starts)
    for (const key of reached) for (const move of known) if (move.from === key) reached.add(move.to)
    if (starts.length) for (const position of chart.positions) if (!reached.has(position.id)) report('closed', `No path from the start reaches ${nameOf(position.id)}.`)
  }

  const leftOut = new Set(set.leftOut.map(item => same(item.chapter)))
  const shown = [...used].flatMap(key => evidence.passages.get(key) ?? [])
  for (const chapter of evidence.chapters) {
    const charted = shown.some(passage => { const middle = (passage.startMs + passage.endMs) / 2; return passage.videoId === chapter.videoId && middle >= chapter.startMs && middle < chapter.endMs })
    if (!charted && !leftOut.has(same(chapter.title))) problems.push({ test: 'complete', chart: null, message: `The chapter “${chapter.title}” is on no chart and not listed as left out.` })
  }
  return problems
}

export type FlowFormat = 'chart' | 'steps' | 'list' | 'split' | 'none'

/** The form that suits what is taught. Only "chart" should be drawn as one. */
export function flowFormat(chart: FlowChart): { format: FlowFormat; why: string } {
  if (!chart.moves.length) return { format: 'none', why: 'No move joins one position to another.' }
  const joined = new Set([chart.positions[0].id])
  for (const key of joined) for (const move of chart.moves) { if (move.from === key) joined.add(move.to); if (move.to === key) joined.add(move.from) }
  if (joined.size < chart.positions.length) return { format: 'split', why: 'Some positions are never connected to the others.' }
  const parts = new Map<string, number>()
  for (const system of [...chart.positions.map(position => position.system ?? ''), ...systemsOf(chart).map(item => item.inside ?? '')]) parts.set(system, (parts.get(system) ?? 0) + 1)
  if ([...parts.values()].some(size => size > MAX_POSITIONS)) return { format: 'split', why: `More than ${MAX_POSITIONS} positions do not fit on one readable drawing. Divide them into systems.` }
  const exits = chart.positions.map(position => chart.moves.filter(move => move.from === position.id))
  if (exits.every(moves => moves.length < 2)) return { format: 'steps', why: 'There is one way through, so numbered steps say the same.' }
  const ruled = exits.filter(moves => moves.some(move => move.actor === 'opponent')).length
  const unruled = chart.positions.filter(position => position.noRule).length
  return ruled && ruled >= unruled ? { format: 'chart', why: 'What the opponent does decides what you do next.' } : { format: 'list', why: 'Mostly nothing taught says which option to pick.' }
}

// Marks the renderer looks for (mermaid-svg.ts). They have no width, so they change no measurement,
// and a renderer that does not know them still shows the plain words.
/** On the name of a position where reading begins. */
export const START_MARK = '\u2063'
/** Before the line on the strip along a card's foot: why a path stops, or that no rule is taught for choosing. */
export const FOOT_MARK = '\u2062'
/** On the title of a system folded into one card. */
export const SYSTEM_MARK = '\u2061'
/** On a position or move the reader added, rather than the instructional. */
export const YOURS_MARK = '\u2064'
/** Starts a comment in the source with something the reader asked to have changed. */
export const CHANGE_NOTE = 'changed:'
/** Starts a comment in the source naming the systems to show open at first; the others start folded. */
export const OPEN_SYSTEMS = 'open:'
/** Starts the id of every system in the drawing's source. */
export const SYSTEM_ID = 'rollaSystem'

const footText = ({ ending, noRule, yours }: FlowPosition): string | null =>
  noRule ? (noRule.prefers ? `No rule, prefers ${noRule.prefers}` : 'No rule taught for choosing')
    : ending ? (ending.kind === 'finish' ? 'Finish' : ending.kind === 'cut' ? 'The rest is left out' : yours ? 'Nothing after this yet' : 'Not taught further') : null

/** On the system whose inside is shown, and on what stands outside it with a move to or from it. */
export const INSIDE_CLASS = 'rollaInside'
export const OUTSIDE_CLASS = 'rollaOutside'

/** The whole chart, every system open, in the notation the app draws with. foldSystems and insideSystem make the other views of it. */
export function flowChartMermaid(chart: FlowChart): string {
  const box = (position: FlowPosition): string => {
    const foot = footText(position)
    return `  ${position.id}["${position.start ? START_MARK : ''}${position.yours ? YOURS_MARK : ''}${position.name}${position.clip ? ` [▶](citation:${position.clip})` : ''}${foot ? `<br/>${FOOT_MARK}${foot}` : ''}"]`
  }
  const systems = systemsOf(chart)
  const frame = (name: string): string[] => {
    const id = `${SYSTEM_ID}${systems.findIndex(system => system.name === name)}`
    return [`  subgraph ${id}["${name}"]`, ...chart.positions.filter(position => position.system === name).map(box),
      ...systems.filter(system => system.inside === name).flatMap(system => frame(system.name)), '  end', `  class ${id} ${SYSTEM_ID}`]
  }
  return [
    'flowchart TD', `  %% title: ${chart.title}`,
    ...(chart.changes ?? []).map(change => `  %% ${CHANGE_NOTE} ${change.replace(/\s+/g, ' ')}`),
    ...chart.positions.filter(position => !position.system).map(box),
    ...systems.filter(system => !system.inside).flatMap(system => frame(system.name)),
    ...chart.moves.map(move => `  ${move.from} -->|"${move.actor === 'you' ? 'You' : 'Opponent'}: ${move.yours ? YOURS_MARK : ''}${move.action}"| ${move.to}`),
  ].join('\n')
}

const SYSTEM_LINE = new RegExp(`^\\s*subgraph (${SYSTEM_ID}\\d+)\\["([^"]*)"\\]\\s*$`)
const BOX_LINE = /^\s*([A-Za-z]\w*)\["([^"]*)"\]\s*$/
const MOVE_LINE = /^\s*([A-Za-z]\w*) -->\|"(You|Opponent): ([^"]*)"\| ([A-Za-z]\w*)\s*$/
const CLIP_LINK = /\s*(?:\[▶\]\(citation:[\w-]+\)|CITATION_[\w-]+)/

/** A system on a drawing's source, and the one it sits in. */
export interface ChartSystem { id: string; title: string; parent: string | null }

/** The systems a drawing's source is divided into, outer ones first; none for any other diagram. */
export function systemsIn(source: string): ChartSystem[] {
  const around: string[] = []
  return source.split('\n').flatMap(line => {
    const found = line.match(SYSTEM_LINE)
    if (!found) { if (around.length && line.trim() === 'end') around.pop(); return [] }
    around.push(found[1])
    return [{ id: found[1], title: found[2], parent: around.at(-2) ?? null }]
  })
}

/** The way in to a system: every system around it, outermost first, and itself last. */
export function systemPath(systems: ChartSystem[], id: string | null): ChartSystem[] {
  const system = systems.find(item => item.id === id)
  return system ? [...systemPath(systems, system.parent), system] : []
}

/** The system a drawing's source asks to be shown inside of at first; null for the whole chart. */
export function systemOpenAtFirst(source: string): string | null {
  const asked = source.match(new RegExp(`^\\s*%% ${OPEN_SYSTEMS} (.+)$`, 'm'))?.[1].trim().split(/\s+/) ?? []
  return asked.find(id => systemsIn(source).some(system => system.id === id)) ?? null
}

const count = (number: number, one: string): string => `${number} ${one}${number === 1 ? '' : 's'}`
/** Pictures on a folded system's card. */
const ALBUM = 3

type Move = { from: string; to: string; who: string; action: string }
type Parsed = { systems: ChartSystem[]; boxes: Map<string, { label: string; system: string | null }>; moves: Move[]; other: string[] }

function parse(source: string): Parsed {
  const systems = systemsIn(source); const around: string[] = []
  const parsed: Parsed = { systems, boxes: new Map(), moves: [], other: [] }
  for (const line of source.split('\n')) {
    const system = line.match(SYSTEM_LINE); const box = line.match(BOX_LINE); const move = line.match(MOVE_LINE)
    if (system) around.push(system[1])
    else if (around.length && line.trim() === 'end') around.pop()
    else if (box) parsed.boxes.set(box[1], { label: box[2], system: around.at(-1) ?? null })
    else if (move) parsed.moves.push({ from: move[1], who: move[2], action: move[3], to: move[4] })
    else if (!line.trim().startsWith(`class ${SYSTEM_ID}`)) parsed.other.push(line)
  }
  return parsed
}

/** A folded system: its name, pictures of its busiest positions, and what is in it. */
function card({ systems, boxes, moves }: Parsed, { id, title }: ChartSystem): string {
  const within = (system: string | null): boolean => systemPath(systems, system).some(item => item.id === id)
  const held = [...boxes].filter(([, box]) => within(box.system))
  const has = (words: string) => held.filter(([, { label }]) => label.includes(FOOT_MARK + words)).length
  const [layers, finishes, unruled] = [systems.filter(system => system.id !== id && within(system.id)).length, has('Finish'), has('No rule')]
  const added = held.filter(([, { label }]) => label.includes(YOURS_MARK)).length
  const facts = [count(held.length, 'position'), ...(layers ? [count(layers, 'system') + ' inside'] : []), ...(finishes ? [`${finishes} ${finishes === 1 ? 'finish' : 'finishes'}`] : []), ...(added ? [`${added} yours`] : [])].join(' · ')
  const starts = ({ label }: { label: string }) => label.includes(START_MARK)
  const busy = (key: string) => moves.filter(move => move.from === key || move.to === key).length
  const pictures = held.map(([key, box]) => ({ clip: box.label.match(CLIP_LINK)?.[0].trim(), rank: starts(box) ? Infinity : busy(key) }))
    .filter(item => item.clip).sort((a, b) => b.rank - a.rank).slice(0, ALBUM).map(item => ` ${item.clip}`).join('')
  return `  ${id}["${held.some(([, box]) => starts(box)) ? START_MARK : ''}${SYSTEM_MARK}${title}${pictures}<br/>${facts}${unruled ? `<br/>${FOOT_MARK}No rule for ${count(unruled, 'choice')}` : ''}"]`
}

/** Moves between what is on show. Those by the same person between the same two cards share one arrow, which lists them. */
function arrows(moves: Move[], at: (box: string) => string): string[] {
  const joined = new Map<string, Move & { actions: string[] }>()
  for (const move of moves) {
    const [from, to] = [at(move.from), at(move.to)]
    if (from === to && from !== move.from) continue
    const key = `${from} ${to} ${move.who}`; const same = joined.get(key)
    if (!same) joined.set(key, { ...move, from, to, actions: [move.action] })
    else if (!same.actions.includes(move.action)) same.actions.push(move.action)
  }
  return [...joined.values()].map(({ from, to, who, actions }) => `  ${from} -->|"${who}: ${actions.length > 1 ? actions.map(action => `• ${action}`).join('<br/>') : actions[0]}"| ${to}`)
}

/**
 * The source with every system that is not in `open` folded into one card, along with the systems in
 * it. The moves inside a folded system go with it; those that cross its edge now join the card.
 */
export function foldSystems(source: string, open: ReadonlySet<string>): string {
  if (!systemsIn(source).some(system => !open.has(system.id))) return source
  const parsed = parse(source); const { systems, boxes, moves, other } = parsed
  const folded = (system: string | null) => systemPath(systems, system).find(item => !open.has(item.id))
  const contents = (parent: string | null): string[] => [
    ...[...boxes].filter(([, box]) => box.system === parent).map(([key, box]) => `  ${key}["${box.label}"]`),
    ...systems.filter(system => system.parent === parent).flatMap(system => open.has(system.id)
      ? [`  subgraph ${system.id}["${system.title}"]`, ...contents(system.id), '  end', `  class ${system.id} ${SYSTEM_ID}`]
      : [card(parsed, system)]),
  ]
  return [...other, ...contents(null), ...arrows(moves, key => folded(boxes.get(key)?.system ?? null)?.id ?? key)].join('\n')
}

/**
 * The inside of one system: its positions, the systems in it folded, and around it only what a move
 * joins to it directly. A system outside is one card, the largest that does not hold this one.
 */
export function insideSystem(source: string, id: string): string {
  const parsed = parse(source); const { systems, boxes, moves, other } = parsed
  const system = systems.find(item => item.id === id)
  if (!system) return source
  const around = new Set(systemPath(systems, id).map(item => item.id))
  const at = (key: string): string => systemPath(systems, boxes.get(key)?.system ?? null).find(item => !around.has(item.id))?.id ?? key
  const within = (key: string): boolean => systemPath(systems, boxes.get(key)?.system ?? null).some(item => item.id === id)
  const shown = moves.filter(move => within(move.from) || within(move.to))
  const outside = [...new Set(shown.flatMap(move => [move.from, move.to]).filter(key => !within(key)).map(at))]
  const draw = (key: string): string => { const folded = systems.find(item => item.id === key); return folded ? card(parsed, folded) : `  ${key}["${boxes.get(key)?.label ?? key}"]` }
  return [
    ...other,
    `  subgraph ${id}["${system.title}"]`,
    ...[...boxes].filter(([, box]) => box.system === id).map(([key]) => draw(key)),
    ...systems.filter(item => item.parent === id).map(item => draw(item.id)),
    '  end', `  class ${id} ${SYSTEM_ID}`, `  class ${id} ${INSIDE_CLASS}`,
    ...outside.flatMap(key => [draw(key), `  class ${key} ${OUTSIDE_CLASS}`]),
    ...arrows(shown, at),
  ].join('\n')
}

/** What the reader asked to have changed on a drawing, oldest first. */
export const changesIn = (source: string): string[] => source.split('\n').flatMap(line => line.match(new RegExp(`^\\s*%% ${CHANGE_NOTE} (.+)$`))?.[1] ?? [])

/**
 * The chart a drawing's source was made from; null for a diagram that was not made from one. A
 * source says everything but which passage teaches each move, so those come back without one.
 */
export function chartFromSource(source: string, scope: string): FlowChart | null {
  const { systems, boxes, moves } = parse(source)
  const title = source.match(/^\s*%% title: (.+)$/m)?.[1].trim()
  if (!title || !boxes.size || !moves.length) return null
  const nameOf = (id: string | null) => systems.find(system => system.id === id)?.title
  const layers = systems.flatMap(system => system.parent ? [{ system: system.title, inside: nameOf(system.parent)! }] : [])
  const changes = changesIn(source)
  const chart = {
    title, scope: scope.replace(/\s+/g, ' ').trim().slice(0, 240) || 'You are the person being taught.',
    ...(layers.length ? { layers } : {}), ...(changes.length ? { changes } : {}),
    positions: [...boxes].map(([key, { label, system }]) => {
      const [words, foot = ''] = label.split(`<br/>${FOOT_MARK}`)
      const clip = words.match(/citation:([\w-]+)/)?.[1]
      return {
        id: key, name: words.replace(CLIP_LINK, '').replaceAll(START_MARK, '').replaceAll(YOURS_MARK, '').trim(),
        ...(clip ? { clip } : {}), ...(label.includes(YOURS_MARK) ? { yours: true } : {}), ...(label.includes(START_MARK) ? { start: true } : {}),
        ...(system ? { system: nameOf(system)! } : {}),
        ...(foot.startsWith('No rule') ? { noRule: foot.startsWith('No rule, prefers ') ? { prefers: foot.slice('No rule, prefers '.length) } : {} }
          : foot ? { ending: { kind: foot === 'Finish' ? 'finish' as const : foot === 'The rest is left out' ? 'cut' as const : 'untaught' as const } } : {}),
      }
    }),
    moves: moves.map(move => ({ from: move.from, to: move.to, actor: move.who === 'You' ? 'you' as const : 'opponent' as const, action: move.action.replaceAll(YOURS_MARK, ''), ...(move.action.includes(YOURS_MARK) ? { yours: true } : {}) })),
  }
  return flowChartSchema.safeParse(chart).success ? chart : null
}
