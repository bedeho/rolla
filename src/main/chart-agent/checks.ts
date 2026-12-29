// The checks on the chart agent's work that need no model. Each gives what is wrong in words the agent
// can act on. A mistake must be corrected; a question may be right as it is, and is asked once.
import { z } from 'zod'
import type { AgentChart, ChartAction } from '../../shared/agent-chart'
import schema from './schema.json'
import tools from './tools.json'

export interface AgentVideo { title: string; path: string; /** In whole seconds. */ duration: number }
export type AgentVideos = Record<string, AgentVideo>
/** What is said in each video: the second it begins at, and the words. */
export type AgentTranscripts = Record<string, Array<[number, string]>>
/** A stretch of video that pictures were asked for: the video, its first and its last second. */
export type Seen = [video: string, from: number, to: number]

interface Shown { how: 'said' | 'seen'; at: number; words: string }
export interface AgentNote {
  id: string; where: { video: string; start: number; duration: number }
  begins: string; begins_shown_by: Shown; depends_on: (Shown & { text: string }) | null
  actor: 'you' | 'they'; move: string; ends: string
}
export interface AgentNotes { places: Array<{ id: string; name: string; you: string; they: string }>; notes: AgentNote[] }

type JsonSchema = Parameters<typeof z.fromJSONSchema>[0]
const chartShape = z.fromJSONSchema(schema as JsonSchema)
const notesShape = z.fromJSONSchema(tools.find(tool => tool.name === 'save_notes')!.parameters as unknown as JsonSchema)
/** So many complaints about the shape say the same thing. */
const MOST_SHAPE_MISTAKES = 40

function shapeMistakes(shape: z.ZodType, value: unknown, name: string): string[] {
  const read = shape.safeParse(value)
  return read.success ? [] : read.error.issues.slice(0, MOST_SHAPE_MISTAKES).map(issue => `${issue.path.join('/') || name}: ${issue.message.slice(0, 160)}`)
}

const plain = (text: string) => (text.toLowerCase().replaceAll("'", '').match(/[a-z0-9]+/g) ?? []).join(' ')

export function checkNotes(notes: AgentNotes, videos: AgentVideos, transcripts: AgentTranscripts, seen: Seen[]): string[] {
  const shape = shapeMistakes(notesShape, notes, 'notes')
  if (shape.length) return shape
  const bad: string[] = []
  const places = new Set(notes.places.map(place => place.id)); const used = new Set<string>()
  for (const note of notes.notes) {
    const { id, where } = note
    const video = videos[where.video]
    if (!video) { bad.push(`${id}: there is no video "${where.video}".`); continue }
    if (where.start + where.duration > video.duration) bad.push(`${id}: it ends after the video, which is ${video.duration} seconds long.`)
    for (const end of ['begins', 'ends'] as const) {
      used.add(note[end])
      if (!places.has(note[end])) bad.push(`${id}: "${end}" is ${note[end]}, which is not one of your places.`)
    }
    for (const field of ['begins_shown_by', 'depends_on'] as const) {
      const shown = note[field]
      if (!shown) continue
      if (shown.how === 'said') {
        const near = plain((transcripts[where.video] ?? []).filter(([at]) => shown.at - 15 <= at && at <= shown.at + 15).map(([, words]) => words).join(' '))
        const words = plain(shown.words)
        if (!near.includes(words)) bad.push(`${id}: "${field}" says these words are in ${where.video} at ${shown.at}, and they are not: "${shown.words}". Copy them exactly, or look for what is really said.`)
        else if (words.split(' ').filter(Boolean).length < 3) bad.push(`${id}: the words in "${field}" are too few to show anything.`)
      } else if (!seen.some(([name, from, to]) => name === where.video && from - 3 <= shown.at && shown.at <= to + 3)) bad.push(`${id}: "${field}" says you saw it in ${where.video} at ${shown.at}, but you never asked for a picture there.`)
    }
  }
  return [...bad, ...[...places].filter(place => !used.has(place)).sort().map(place => `${place}: no note begins or ends in this place.`)]
}

/** The chart against the notes it is built from. */
export function checkAgainstNotes(chart: AgentChart, notes: AgentNotes): string[] {
  const bad: string[] = []
  const byId = new Map(notes.notes.map(note => [note.id, note])); const places = new Set(notes.places.map(place => place.id))
  const at = new Map<string, Set<string>>(); const used = new Set<string>()
  for (const node of [...chart.states, ...chart.junctions]) {
    at.set(node.id, new Set([...(at.get(node.id) ?? []), ...node.places]))
    for (const place of node.places) if (!places.has(place)) bad.push(`${node.id}: ${place} is not a place in your notes.`)
  }
  for (const action of chart.actions) {
    const { id } = action
    const mine = action.notes.flatMap(note => byId.get(note) ?? [])
    for (const note of action.notes) { used.add(note); if (!byId.has(note)) bad.push(`${id}: there is no note ${note}.`) }
    const from = at.get(action.from); const to = at.get(action.to)
    if (!mine.length || !from?.size || !to?.size) continue
    const begin = mine.filter(note => from.has(note.begins))
    if (!begin.length) bad.push(`${id}: it leaves ${action.from}, but its notes begin elsewhere: ${mine.map(note => `${note.id} in ${note.begins}`).join(', ')}. One of the two is wrong. Go back to the passage: where is it really?`)
    if (!mine.some(note => to.has(note.ends))) bad.push(`${id}: it leads to ${action.to}, but its notes end elsewhere: ${mine.map(note => `${note.id} in ${note.ends}`).join(', ')}. One of the two is wrong. Go back to the passage.`)
    const ends = new Set(mine.map(note => note.ends))
    for (const note of mine) if (begin.length && !begin.includes(note) && !ends.has(note.begins)) bad.push(`${id}: ${note.id} begins in ${note.begins}, which is neither where the action starts nor where another of its notes ends.`)
    for (const note of begin) if (note.actor !== action.actor && !(action.actor === 'you' && action.condition)) bad.push(`${id}: done by "${action.actor}", but ${note.id} by "${note.actor}". One of the two is wrong. Go back to the passage.`)
  }
  for (const note of notes.notes) {
    const { video, start, duration } = note.where
    if (!used.has(note.id) && !chart.left_out.some(({ where }) => where.video === video && where.start < start + duration && start < where.start + where.duration)) bad.push(`${note.id} ("${note.move}", ${video} at ${start}): no action uses it, and nothing in left_out covers it.`)
  }
  return bad
}

export function checkChart(chart: AgentChart, videos: AgentVideos): { mistakes: string[]; questions: string[] } {
  const questions: string[] = []
  const bad = shapeMistakes(chartShape, chart, 'chart')
  if (bad.length) return { mistakes: bad, questions }
  const { states, junctions, groups } = chart
  // The shape, checked above, has them all.
  const actions = chart.actions as Array<ChartAction & Required<Pick<ChartAction, 'shown' | 'preview'>>>
  const nodes = new Set([...states, ...junctions].map(node => node.id))
  const uses = new Map<string, number>()
  for (const { id } of [...states, ...junctions, ...actions, ...groups]) uses.set(id, (uses.get(id) ?? 0) + 1)
  for (const [id, times] of uses) if (times > 1) bad.push(`${id}: this ID is used ${times} times.`)

  const checkTimes = (value: unknown, who: string): void => {
    if (Array.isArray(value)) { for (const item of value) checkTimes(item, who); return }
    if (!value || typeof value !== 'object') return
    const { video: name, at, start = 0, duration = 0 } = value as { video?: string; at?: number; start?: number; duration?: number }
    if (name === undefined) { for (const item of Object.values(value)) checkTimes(item, who); return }
    const video = videos[name]
    if (!video) bad.push(`${who}: there is no video "${name}".`)
    else if ((at ?? start + duration) > video.duration) bad.push(`${who}: ${JSON.stringify(value)} ends after the video, which is ${video.duration} seconds long.`)
  }
  for (const item of [...states, ...junctions, ...actions]) checkTimes(item, item.id)
  checkTimes(chart.left_out, 'left_out')

  const out = new Map<string, typeof actions>(); const into = new Map<string, typeof actions>()
  const leaving = (id: string) => out.get(id) ?? []; const leading = (id: string) => into.get(id) ?? []
  for (const action of actions) {
    const { id, from, to, preview, shown } = action
    for (const end of ['from', 'to'] as const) if (!nodes.has(action[end])) bad.push(`${id}: "${end}" is ${action[end]}, which does not exist.`)
    out.set(from, [...leaving(from), action]); into.set(to, [...leading(to), action])
    if (preview.duration < 2 || preview.duration > 10) bad.push(`${id}: the preview must last 2 to 10 seconds.`)
    if (preview.video !== shown.video || preview.start < shown.start - 20 || preview.start > shown.start + shown.duration) questions.push(`${id}: the preview is not in or just before "shown". Is that meant?`)
  }
  const names = (list: typeof actions) => list.map(action => action.id).join(', ')
  for (const state of states) {
    const { id } = state; const end = state.kind === 'terminal'
    if (end && leaving(id).length) bad.push(`${id}: it is terminal, yet ${names(leaving(id))} leaves it.`)
    if (end && !state.outcome) bad.push(`${id}: a terminal state needs an outcome.`)
    if (!end && !leaving(id).length) bad.push(`${id}: nothing leaves it, and it is not terminal. Is an action missing? If the coach simply stops there, it is terminal, with the winner "open".`)
    if (state.kind !== 'initial' && !leading(id).length) bad.push(`${id}: no action leads to it, and it is not initial.`)
    for (const entry of state.entries ?? []) if (entry.trim().split(/\s+/).length > 8) bad.push(`${id}: this entry is longer than 8 words: "${entry}".`)
  }
  for (const { id } of junctions) {
    const arms = leaving(id); const free = arms.filter(arm => !arm.condition)
    if (arms.length < 2) bad.push(`${id}: a junction needs at least two arms.`)
    if (free.length > 1) bad.push(`${id}: ${names(free)} are all without a condition. Exactly one arm may apply at a time, so only one can be the default.`)
    if (!free.length) questions.push(`${id}: it has no default arm. Do its conditions cover every case between them? If not, what happens otherwise, according to the coach?`)
    if (new Set(arms.flatMap(arm => arm.condition?.text.toLowerCase() ?? [])).size < arms.length - free.length) bad.push(`${id}: two arms have the same condition.`)
    if (!leading(id).length) bad.push(`${id}: no action leads to it.`)
  }
  const starts = states.filter(state => state.kind === 'initial').map(state => state.id)
  if (!starts.length) bad.push('There is no initial state.')
  const reached = new Set(starts)
  for (const id of reached) for (const action of leaving(id)) reached.add(action.to)
  for (const id of nodes) if (!reached.has(id)) bad.push(`${id}: it cannot be reached from an initial state.`)

  const members = new Set([...states, ...groups].map(item => item.id)); const held = new Map<string, number>()
  for (const group of groups) for (const member of group.members) {
    held.set(member, (held.get(member) ?? 0) + 1)
    if (!members.has(member)) bad.push(`${group.id}: member ${member} is not a state or a group.`)
  }
  for (const [member, times] of held) if (times > 1) bad.push(`${member}: it is in more than one group.`)
  return { mistakes: bad, questions }
}
