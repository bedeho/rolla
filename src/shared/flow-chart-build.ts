// The part of making a flow chart that needs no judgement. The model reads the transcript in small
// pieces (src/main/flow-chart-maker.ts); what it finds is kept here as a draft, joined, cleaned and
// turned into charts that pass checkFlowCharts. Nothing here knows any jiu-jitsu.
import { checkFlowCharts, flowFormat, MAX_POSITIONS, type Chapter, type FlowChart, type FlowProblem, type Passage } from './flow-chart'

export interface DraftPosition { id: string; name: string; /** The transcript line it is seen at. */ line: number; ends: 'finish' | 'stops' | null }
export interface DraftMove { from: string; to: string; by: 'you' | 'opponent'; does: string; line: number }
export interface Draft { positions: DraftPosition[]; moves: DraftMove[]; /** Positions where rereading found no rule for choosing, and the move the instructor likes, if any. */ unruled: Map<string, string | null> }
export interface DraftLine { videoId: string; startMs: number; endMs: number; text: string; chapter: number }

export const emptyDraft = (): Draft => ({ positions: [], moves: [], unruled: new Map() })

/** Words safe on a drawing: one line, none of the characters the drawing's own notation uses. */
export const plainWords = (value: string): string => value.replace(/["“”|[\]{}<>]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.;,:]+$/, '')
/** What two names are compared by: the words alone. */
export const same = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const upper = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

export const yourMoves = (draft: Draft, id: string): DraftMove[] => draft.moves.filter(move => move.from === id && move.by === 'you')
export const theirMoves = (draft: Draft, id: string): DraftMove[] => draft.moves.filter(move => move.from === id && move.by === 'opponent')

/**
 * Makes positions one. A pair with a move between them is left apart whatever was asked for: a move
 * changes the position, so its two ends can't be the same one. The first of each group is kept.
 */
export function joinPositions(draft: Draft, groups: Array<{ members: string[]; name?: string }>): number {
  let joined = 0
  for (const { members, name } of groups) {
    const known = [...new Set(members)].filter(id => draft.positions.some(position => position.id === id))
    const [keep, ...others] = known
    if (!keep) continue
    let any = false
    for (const other of others) {
      if (draft.moves.some(move => (move.from === keep && move.to === other) || (move.from === other && move.to === keep))) continue
      const [kept, gone] = [keep, other].map(id => draft.positions.find(position => position.id === id)!)
      kept.ends ??= gone.ends
      draft.positions = draft.positions.filter(position => position !== gone)
      for (const move of draft.moves) { if (move.from === other) move.from = keep; if (move.to === other) move.to = keep }
      if (draft.unruled.has(other)) { draft.unruled.set(keep, draft.unruled.get(keep) ?? draft.unruled.get(other)!); draft.unruled.delete(other) }
      joined++; any = true
    }
    if (any && name && plainWords(name)) draft.positions.find(position => position.id === keep)!.name = plainWords(name)
  }
  return joined
}

/**
 * Positions said in the same words are one, and so are the ends of one move said in the same words.
 * One person has one move between two positions: the outline shows that it is done, not each way to do it.
 */
export function tidyDraft(draft: Draft): void {
  for (let changed = true; changed;) {
    changed = false
    const byName = new Map<string, string[]>()
    for (const position of draft.positions) byName.set(same(position.name), [...(byName.get(same(position.name)) ?? []), position.id])
    // The same words at both ends of a move: it changes nothing, so it is no move.
    const nameOf = new Map(draft.positions.map(position => [position.id, same(position.name)]))
    draft.moves = draft.moves.filter(move => nameOf.get(move.from) !== nameOf.get(move.to))
    if (joinPositions(draft, [...byName.values()].filter(ids => ids.length > 1).map(members => ({ members })))) changed = true
    const ends = new Map<string, string[]>()
    for (const move of draft.moves) { const key = `${move.from} ${move.by} ${same(move.does)}`; ends.set(key, [...(ends.get(key) ?? []), move.to]) }
    if (joinPositions(draft, [...ends.values()].filter(ids => new Set(ids).size > 1).map(members => ({ members })))) changed = true
    const seen = new Set<string>()
    draft.moves = draft.moves.filter(move => { const key = `${move.from} ${move.to} ${move.by}`; const keep = move.from !== move.to && !seen.has(key); seen.add(key); return keep })
  }
  const touched = new Set(draft.moves.flatMap(move => [move.from, move.to]))
  draft.positions = draft.positions.filter(position => touched.has(position.id))
  for (const id of draft.unruled.keys()) if (yourMoves(draft, id).length < 2) draft.unruled.delete(id)
}

/** The draft's connected parts, the largest first. */
export function connectedParts(draft: Draft): string[][] {
  const left = new Set(draft.positions.map(position => position.id)); const parts: string[][] = []
  for (const first of left) {
    const part = new Set([first])
    for (const id of part) for (const move of draft.moves) { if (move.from === id) part.add(move.to); if (move.to === id) part.add(move.from) }
    for (const id of part) left.delete(id)
    parts.push([...part])
  }
  return parts.sort((a, b) => b.length - a.length)
}

/**
 * Where reading begins: positions nothing leads to, the one most of the teaching branches from
 * (unless a start leads straight to it), and the earliest of any that are still out of reach.
 */
export function startsOf(ids: string[], draft: Draft): Set<string> {
  const inside = new Set(ids); const moves = draft.moves.filter(move => inside.has(move.from))
  const starts = new Set(ids.filter(id => !moves.some(move => move.to === id)))
  const branches = (id: string) => moves.filter(move => move.from === id).length
  const hub = ids.reduce((best, id) => (branches(id) > branches(best) ? id : best), ids[0])
  if (hub && branches(hub) > 1 && !moves.some(move => move.to === hub && starts.has(move.from))) starts.add(hub)
  const reached = new Set(starts)
  const order = draft.positions.filter(position => inside.has(position.id)).sort((a, b) => a.line - b.line)
  for (;;) {
    for (const id of reached) for (const move of moves) if (move.from === id) reached.add(move.to)
    const next = order.find(position => !reached.has(position.id))
    if (!next) return starts
    starts.add(next.id); reached.add(next.id)
  }
}

/** What the model says the positions on one chart belong to. */
export interface Arrangement { title: string; scope: string; systems: Array<{ title: string; positions: string[] }> }

/** As many systems as a chart of this size needs, and one to spare: each one more is more arrows to follow. */
export const systemsFor = (positions: number): number => Math.max(3, Math.ceil(positions / MAX_POSITIONS) + 1)

/** The arrows drawn between the cards when every system is folded: one for each player each way. */
const arrowsBetween = (draft: Draft, home: Map<string, string>): number =>
  new Set(draft.moves.flatMap(({ from, to, by }) => (home.has(from) && home.has(to) && home.get(from) !== home.get(to) ? [`${home.get(from)}>${home.get(to)}>${by}`] : []))).size

/** Every position in exactly one system of at most MAX_POSITIONS, keeping as much of the proposal as holds. */
export function settleSystems(ids: string[], draft: Draft, systems: Arrangement['systems']): Map<string, string> {
  const home = new Map<string, string>()
  if (ids.length <= MAX_POSITIONS && systems.length < 2) return home
  for (const system of systems) {
    const title = upper(plainWords(system.title)).slice(0, 30).trim()
    if (title) for (const id of system.positions) if (ids.includes(id) && !home.has(id)) home.set(id, title)
  }
  // A position nobody placed goes where most of its neighbours are.
  for (let placed = true; placed;) {
    placed = false
    for (const id of ids) if (!home.has(id)) {
      const near = draft.moves.flatMap(move => (move.from === id ? home.get(move.to) ?? [] : move.to === id ? home.get(move.from) ?? [] : []))
      const best = near.sort((a, b) => near.filter(item => item === b).length - near.filter(item => item === a).length)[0]
      if (best) { home.set(id, best); placed = true }
    }
  }
  for (const id of ids) if (!home.has(id)) home.set(id, 'Other positions')
  // A position whose every move leads to or from one other system belongs there. Each one moved
  // takes arrows away, so this ends.
  const gather = () => {
    for (let moved = true; moved;) {
      moved = false
      for (const id of ids) {
        const near = new Set(draft.moves.flatMap(move => (move.from === id ? home.get(move.to) ?? [] : move.to === id ? home.get(move.from) ?? [] : [])))
        if (near.size === 1 && !near.has(home.get(id)!)) { home.set(id, [...near][0]); moved = true }
      }
    }
  }
  gather()
  // Too many systems: the two that fit together and leave the fewest arrows become one.
  const size = (title: string) => ids.filter(id => home.get(id) === title).length
  for (let titles = [...new Set(home.values())]; titles.length > systemsFor(ids.length); titles = [...new Set(home.values())]) {
    const pairs = titles.flatMap((a, index) => titles.slice(index + 1).flatMap(b => {
      if (size(a) + size(b) > MAX_POSITIONS) return []
      const [large, small] = size(a) >= size(b) ? [a, b] : [b, a]
      const both = `${large} and ${small.charAt(0).toLowerCase()}${small.slice(1)}`; const title = both.length <= 30 ? both : large
      const joined = new Map([...home].map(([id, at]) => [id, at === a || at === b ? title : at]))
      return [{ joined, arrows: arrowsBetween(draft, joined) }]
    }))
    if (!pairs.length) break
    for (const [id, title] of pairs.reduce((best, pair) => (pair.arrows < best.arrows ? pair : best)).joined) home.set(id, title)
    gather()
  }
  // A position moves in with its neighbours when that takes an arrow away, if at least as many of its
  // moves are there as where it was. The proposal decides everything else.
  const ties = (id: string, title: string) => draft.moves.filter(move => (move.from === id && home.get(move.to) === title) || (move.to === id && home.get(move.from) === title)).length
  for (let arrows = arrowsBetween(draft, home), better = true; better;) {
    better = false
    for (const id of ids) for (const title of new Set(home.values())) {
      const was = home.get(id)!
      if (title === was || size(title) >= MAX_POSITIONS || size(was) <= 3 || ties(id, title) < Math.max(1, ties(id, was))) continue
      home.set(id, title)
      const now = arrowsBetween(draft, home)
      if (now < arrows) { arrows = now; better = true } else home.set(id, was)
    }
  }
  // A system too big to read is divided where the instruction goes from one stretch to the next.
  for (const title of new Set(home.values())) {
    const members = ids.filter(id => home.get(id) === title).sort((a, b) => draft.positions.find(item => item.id === a)!.line - draft.positions.find(item => item.id === b)!.line)
    const parts = Math.ceil(members.length / MAX_POSITIONS)
    if (parts > 1) members.forEach((id, index) => home.set(id, `${title.slice(0, 26).trim()} (${Math.floor(index * parts / members.length) + 1})`))
  }
  return home
}

/**
 * Gives each system its own copy of the end it leads to. Nothing is decided where the exchange is
 * over, so one box for it would only draw an arrow across the chart from every system. Returns the
 * systems with the copies in them.
 */
export function endInEachSystem(ids: string[], draft: Draft, systems: Arrangement['systems']): { ids: string[]; systems: Arrangement['systems'] } {
  const home = settleSystems(ids, draft, systems); const all = [...ids]
  for (const id of ids) {
    if (!home.has(id) || draft.moves.some(move => move.from === id)) continue
    const position = draft.positions.find(item => item.id === id)!
    const from = [...new Set(draft.moves.filter(move => move.to === id).map(move => home.get(move.from)!))]
    if (!from.includes(home.get(id)!)) home.set(id, from[0])
    from.filter(title => title !== home.get(id)).forEach((title, index) => {
      const arriving = draft.moves.filter(move => move.to === id && home.get(move.from) === title)
      const copy = { ...position, id: `${id}e${index + 1}`, line: arriving[0].line }
      draft.positions.push(copy); all.push(copy.id); home.set(copy.id, title)
      for (const move of arriving) move.to = copy.id
    })
  }
  return { ids: all, systems: [...new Set(home.values())].map(title => ({ title, positions: all.filter(id => home.get(id) === title) })) }
}

/** Chapters open on a title card, which shows no position. */
const TITLE_CARD_MS = 6_000

/** A clip of its own for each position: the line it is seen at, or the nearest one no other position shows. */
export function clipLines(draft: Draft, lines: DraftLine[]): Map<string, number> {
  const taken = new Set<number>(); const clips = new Map<string, number>()
  const marks = lines.filter((line, index) => line.chapter !== lines[index - 1]?.chapter)
  const onCard = (index: number) => { const { videoId, startMs, endMs } = lines[index]; return marks.some(mark => mark.videoId === videoId && Math.abs((startMs + endMs) / 2 - mark.startMs) < TITLE_CARD_MS) }
  for (const position of [...draft.positions].sort((a, b) => a.line - b.line)) {
    const near = lines.map((_, index) => index).filter(index => !taken.has(index) && lines[index].videoId === lines[position.line].videoId)
      .sort((a, b) => Math.abs(a - position.line) - Math.abs(b - position.line) || b - a)
    const own = near.filter(index => lines[index].chapter === lines[position.line].chapter)
    const found = own.find(index => !onCard(index)) ?? near[0] ?? position.line
    taken.add(found); clips.set(position.id, found)
  }
  return clips
}

export const clipId = (line: number): string => `C${line}`
export const lineId = (line: number): string => `L${line}`

/** One connected part of the draft as a chart. */
export function chartFrom(ids: string[], draft: Draft, clips: Map<string, number>, arrangement: Arrangement): FlowChart {
  const inside = new Set(ids); const starts = startsOf(ids, draft); const home = settleSystems(ids, draft, arrangement.systems)
  return {
    title: upper(plainWords(arrangement.title)).slice(0, 40).trim() || 'Flow chart',
    scope: arrangement.scope.replace(/\s+/g, ' ').trim().slice(0, 240) || 'You are the person being taught.',
    positions: draft.positions.filter(position => inside.has(position.id)).map(position => {
      const leaves = draft.moves.some(move => move.from === position.id)
      const prefers = draft.unruled.get(position.id)
      const unruled = yourMoves(draft, position.id).length > 1
      return {
        id: position.id, name: upper(position.name), clip: clipId(clips.get(position.id)!),
        ...(starts.has(position.id) ? { start: true } : {}),
        ...(home.has(position.id) ? { system: home.get(position.id)! } : {}),
        ...(unruled ? { noRule: prefers && plainWords(prefers).length <= 20 ? { prefers: plainWords(prefers) } : {} } : {}),
        ...(leaves ? {} : { ending: { kind: position.ends === 'finish' ? 'finish' as const : 'untaught' as const } }),
      }
    }),
    moves: draft.moves.filter(move => inside.has(move.from)).map(move => ({ from: move.from, to: move.to, actor: move.by, action: upper(move.does), source: lineId(move.line) })),
  }
}

/** The transcript as checkFlowCharts wants it. */
export function evidenceFrom(lines: DraftLine[], titles: string[]): { passages: Map<string, Passage>; chapters: Chapter[] } {
  const passages = new Map<string, Passage>()
  lines.forEach((line, index) => { const passage = { videoId: line.videoId, startMs: line.startMs, endMs: line.endMs }; passages.set(clipId(index), passage); passages.set(lineId(index), passage) })
  const chapters = titles.flatMap((title, chapter) => {
    const own = lines.filter(line => line.chapter === chapter)
    return own.length ? [{ videoId: own[0].videoId, title, startMs: own[0].startMs, endMs: own[own.length - 1].endMs }] : []
  })
  return { passages, chapters }
}

export const chartProblems = (chart: FlowChart, lines: DraftLine[]): FlowProblem[] => checkFlowCharts({ charts: [chart], leftOut: [] }, evidenceFrom(lines, []))

/** Whether a part is worth drawing; one that is not is told in words instead. */
export const worthDrawing = (chart: FlowChart): boolean => chart.positions.length >= 4 && flowFormat(chart).format === 'chart'
