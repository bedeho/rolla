// A change a reader asks for on a chart they have. The model answers with a few edits, never with a
// chart; the code here makes them and works out what follows, such as where the chart now ends.
import { z } from 'zod'
import { plainWords } from './flow-chart-build'
import { checkFlowCharts, flowFormat, systemsOf, type FlowChart, type FlowMove, type FlowPosition, type Passage } from './flow-chart'

const place = z.coerce.string().min(1)
const line = z.coerce.number().int().nullish().catch(null)
export const chartEditsSchema = z.object({
  /** Why the change can't be made, instead of making it. */
  cannot: z.string().nullish(),
  positions: z.array(z.object({ id: place, name: z.string().min(1), line, system: z.string().nullish(), ends: z.enum(['finish', 'stops']).nullish().catch(null), start: z.boolean().nullish() })).default([]),
  moves: z.array(z.object({ from: place, to: place, by: z.enum(['you', 'opponent']), does: z.string().min(1), line })).default([]),
  rename: z.array(z.object({ position: place, name: z.string().min(1) })).default([]),
  remove: z.array(place).default([]),
  did: z.string().default(''),
})
export type ChartEdits = z.infer<typeof chartEditsSchema>

/** A line of the transcript an edit can point at, and the clip id it goes by on the chart. */
export interface ChangeLine { clip: string; videoId: string; atMs: number; endMs: number; text: string; chapter: string }

/** How the model is shown the chart: P1, P2 … for positions and M1, M2 … for moves. */
export const positionRef = (index: number): string => `P${index + 1}`
export const moveRef = (index: number): string => `M${index + 1}`

export function chartInWords(chart: FlowChart): string {
  const refs = new Map(chart.positions.map((position, index) => [position.id, positionRef(index)]))
  const groups = [...systemsOf(chart).map(system => system.name), null]
  return [
    ...groups.flatMap(name => {
      const held = chart.positions.filter(position => (position.system ?? null) === name)
      const outer = chart.layers?.find(layer => layer.system === name)?.inside
      return held.length ? [`## ${name ? `System: ${name}${outer ? ` (inside ${outer})` : ''}` : 'In no system'}`, ...held.map(position => `${refs.get(position.id)}: ${position.name}${position.start ? ' (start)' : ''}${position.ending ? position.ending.kind === 'finish' ? ' (finish)' : ' (ends here)' : ''}${position.yours ? ' (added by the reader)' : ''}`)] : []
    }),
    '## Moves',
    ...chart.moves.map((move, index) => `${moveRef(index)}: ${refs.get(move.from)} > ${refs.get(move.to)}, ${move.actor}: ${move.action}${move.yours ? ' (added by the reader)' : ''}`),
  ].join('\n')
}

const upper = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)
const KEPT = 'kept'

export interface ChangedChart {
  chart: FlowChart
  /** Positions that are new, and those a new move leaves from or leads to. */
  touched: string[]
  /** The lines the additions show, by clip id. */
  used: ChangeLine[]
  /** Everything wrong with the result, in words the model can act on; empty when it is sound. */
  problems: string[]
}

export function applyChartEdits(before: FlowChart, edits: ChartEdits, lines: ChangeLine[]): ChangedChart {
  const problems: string[] = []; const used = new Map<string, ChangeLine>()
  const byRef = new Map<string, string>(before.positions.map((position, index) => [positionRef(index), position.id]))
  const at = (number: number | null | undefined) => number ? lines[number - 1] : undefined
  const removed = new Set(edits.remove)
  const gone = new Set([...removed].flatMap(ref => byRef.get(ref) ?? []))
  for (const ref of removed) if (!byRef.has(ref) && !/^M\d+$/.test(ref)) problems.push(`There is no ${ref} to remove.`)

  const systems = new Map(systemsOf(before).map(system => [system.name.toLowerCase(), system.name]))
  let positions: FlowPosition[] = before.positions.filter(position => !gone.has(position.id)).map(position => {
    const name = edits.rename.find(item => byRef.get(item.position) === position.id)?.name
    return name ? { ...position, name: upper(plainWords(name)) } : { ...position }
  })
  // A clip shows one position, so a line already on the chart gives way to the nearest one that is not.
  const clips = new Set(positions.flatMap(position => position.clip ?? []))
  const shownAt = new Set<string>()
  const ids = new Set(before.positions.map(position => position.id)); let next = 1
  const added: string[] = []; const finishes = new Set<string>()
  for (const item of edits.positions) {
    if (byRef.has(item.id)) { problems.push(`${item.id} is taken; give a new position an id of its own.`); continue }
    while (ids.has(`added${next}`)) next++
    const id = `added${next}`; ids.add(id); byRef.set(item.id, id); added.push(id)
    if (item.ends === 'finish') finishes.add(id)
    const wanted = at(item.line)
    if (item.line && !wanted) problems.push(`There is no line ${item.line}.`)
    const clip = wanted && [...lines].filter(other => other.chapter === wanted.chapter && other.videoId === wanted.videoId && !clips.has(other.clip) && !shownAt.has(other.clip)).sort((a, b) => Math.abs(a.atMs - wanted.atMs) - Math.abs(b.atMs - wanted.atMs))[0]
    if (clip) { shownAt.add(clip.clip); used.set(clip.clip, clip) }
    const system = item.system ? plainWords(item.system).slice(0, 30).trim() : null
    positions.push({
      id, name: upper(plainWords(item.name)), ...(clip ? { clip: clip.clip } : { yours: true }), ...(item.start ? { start: true } : {}),
      ...(system ? { system: systems.get(system.toLowerCase()) ?? upper(system) } : {}),
    })
  }
  const moves: FlowMove[] = before.moves.filter((move, index) => !removed.has(moveRef(index)) && !gone.has(move.from) && !gone.has(move.to)).map(move => ({ ...move }))
  const touched = new Set(added)
  for (const item of edits.moves) {
    const [from, to] = [byRef.get(item.from), byRef.get(item.to)]
    if (!from || !to || gone.has(from) || gone.has(to)) { problems.push(`The move “${item.does}” joins a position that is not on the chart: ${!from || gone.has(from) ? item.from : item.to}.`); continue }
    const wanted = at(item.line)
    moves.push({ from, to, actor: item.by, action: upper(plainWords(item.does)), ...(wanted ? { source: wanted.clip } : { yours: true }) })
    touched.add(from).add(to)
  }

  // What only the removed parts led to goes with them.
  const reach = (starts: string[], among: FlowMove[]) => { const reached = new Set(starts); for (const id of reached) for (const move of among) if (move.from === id) reached.add(move.to); return reached }
  if (!positions.some(position => position.start)) for (const position of positions) if (!moves.some(move => move.to === position.id)) position.start = true
  if (removed.size) {
    const reached = reach(positions.filter(position => position.start).map(position => position.id), moves)
    positions = positions.filter(position => reached.has(position.id) || added.includes(position.id))
  }
  const went = new Set(before.moves.map(move => move.from))
  const left = new Set(positions.map(position => position.id))
  const kept = moves.filter(move => left.has(move.from) && left.has(move.to))
  // Where the chart ends, and where nothing decides between your moves, follow from the moves.
  positions = positions.map(({ ending, noRule, ...position }) => {
    const exits = kept.filter(move => move.from === position.id)
    const unruled = exits.filter(move => move.actor === 'you').length > 1
    return { ...position, ...(unruled ? { noRule: noRule ?? {} } : {}), ...(exits.length ? {} : { ending: ending ?? { kind: finishes.has(position.id) ? 'finish' as const : went.has(position.id) ? 'cut' as const : 'untaught' as const } }) }
  })
  const held = new Set(positions.map(position => position.system))
  const layers = before.layers?.filter(layer => held.has(layer.system))
  const chart: FlowChart = { ...before, positions, moves: kept }
  if (layers?.length) chart.layers = layers
  else delete chart.layers

  const passages = new Map<string, Passage>([[KEPT, { videoId: '', startMs: 0, endMs: 0 }]])
  for (const position of positions) if (position.clip) passages.set(position.clip, { videoId: position.id, startMs: 0, endMs: 0 })
  for (const item of lines) passages.set(item.clip, { videoId: item.videoId, startMs: item.atMs, endMs: item.endMs })
  // Only which passage teaches a move is unknown for what was there before; every other check holds.
  const checked = { ...chart, moves: kept.map(move => move.source || move.yours ? move : { ...move, source: KEPT }) }
  problems.push(...checkFlowCharts({ charts: [checked], leftOut: [] }, { passages, chapters: [] }).map(problem => problem.message))
  for (const position of positions) if (position.name.length > 90) problems.push(`“${position.name}” is too long: use at most 12 words.`)
  for (const move of kept) if (move.action.length > 70) problems.push(`“${move.action}” is too long: use at most 10 words.`)
  const now = flowFormat(chart)
  if (now.format === 'split' && flowFormat(before).format !== 'split') problems.push(now.why)
  if (!edits.positions.length && !edits.moves.length && !edits.rename.length && !edits.remove.length) problems.push('Nothing was changed. Make the change, or say in "cannot" why it can’t be made.')
  return { chart, touched: [...touched].filter(id => left.has(id)), used: [...used.values()], problems: [...new Set(problems)] }
}

/** The system the reader has to be inside of to see the change: the one most of it is in. */
export function changedSystem(chart: FlowChart, touched: string[]): string | null {
  const count = new Map<string, number>()
  const added = touched.filter(id => id.startsWith('added'))
  for (const id of added.length ? added : touched) { const system = chart.positions.find(position => position.id === id)?.system; if (system) count.set(system, (count.get(system) ?? 0) + 1) }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}
