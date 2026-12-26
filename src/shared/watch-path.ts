// How far someone is in a whole instructional, apart from the timeline of the video on screen, and
// what comes next. Shown by the phone's player (phone/src/path.ts) and by Rolla's own in full
// screen (src/renderer/src/watch-path.tsx), where the outline isn't in view.
//
// It follows what an instructional really has. Each block is a chapter, or a whole video when none
// of them has chapters. They stand in groups: the volumes, the sections the videos come in, or a
// single group when there is neither.
import { VIDEO_END_MS, type PlayPoint } from './watch-next'
import type { QuizSegmentResult } from './watch-quiz'
import { chapterEnds, VIEWED_SHARE } from './watch-ranges'

export type PathUnit = 'chapter' | 'video' | 'volume' | 'part'
/** A chapter, or a whole video without any. */
export interface PathPart { videoId: string; startMs: number; endMs: number | null; title: string; chapter: boolean }
/** title: null when there is nothing to tell groups apart by. */
export interface PathGroup { title: string | null; unit: PathUnit; parts: PathPart[] }
export interface PathVideo {
  id: string
  /** Its name as shown, made readable from its file name (video-names.ts). */
  name: string
  /** The volume's name from its publisher ("Volume 2"), if it has one. */
  label: string | null
  durationMs: number | null
  /** Sorted by start. */
  chapters: ReadonlyArray<{ title: string; startMs: number }>
  /** The heading it comes under, if the videos have any. */
  section?: string | null
}

const VOLUME_NAME = /^(Volume|Part) (\d+)$/

/** What videos without chapters are called: "Volume 1", "Volume 2" … are volumes. */
function unitOf(names: string[]): PathUnit {
  const kinds = new Set(names.map(name => VOLUME_NAME.exec(name)?.[1]))
  return kinds.size > 1 ? 'video' : kinds.has('Volume') ? 'volume' : kinds.has('Part') ? 'part' : 'video'
}

/** The instructional's parts in the order they are taught, in their groups. */
export function watchPath(videos: readonly PathVideo[]): PathGroup[] {
  const nameOf = (video: PathVideo) => video.label ?? video.name
  const whole = (video: PathVideo): PathPart => ({ videoId: video.id, startMs: 0, endMs: video.durationMs, title: nameOf(video), chapter: false })
  if (videos.some(video => video.chapters.length)) {
    return videos.map(video => {
      const ends = chapterEnds(video.chapters.map(chapter => chapter.startMs), video.durationMs)
      return {
        title: videos.length > 1 ? nameOf(video) : null,
        unit: video.chapters.length ? 'chapter' : 'video',
        parts: video.chapters.length ? video.chapters.map((chapter, index) => ({ videoId: video.id, startMs: chapter.startMs, endMs: ends[index], title: chapter.title, chapter: true })) : [whole(video)],
      }
    })
  }
  const unit = unitOf(videos.map(nameOf))
  const groups: PathGroup[] = []
  for (const video of videos) {
    const title = video.section ?? null
    const last = groups[groups.length - 1]
    if (last && last.title === title) last.parts.push(whole(video))
    else groups.push({ title, unit, parts: [whole(video)] })
  }
  return groups
}

export const partKey = (part: Pick<PathPart, 'videoId' | 'startMs'>) => `${part.videoId}:${Math.round(part.startMs)}`
const partsOf = (groups: readonly PathGroup[]) => groups.flatMap(group => group.parts)

/** Nothing to show for a single video without chapters: its own timeline says it all. */
export const hasPath = (groups: readonly PathGroup[]): boolean => partsOf(groups).length > 1

/** Playback this little before a part's start counts as in it: a seek may land a moment early. */
export const EARLY_MS = 500
/** The part playing at a place in a video: the last one that has started. */
export function partAt(groups: readonly PathGroup[], videoId: string, positionMs: number): PathPart | null {
  const parts = partsOf(groups).filter(part => part.videoId === videoId)
  return parts.findLast(part => part.startMs <= positionMs + EARLY_MS) ?? parts[0] ?? null
}
/** Which group a part is in; -1 for none. */
export const groupOf = (groups: readonly PathGroup[], part: PathPart | null): number => (part ? groups.findIndex(group => group.parts.some(item => partKey(item) === partKey(part))) : -1)
export function partAfter(groups: readonly PathGroup[], part: PathPart): PathPart | null {
  const parts = partsOf(groups)
  const index = parts.findIndex(item => partKey(item) === partKey(part))
  return index < 0 ? null : parts[index + 1] ?? null
}

/** Left this soon after its start, a part was only passed by: where it was left before that still holds. */
export const PASSED_MS = 3000
/** Where to carry on in a part: where it was last left off, or its start if that was at its end. */
export function resumeIn(groups: readonly PathGroup[], part: PathPart, places: ReadonlyArray<PlayPoint & { updatedAt: number }>): number {
  let last: (typeof places)[number] | null = null
  for (const place of places) {
    const at = partAt(groups, place.videoId, place.positionMs)
    if (at && partKey(at) === partKey(part) && place.positionMs >= part.startMs + PASSED_MS && (!last || place.updatedAt > last.updatedAt)) last = place
  }
  if (!last) return part.startMs
  // Places are saved every few seconds, so one that was played to its end was left a little before it.
  const ended = part.endMs !== null && last.positionMs >= part.endMs - Math.min(VIDEO_END_MS, (part.endMs - part.startMs) / 2)
  return ended ? part.startMs : last.positionMs
}

// ---------- In words ----------

const count = (number: number, unit: PathUnit) => `${number} ${unit}${number === 1 ? '' : 's'}`
export const partLength = (part: PathPart): number | null => (part.endMs === null ? null : part.endMs - part.startMs)
export function lengthLabel(ms: number | null): string {
  if (!ms) return ''
  const minutes = Math.max(1, Math.round(ms / 60_000))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`
}

type Done = (part: PathPart) => boolean

/** Under the blocks: where in the instructional, and how much of that is done. */
export function pathCaption(groups: readonly PathGroup[], at: number, done: Done): { where: string; progress: string } {
  const group = groups[at]
  if (!group) return { where: '', progress: '' }
  // A section of one video would only repeat its name.
  if (group.title === null || (groups.length > 1 && group.parts.length === 1)) return { where: wholeCaption(groups, done), progress: '' }
  const numbered = VOLUME_NAME.exec(group.title)
  const where = numbered && Number(numbered[2]) === at + 1 && groups.length > 1 ? `${group.title} of ${groups.length}` : group.title
  return { where, progress: group.parts.length > 1 ? `${group.parts.filter(done).length} of ${count(group.parts.length, group.unit)} done` : '' }
}

/** How much of everything is done: "31 of 31 chapters done". */
export function wholeCaption(groups: readonly PathGroup[], done: Done): string {
  const parts = partsOf(groups)
  const unit = groups.some(group => group.unit === 'chapter') ? 'chapter' : groups[0]?.unit ?? 'video'
  return `${parts.filter(done).length} of ${count(parts.length, unit)} done`
}

/** The same in one line, over a question. */
export function pathLine(groups: readonly PathGroup[], at: number, done: Done): string {
  const group = groups[at]
  if (!group) return ''
  if (group.title === null || group.parts.length === 1) return wholeCaption(groups, done)
  return `${group.title}, ${group.parts.filter(done).length} of ${count(group.parts.length, group.unit)}`
}

// ---------- The blocks ----------

export interface PathBlock {
  state: 'done' | 'now' | 'later'
  /** How much of a volume folded into one block is done, from 0 to 1. */
  share: number
  /** The part it stands for; null for a folded volume. */
  part: PathPart | null
}
export interface PathBlocks {
  groups: Array<{ folded: boolean; blocks: PathBlock[] }>
  /** Between blocks and between groups, and the width of a folded volume, in pixels. */
  gap: number
  groupGap: number
  foldedWidth: number
}

/** A block narrower than this is a sliver. */
const NARROWEST = 4

/**
 * The blocks for a row `width` pixels wide. When they don't all fit, every group but the one
 * playing folds into a single block, and what still doesn't fit moves closer together.
 */
export function pathBlocks(groups: readonly PathGroup[], now: PathPart | null, done: Done, width: number): PathBlocks {
  const at = groupOf(groups, now)
  const total = partsOf(groups).length
  const breaks = groups.length - 1
  const groupGap = groups.length > 12 ? 4 : 8
  const fold = breaks > 0 && at >= 0 && total * NARROWEST + (total - groups.length) * 2 + breaks * groupGap > width
  const shown = fold ? groups[at].parts.length : total
  // As wide as the blocks beside it when there is room: a short section must not look like half of everything.
  const even = Math.floor((width - breaks * groupGap - (shown - 1) * 2) / (breaks + shown))
  const foldedWidth = fold ? Math.max(2, even, Math.min(20, Math.floor((width * 0.5 - breaks * groupGap) / breaks))) : 0
  const room = width - breaks * groupGap - (fold ? breaks * foldedWidth : 0)
  const gap = [2, 1].find(size => (room - (shown - 1) * size) / shown >= (size === 2 ? NARROWEST - 1 : 2)) ?? 0
  const current = now && partKey(now)
  return {
    gap, groupGap, foldedWidth,
    groups: groups.map((group, index) => {
      if (fold && index !== at) {
        const share = group.parts.filter(done).length / group.parts.length
        return { folded: true, blocks: [{ state: share === 1 ? 'done' : 'later', share, part: null }] }
      }
      return { folded: false, blocks: group.parts.map(part => { const state = partKey(part) === current ? 'now' : done(part) ? 'done' : 'later'; return { state, share: state === 'done' ? 1 : 0, part } }) }
    }),
  }
}

// ---------- Questions answered ----------

/** How a part's questions went the last time: any answered wrong, and it is one to watch again. */
export interface PartResult { result: 'right' | 'missed'; /** Where to watch it again from. */ fromMs: number }

/** The parts asked about while watching, by partKey. Those only skipped are left out. */
export function partResults(groups: readonly PathGroup[], segments: readonly QuizSegmentResult[]): Map<string, PartResult> {
  const results = new Map<string, PartResult>()
  for (const part of partsOf(groups)) {
    const own = segments.filter(segment => segment.videoId === part.videoId && segment.startMs >= part.startMs && (part.endMs === null || segment.startMs < part.endMs))
    const wrong = own.filter(segment => segment.last === 'wrong').sort((a, b) => a.startMs - b.startMs)[0]
    if (wrong) results.set(partKey(part), { result: 'missed', fromMs: Math.max(part.startMs, wrong.rewatchMs) })
    else if (own.some(segment => segment.last === 'correct')) results.set(partKey(part), { result: 'right', fromMs: part.startMs })
  }
  return results
}

/** The parts of a group (or of everything, when it has no name), and how many of them were answered right. */
const scopeOf = (groups: readonly PathGroup[], at: number) => (groups[at]?.title === null ? partsOf(groups) : groups[at]?.parts ?? [])
export function rightSoFar(groups: readonly PathGroup[], at: number, results: ReadonlyMap<string, PartResult>): number {
  return scopeOf(groups, at).filter(part => results.get(partKey(part))?.result === 'right').length
}

// ---------- The end of a volume ----------

/** Missing a tenth of the chapters is still having watched a volume: few people sit through every outro. */
const FINISHED_SHARE = 0.9
/** A chapter's question comes only when this much of it, up to its end, is watched (watch-quiz.ts), with a little to spare. */
const LATEST_RESTART = 0.45
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

export type PartState = 'right' | 'missed' | 'seen' | 'later'
export interface PathFinish {
  title: string
  /** "16 of 18 right", or without questions how much was watched. */
  score: string
  states: PartState[]
  /** What to watch again, and from where. */
  again: Array<{ part: PathPart; fromMs: number }>
  /** "Watch the two you missed", or null when nothing was. */
  againLabel: string | null
  /** How long that takes. */
  againMs: number
  /** What follows, or null at the end of the instructional. */
  next: PathPart | null
  /** "Play Volume 3", or null at the end. */
  nextLabel: string | null
}

/**
 * What to show when `part` has ended: a volume with chapters was finished, or the whole
 * instructional. Null when there is more to come, or too little of it was watched to call it done.
 * Sections of short videos aren't stopped at: they end every few minutes.
 */
export function pathFinish(groups: readonly PathGroup[], part: PathPart, done: Done, results: ReadonlyMap<string, PartResult>): PathFinish | null {
  const at = groupOf(groups, part)
  const group = groups[at]
  if (!group || !hasPath(groups)) return null
  const next = partAfter(groups, part)
  const chapters = group.unit === 'chapter' && group.parts.length > 1
  if (next && (!chapters || groupOf(groups, next) === at)) return null
  const parts = chapters ? group.parts : partsOf(groups)
  if (parts.filter(done).length < Math.ceil(parts.length * FINISHED_SHARE)) return null
  const states = parts.map((item): PartState => results.get(partKey(item))?.result ?? (done(item) ? 'seen' : 'later'))
  const right = states.filter(state => state === 'right').length
  const missed = parts.filter((_, index) => states[index] === 'missed')
  const again = missed.map(item => {
    const { fromMs } = results.get(partKey(item))!
    // Later than this and its question wouldn't come up again.
    return { part: item, fromMs: item.chapter && item.endMs !== null ? Math.min(fromMs, Math.round(item.startMs + (item.endMs - item.startMs) * LATEST_RESTART)) : fromMs }
  })
  const totalMs = parts.reduce((sum, item) => sum + (partLength(item) ?? 0), 0)
  const following = next && groups[groupOf(groups, next)].title
  return {
    title: chapters && group.title ? `${group.title} done` : `All ${count(parts.length, group.unit)} done`,
    score: right + missed.length ? `${right} of ${right + missed.length} right` : [count(parts.length, group.unit), lengthLabel(totalMs)].filter(Boolean).join(', '),
    states, again,
    againLabel: missed.length ? `Watch the ${WORDS[missed.length] ?? missed.length} you missed` : null,
    againMs: again.reduce((sum, item) => sum + Math.max(0, (item.part.endMs ?? item.fromMs) - item.fromMs), 0),
    next, nextLabel: next ? `Play ${following ?? next.title}` : null,
  }
}

export interface FinishLine { width: number; height: number; /** An SVG path. */ path: string; points: Array<[x: number, y: number]>; radius: number; stroke: number }

/** Where the line of a finished volume runs, back and forth, with a stop for each part. */
export function finishLine(parts: number, width: number, height: number, big: boolean): FinishLine {
  const wanted = big ? 6 : width > 370 ? 6 : 4
  const rowsThatFit = Math.max(1, Math.floor(height / (big ? 70 : 46)))
  const perRow = Math.max(2, Math.min(parts, Math.max(wanted, Math.ceil(parts / rowsThatFit))))
  const rows = Math.ceil(parts / perRow)
  const spacing = width / perRow
  const radius = Math.max(4, Math.min(big ? 24 : 16, spacing * 0.2))
  const stroke = Math.max(3, Math.round(radius * 0.7))
  const edge = radius + stroke / 2
  const stepX = perRow > 1 ? (width - 2 * edge) / (perRow - 1) : 0
  const stepY = rows > 1 ? Math.min(big ? 128 : 76, (height - 2 * edge) / (rows - 1)) : 0
  const points = Array.from({ length: parts }, (_, index): [number, number] => {
    const row = Math.floor(index / perRow), column = index % perRow
    return [edge + (row % 2 ? perRow - 1 - column : column) * stepX, edge + row * stepY]
  })
  // Straight along each row, and round the corner to the next.
  const bend = Math.min(26, stepY / 2, stepX / 2)
  const round = (value: number) => Math.round(value * 10) / 10
  let path = `M${round(points[0][0])} ${round(points[0][1])}`
  for (let row = 0; row < rows; row++) {
    const last = points[Math.min(parts, (row + 1) * perRow) - 1]
    const way = row % 2 ? -1 : 1
    if (row === rows - 1) { path += `L${round(last[0])} ${round(last[1])}`; continue }
    path += `L${round(last[0] - way * bend)} ${round(last[1])}Q${round(last[0])} ${round(last[1])} ${round(last[0])} ${round(last[1] + bend)}`
      + `L${round(last[0])} ${round(last[1] + stepY - bend)}`
    if (parts > (row + 1) * perRow + 1) path += `Q${round(last[0])} ${round(last[1] + stepY)} ${round(last[0] - way * bend)} ${round(last[1] + stepY)}`
  }
  return { width, height: round(2 * edge + (rows - 1) * stepY), path, points, radius, stroke }
}

// ---------- What comes next ----------

/** The next part is announced this long before the one playing ends, by the clock. */
export const NEXT_NOTICE_MS = 10_000
/** A part shorter than this ends before a notice would help. */
const SHORTEST_NOTICED_MS = 30_000

/** Seconds until the part playing ends, once that is close enough to say what comes next; else null. */
export function endsIn(part: PathPart, positionMs: number, rate: number): number | null {
  if (part.endMs === null || part.endMs - part.startMs < SHORTEST_NOTICED_MS) return null
  const left = (part.endMs - positionMs) / (rate || 1)
  return left > 0 && left <= NEXT_NOTICE_MS ? Math.ceil(left / 1000) : null
}

/** A moment to picture a part by: far enough in to be past titles and greetings. */
export function stillAt(part: PathPart): number {
  const length = partLength(part)
  return Math.round(part.startMs + (length === null ? 20_000 : Math.min(60_000, length * 0.35)))
}

/** A question comes a moment before a video's end, or just after a chapter's (watch-quiz.ts). */
const END_REACH_MS = 4000
/** Whether playback is where this part ends, so what follows can be offered. */
export const isEnding = (part: PathPart, positionMs: number): boolean => part.endMs !== null && Math.abs(part.endMs - positionMs) <= END_REACH_MS

/** The idea a part's questions are about, in a few words, when it is known. */
export function partIdea(part: PathPart, known: ReadonlyArray<{ videoId: string; startMs: number; concept: string }>): string {
  return part.chapter ? known.find(item => item.videoId === part.videoId && item.startMs === part.startMs)?.concept ?? '' : ''
}

/** Watched enough to count as done, unless it was marked by hand. */
export const isDone = (share: number, byHand: boolean | null | undefined): boolean => byHand ?? share >= VIEWED_SHARE
