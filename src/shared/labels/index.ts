// Labels on instructionals: who teaches it and what it covers.
//
// Rolla ships a library of instructor, academy and technique labels
// (./instructors.ts, ./academies.ts, ./techniques.ts) and applies them automatically from the instructional's
// title, folder, video titles, chapter titles and transcripts. People can add
// their own labels, add any label by hand and remove one that was applied
// wrongly; a removed automatic label stays removed.

import { INSTRUCTORS } from './instructors'
import { ACADEMIES } from './academies'
import { TECHNIQUE_CATEGORIES, TECHNIQUES } from './techniques'
export { TECHNIQUE_CATEGORIES } from './techniques'

/** Bump when the matching rules change, to label every instructional again. Changes to the lists are noticed by themselves. */
export const LABEL_LIBRARY_VERSION = 1

export type LabelKind = 'instructor' | 'academy' | 'technique' | 'other'
export const LABEL_KINDS: Array<{ id: LabelKind; name: string; plural: string }> = [
  { id: 'instructor', name: 'Instructor', plural: 'Instructors' },
  { id: 'academy', name: 'Academy or platform', plural: 'Academies & platforms' },
  { id: 'technique', name: 'Technique', plural: 'Techniques' },
  { id: 'other', name: 'Other', plural: 'Other' },
]

export interface LabelDefinition {
  /** "instructor:gordon-ryan", "academy:atos", "technique:heel-hook", or "custom:<uuid>" for a label someone made. */
  id: string
  kind: LabelKind
  name: string
  description: string
  /** A technique category id (see TECHNIQUE_CATEGORIES); null for other labels. */
  category: string | null
  /** Other names matched in titles and transcripts. */
  aliases: string[]
  /** Other names matched in titles only. */
  titleAliases: string[]
  /** Broader labels that also apply wherever this one does. */
  implies: string[]
  /** Never read from transcripts. */
  titlesOnly: boolean
  builtin: boolean
}

/**
 * How a label came to be on an instructional. 'auto' was applied by Rolla, 'user' by hand.
 * 'rejected' is an automatic label someone removed: it is not shown and is not applied again.
 */
export type LabelStatus = 'auto' | 'user' | 'rejected'
export interface LabelAssignment {
  instructionalId: string
  labelId: string
  status: LabelStatus
  /** Why Rolla applied it, for example "Title · 3 chapter titles". Null for labels added by hand. */
  evidence: string | null
  /** How strong the evidence is, to show the strongest labels first. */
  score: number
}
export interface LabelLibrary {
  labels: LabelDefinition[]
  assignments: LabelAssignment[]
  categories: Array<{ id: string; name: string }>
}
export interface LabelInput { kind: LabelKind; name: string; description?: string }

export const BUILTIN_LABELS: LabelDefinition[] = [
  ...INSTRUCTORS.map((item): LabelDefinition => ({
    id: `instructor:${item.id}`, kind: 'instructor', name: item.name, description: item.description, category: null,
    aliases: item.aliases ?? [], titleAliases: [], implies: [], titlesOnly: true, builtin: true,
  })),
  ...ACADEMIES.map((item): LabelDefinition => ({
    id: `academy:${item.id}`, kind: 'academy', name: item.name, description: item.description, category: null,
    aliases: item.aliases ?? [], titleAliases: [], implies: item.implies ?? [], titlesOnly: true, builtin: true,
  })),
  ...TECHNIQUES.map((item): LabelDefinition => ({
    id: `technique:${item.id}`, kind: 'technique', name: item.name, description: item.description, category: item.category,
    aliases: item.aliases ?? [], titleAliases: item.titleAliases ?? [], implies: (item.implies ?? []).map(id => `technique:${id}`),
    titlesOnly: Boolean(item.titlesOnly), builtin: true,
  })),
]
export const LABEL_CATEGORIES = TECHNIQUE_CATEGORIES
/**
 * Who teaches it and where it comes from. An instructional usually has one of
 * each, so these are read only from its own title, folder and video titles,
 * and in a filter any of the chosen ones matches.
 */
export const isSourceKind = (kind: LabelKind | undefined): boolean => kind === 'instructor' || kind === 'academy'

/** Lower case, no accents or apostrophes, words separated by single spaces: "D'Arce" → "darce", "50/50" → "50 50". */
export function normalizeLabelText(text: string): string {
  return text
    .normalize('NFKD').replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/['’`]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

interface TrieNode { children: Map<string, TrieNode>; labelId?: string }
const words = (text: string) => normalizeLabelText(text).split(' ').filter(Boolean)

/**
 * Finds label names in text, longest name first: "inside heel hook" is one
 * match, not also "heel hook". Plurals of the last word ("heel hooks",
 * "crosses") match too.
 */
export class LabelMatcher {
  private readonly titleRoot: TrieNode = { children: new Map() }
  private readonly speechRoot: TrieNode = { children: new Map() }
  /** Names claimed by more than one label; the first label keeps them. */
  readonly collisions: Array<{ name: string; labelIds: string[] }> = []
  private readonly owners = new Map<string, string>()

  constructor(labels: LabelDefinition[]) {
    const names: Array<{ parts: string[]; labelId: string; inSpeech: boolean }> = []
    for (const label of labels) {
      for (const name of [label.name, ...label.aliases]) names.push({ parts: words(name), labelId: label.id, inSpeech: !label.titlesOnly })
      for (const name of label.titleAliases) names.push({ parts: words(name), labelId: label.id, inSpeech: false })
    }
    for (const { parts, labelId } of names) {
      const key = parts.join(' ')
      const owner = this.owners.get(key)
      if (owner && owner !== labelId) this.collisions.push({ name: key, labelIds: [owner, labelId] })
      else this.owners.set(key, labelId)
    }
    // Exact names first, so a plural made up for one label ("cross" + "es")
    // never takes a name another label really has.
    for (const { parts, labelId, inSpeech } of names) if (parts.length && this.owners.get(parts.join(' ')) === labelId) this.insert(parts, labelId, inSpeech)
    for (const { parts, labelId, inSpeech } of names) {
      const last = parts[parts.length - 1]
      if (!last || /\d$/.test(last) || last.length < 3 || this.owners.get(parts.join(' ')) !== labelId) continue
      for (const suffix of ['s', 'es']) this.insert([...parts.slice(0, -1), `${last}${suffix}`], labelId, inSpeech)
    }
  }

  private insert(parts: string[], labelId: string, inSpeech: boolean): void {
    for (const root of inSpeech ? [this.titleRoot, this.speechRoot] : [this.titleRoot]) {
      let node = root
      for (const part of parts) {
        let next = node.children.get(part)
        if (!next) { next = { children: new Map() }; node.children.set(part, next) }
        node = next
      }
      node.labelId ??= labelId
    }
  }

  /** Labels named in the text, each once, in order of appearance. */
  match(text: string, source: 'title' | 'speech' = 'title'): string[] {
    const found: string[] = []
    const tokens = words(text)
    const root = source === 'title' ? this.titleRoot : this.speechRoot
    let i = 0
    while (i < tokens.length) {
      let node: TrieNode | undefined = root
      let best: { labelId: string; end: number } | null = null
      for (let j = i; j < tokens.length; j++) {
        node = node.children.get(tokens[j])
        if (!node) break
        if (node.labelId) best = { labelId: node.labelId, end: j + 1 }
      }
      if (best) { if (!found.includes(best.labelId)) found.push(best.labelId); i = best.end }
      else i += 1
    }
    return found
  }
}

export interface AutoLabelInput {
  title: string
  /** The folder the videos are in, which usually names the instructional and often the instructor. */
  folders: string[]
  videoTitles: string[]
  chapterTitles: string[]
  /** Transcript lines, read only for techniques. */
  transcript?: Iterable<string>
  /** Labels known from elsewhere, such as BJJ Fanatics for an instructional imported from there. */
  known?: AutoLabel[]
}
export interface AutoLabel { labelId: string; evidence: string; score: number }

/** Thresholds for labels read from transcripts: enough mentions, and among the instructional's main topics. */
export const TRANSCRIPT_RULES = { minLines: 12, shareOfTop: 0.3, maxLabels: 8 }
/** A technique named in one chapter title is a detail; in this many, a topic. */
export const MIN_CHAPTER_MATCHES = 2

/**
 * Works out which labels apply to an instructional and why. Instructors come
 * from the title, folder and video titles only: chapters and transcripts name
 * training partners and coaches as often as the person teaching.
 */
export function autoLabels(input: AutoLabelInput, labels: LabelDefinition[], matcher = new LabelMatcher(labels)): AutoLabel[] {
  const byId = new Map(labels.map(label => [label.id, label]))
  const hits = new Map<string, { title: boolean; folder: boolean; videos: number; chapters: number; lines: number }>()
  const hit = (labelId: string) => {
    let entry = hits.get(labelId)
    if (!entry) { entry = { title: false, folder: false, videos: 0, chapters: 0, lines: 0 }; hits.set(labelId, entry) }
    return entry
  }
  for (const id of matcher.match(input.title)) hit(id).title = true
  for (const folder of new Set(input.folders)) for (const id of matcher.match(folder)) hit(id).folder = true
  for (const title of input.videoTitles) for (const id of matcher.match(title)) hit(id).videos += 1
  for (const title of input.chapterTitles) for (const id of matcher.match(title)) if (!isSourceKind(byId.get(id)?.kind)) hit(id).chapters += 1
  if (input.transcript) {
    const lines = new Map<string, number>()
    for (const line of input.transcript) for (const id of matcher.match(line, 'speech')) if (byId.get(id)?.kind === 'technique') lines.set(id, (lines.get(id) ?? 0) + 1)
    const top = Math.max(0, ...lines.values())
    ;[...lines.entries()]
      .filter(([, count]) => count >= TRANSCRIPT_RULES.minLines && count >= top * TRANSCRIPT_RULES.shareOfTop)
      .sort((a, b) => b[1] - a[1])
      .slice(0, TRANSCRIPT_RULES.maxLabels)
      .forEach(([id, count]) => { hit(id).lines = count })
  }

  const result = new Map<string, AutoLabel>()
  for (const [labelId, entry] of hits) {
    const label = byId.get(labelId)
    if (!label) continue
    const reasons: string[] = []
    let score = 0
    if (entry.title) { reasons.push('Title'); score = Math.max(score, 100) }
    if (entry.folder) { reasons.push('Folder name'); score = Math.max(score, 90) }
    // A person named in one video title of a long course is a guest or an opponent, not the instructor.
    const videoEvidence = !isSourceKind(label.kind) || entry.videos * 2 >= input.videoTitles.length
    if (entry.videos && videoEvidence) { reasons.push(entry.videos === 1 ? 'A video title' : `${entry.videos} video titles`); score = Math.max(score, 60 + Math.min(entry.videos, 20)) }
    if (entry.chapters >= MIN_CHAPTER_MATCHES) { reasons.push(`${entry.chapters} chapter titles`); score = Math.max(score, 40 + Math.min(entry.chapters, 19)) }
    if (entry.lines) { reasons.push(`Said in ${entry.lines} transcript lines`); score = Math.max(score, 20 + Math.min(Math.round(entry.lines / 10), 19)) }
    if (reasons.length) result.set(labelId, { labelId, evidence: reasons.join(' · '), score })
  }
  for (const known of input.known ?? []) {
    if (!byId.has(known.labelId)) continue
    const found = result.get(known.labelId)
    result.set(known.labelId, found ? { ...found, evidence: `${known.evidence} · ${found.evidence}`, score: Math.max(found.score, known.score) } : known)
  }
  // Broader labels: "Inside heel hook" also means "Heel hook" and "Leg locks".
  const queue = [...result.values()]
  while (queue.length) {
    const source = queue.shift()!
    for (const impliedId of byId.get(source.labelId)?.implies ?? []) {
      if (result.has(impliedId) || !byId.has(impliedId)) continue
      const implied = { labelId: impliedId, evidence: `Implied by ${byId.get(source.labelId)!.name}`, score: Math.max(1, source.score - 15) }
      result.set(impliedId, implied)
      queue.push(implied)
    }
  }
  return [...result.values()].sort((a, b) => b.score - a.score)
}

/**
 * Which instructionals pass a label filter. Instructors are alternatives (an
 * instructional usually has one), and so are academies: any selected one of
 * each matches. Every other selected label must be present.
 */
export function matchesLabelFilter(applied: ReadonlySet<string>, selected: readonly string[], kindOf: (labelId: string) => LabelKind | undefined): boolean {
  for (const kind of ['instructor', 'academy'] as const) {
    const choices = selected.filter(id => kindOf(id) === kind)
    if (choices.length && !choices.some(id => applied.has(id))) return false
  }
  return selected.every(id => isSourceKind(kindOf(id)) || applied.has(id))
}
