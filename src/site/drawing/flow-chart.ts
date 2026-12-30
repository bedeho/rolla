// A flow chart as data. A chart has two building blocks: a position (what a paused frame would show)
// and a move (who does what, and the position it leads to). There is no decision box and no written
// condition. A condition you can see is a different position, so what the opponent does is a move of
// theirs, leading to a position of its own with your answer to it. That leaves you at most one move
// from any position, unless the instructor shows several and never says how to choose; the position
// then says so. Positions belong to systems, each of which can be folded into one card.
// flowChartMermaid turns it into the drawing. Only the website's chart is still kept this way.

export interface FlowPosition {
  id: string
  /** What a paused frame shows: where both people are and who controls what. */
  name: string
  /** The clip that shows it, by citation id. */
  clip?: string
  start?: boolean
  /** The system it belongs to: a frame that folds into one card. It carries no moves of its own. */
  system?: string
  /** Several of your moves are taught from here and nothing says which to pick, except perhaps what the instructor likes. */
  noRule?: { prefers?: string }
  /** Why no move leaves it: the exchange is over, or the instructor stops here. */
  ending?: { kind: 'finish' | 'untaught' }
}
export interface FlowMove { from: string; to: string; actor: 'you' | 'opponent'; action: string }
export interface FlowChart {
  title: string
  /** Whose side "you" is, and the exchange covered. */
  scope: string
  /** Systems that sit inside another one, which then holds them beside its own positions. */
  layers?: Array<{ system: string; inside: string }>
  positions: FlowPosition[]
  moves: FlowMove[]
}

/** Every system on a chart, outer ones before those inside them, each with the one it sits in. */
export function systemsOf(chart: Pick<FlowChart, 'positions' | 'layers'>): { name: string; inside: string | null }[] {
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

// Marks the renderer looks for (mermaid-svg.ts). They have no width, so they change no measurement,
// and a renderer that does not know them still shows the plain words.
/** On the name of a position where reading begins. */
export const START_MARK = '\u2063'
/** Before the line on the strip along a card's foot: why a path stops, or that no rule is taught for choosing. */
export const FOOT_MARK = '\u2062'
/** On the title of a system folded into one card. */
export const SYSTEM_MARK = '\u2061'
/** Starts a comment in the source naming the systems to show open at first; the others start folded. */
export const OPEN_SYSTEMS = 'open:'
/** Starts the id of every system in the drawing's source. */
export const SYSTEM_ID = 'rollaSystem'

const footText = ({ ending, noRule }: FlowPosition): string | null =>
  noRule ? (noRule.prefers ? `No rule, prefers ${noRule.prefers}` : 'No rule taught for choosing')
    : ending ? (ending.kind === 'finish' ? 'Finish' : 'Not taught further') : null

/** On the system whose inside is shown, and on what stands outside it with a move to or from it. */
export const INSIDE_CLASS = 'rollaInside'
export const OUTSIDE_CLASS = 'rollaOutside'

/** The whole chart, every system open, in the notation the app draws with. foldSystems and insideSystem make the other views of it. */
export function flowChartMermaid(chart: FlowChart): string {
  const box = (position: FlowPosition): string => {
    const foot = footText(position)
    return `  ${position.id}["${position.start ? START_MARK : ''}${position.name}${position.clip ? ` [▶](citation:${position.clip})` : ''}${foot ? `<br/>${FOOT_MARK}${foot}` : ''}"]`
  }
  const systems = systemsOf(chart)
  const frame = (name: string): string[] => {
    const id = `${SYSTEM_ID}${systems.findIndex(system => system.name === name)}`
    return [`  subgraph ${id}["${name}"]`, ...chart.positions.filter(position => position.system === name).map(box),
      ...systems.filter(system => system.inside === name).flatMap(system => frame(system.name)), '  end', `  class ${id} ${SYSTEM_ID}`]
  }
  return [
    'flowchart TD', `  %% title: ${chart.title}`,
    ...chart.positions.filter(position => !position.system).map(box),
    ...systems.filter(system => !system.inside).flatMap(system => frame(system.name)),
    ...chart.moves.map(move => `  ${move.from} -->|"${move.actor === 'you' ? 'You' : 'Opponent'}: ${move.action}"| ${move.to}`),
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
  const facts = [count(held.length, 'position'), ...(layers ? [count(layers, 'system') + ' inside'] : []), ...(finishes ? [`${finishes} ${finishes === 1 ? 'finish' : 'finishes'}`] : [])].join(' · ')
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
