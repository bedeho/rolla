// Suggested instructionals: the ones in the library most like what was watched lately.
//
// Worked out on the computer from what Rolla already knows of each instructional: its labels
// (techniques read from titles, chapters and transcripts; who teaches it; where it is from) and the
// words in its title, video titles and chapter titles. No AI and no network. What is rare in the
// library counts for more than what is everywhere: two courses on the K guard are more alike than
// two that both mention chokes.

import { displayTitle } from './instructional-title'
import { normalizeLabelText, type LabelKind } from './labels'

export interface SuggestionSource {
  id: string
  title: string
  /** `score` is how strong the evidence for the label is: 100 for a title, less for chapters and speech, more by hand. */
  labels: Array<{ id: string; kind: LabelKind; name: string; category: string | null; score: number }>
  videoTitles: string[]
  chapterTitles: string[]
}
export interface WatchedSource {
  id: string
  /** When it was last opened or watched, in ms since 1970. */
  lastWatchedAt: number
  /** How much of it was watched, or how far in it was left. */
  watchedMs: number
}
export interface Suggestion {
  id: string
  score: number
  /** The watched instructional it is most like. */
  because: string
  /** The techniques the two share, what they are most about first. */
  themes: string[]
}

type Vector = Map<string, number>
interface Profile { techniques: Vector; areas: Vector; words: Vector; instructors: Vector; academies: Vector }
export interface SuggestionIndex { profiles: Map<string, Profile>; names: Map<string, string>; /** Labels that are a style, not a technique. */ styles: Set<string> }

/** How much each kind of likeness counts, adding up to 1. */
const WEIGHTS: Record<keyof Profile, number> = { techniques: 0.55, words: 0.2, instructors: 0.12, areas: 0.1, academies: 0.03 }
const FIELDS = Object.keys(WEIGHTS) as Array<keyof Profile>

/** "Fundamentals", "Drills", "Competition": how something is taught, which says little about what. */
const STYLE_AREA = 'concept'
const STYLE_WEIGHT = 0.3

/** Only this many of the latest watched count. */
const RECENT_COUNT = 12
/** Something watched this long before the latest counts half as much. */
const HALF_LIFE_MS = 14 * 86_400_000
/** Watching this much of an instructional counts in full; only opening it counts for a little. */
const FULL_INTEREST_MS = 30 * 60_000
const OPENED_INTEREST = 0.25
/** Less like what was watched than this is not worth suggesting. */
const MINIMUM_SCORE = 0.12
/** Something named after one technique has about 1 to 2 of evidence; one that mentions it in speech, a few hundredths. */
const LABEL_DOUBT = 0.25
/** How much being like a suggestion already made counts against the next, so they aren't all one series. */
const REPEAT_PENALTY = 0.4

const STOP_WORDS = new Set((
  'a an and are as at be by for from how in into is it its of off on or out over s t that the their this to under up vs with without your you '
  + 'bjj jiu jitsu jiujitsu gi nogi part volume vol video chapter intro introduction outro conclusion instructional course system series masterclass master class seminar guide '
  + 'guard position positions technique techniques one two three four five six seven eight'
).split(' '))
const wordsOf = (text: string) => normalizeLabelText(text).split(' ').filter(word => word.length > 1 && !/^\d+p?$/.test(word) && !STOP_WORDS.has(word))

/** Scales a vector to length 1, or less by `doubt`: when little is known, a match on it says little. */
function unit(vector: Vector, doubt: number): Vector {
  let sum = 0
  for (const value of vector.values()) sum += value * value
  if (!sum) return vector
  const length = Math.sqrt(sum + doubt)
  for (const [key, value] of vector) vector.set(key, value / length)
  return vector
}

/**
 * How much an instructional is about a label. What it is named after (100, or more by hand) counts
 * in full; one of its folders or videos naming it, a fifth to a half; a chapter or speech, a little.
 */
const strength = (score: number) => (score >= 100 ? 1 : (0.75 * Math.max(score, 5) / 100) ** 2)

/** What each instructional is about, to compare them by. Reading the library is the slow part, so keep it until the library changes. */
export function suggestionIndex(sources: readonly SuggestionSource[]): SuggestionIndex {
  const names = new Map<string, string>()
  const styles = new Set<string>()
  const raw = new Map<string, Profile>()
  for (const source of sources) {
    const profile: Profile = { techniques: new Map(), areas: new Map(), words: new Map(), instructors: new Map(), academies: new Map() }
    const raise = (vector: Vector, key: string, by: number) => vector.set(key, (vector.get(key) ?? 0) + by)
    for (const label of source.labels) {
      names.set(label.id, label.name)
      if (label.kind === 'instructor') profile.instructors.set(label.id, 1)
      else if (label.kind === 'academy') profile.academies.set(label.id, 1)
      // Labels people made themselves are themes too.
      else {
        const weight = strength(label.score) * (label.category === STYLE_AREA ? STYLE_WEIGHT : 1)
        profile.techniques.set(label.id, weight)
        if (label.category && label.category !== STYLE_AREA) raise(profile.areas, label.category, weight)
        if (label.category === STYLE_AREA) styles.add(label.id)
      }
    }
    for (const word of new Set(wordsOf(displayTitle(source.title).title))) raise(profile.words, word, 2)
    const counts: Vector = new Map()
    for (const text of [...source.videoTitles, ...source.chapterTitles]) for (const word of new Set(wordsOf(text))) raise(counts, word, 1)
    // Said in many chapters counts more than in one, but not many times more.
    for (const [word, count] of counts) raise(profile.words, word, Math.log2(1 + count) / 2)
    raw.set(source.id, profile)
  }
  for (const field of FIELDS) {
    const seenIn: Vector = new Map()
    for (const profile of raw.values()) for (const key of profile[field].keys()) seenIn.set(key, (seenIn.get(key) ?? 0) + 1)
    for (const profile of raw.values()) {
      // Both sides of a comparison carry this, so a match counts by how rare it is, once.
      for (const [key, value] of profile[field]) profile[field].set(key, value * Math.sqrt(Math.log(1 + raw.size / seenIn.get(key)!)))
      unit(profile[field], field === 'techniques' || field === 'areas' ? LABEL_DOUBT : 0)
    }
  }
  return { profiles: raw, names, styles }
}

function cosine(a: Vector, b: Vector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  let sum = 0
  for (const [key, value] of small) sum += value * (large.get(key) ?? 0)
  return sum
}
/** How much like `a` another instructional is, from 0 to 1, by what is known of `a`: one without labels goes by its words. */
function likeness(a: Profile, b: Profile): number {
  let sum = 0
  let known = 0
  for (const field of FIELDS) {
    if (!a[field].size) continue
    known += WEIGHTS[field]
    sum += WEIGHTS[field] * cosine(a[field], b[field])
  }
  return known ? sum / known : 0
}

/**
 * The instructionals most like what was watched lately, the best first. `candidates` are the ids
 * that may be suggested, usually the ones never watched. Watching for longer, and more recently,
 * counts for more. Recent is measured from the latest watched, so a break from training doesn't
 * empty the list.
 */
export function suggest(index: SuggestionIndex, watched: readonly WatchedSource[], candidates: Iterable<string>, limit = 24): Suggestion[] {
  const recent = watched.filter(item => index.profiles.has(item.id) && item.lastWatchedAt > 0).sort((a, b) => b.lastWatchedAt - a.lastWatchedAt).slice(0, RECENT_COUNT)
  if (!recent.length) return []
  const latest = recent[0].lastWatchedAt
  const seeds = recent.map(item => ({
    id: item.id,
    profile: index.profiles.get(item.id)!,
    weight: 0.5 ** ((latest - item.lastWatchedAt) / HALF_LIFE_MS) * (OPENED_INTEREST + (1 - OPENED_INTEREST) * Math.min(1, item.watchedMs / FULL_INTEREST_MS)),
  }))
  const total = seeds.reduce((sum, seed) => sum + seed.weight, 0)
  const strongest = Math.max(...seeds.map(seed => seed.weight))
  const watchedIds = new Set(watched.map(item => item.id))
  const pool: Array<{ id: string; profile: Profile; score: number; because: (typeof seeds)[number]; repeat: number }> = []
  for (const id of new Set(candidates)) {
    const profile = index.profiles.get(id)
    if (!profile || watchedIds.has(id)) continue
    let sum = 0
    let best = -1
    let because = seeds[0]
    for (const seed of seeds) {
      const value = seed.weight * likeness(seed.profile, profile)
      sum += value
      if (value > best) { best = value; because = seed }
    }
    // Like one of them closely, or like all of them somewhat: both are good reasons.
    const score = 0.5 * (sum / total) + 0.5 * (best / strongest)
    if (score >= MINIMUM_SCORE) pool.push({ id, profile, score, because, repeat: 0 })
  }
  const chosen: Suggestion[] = []
  while (chosen.length < limit && pool.length) {
    let at = 0
    const worth = (item: (typeof pool)[number]) => item.score * (1 - REPEAT_PENALTY * item.repeat)
    for (let i = 1; i < pool.length; i++) if (worth(pool[i]) > worth(pool[at])) at = i
    const [next] = pool.splice(at, 1)
    chosen.push({ id: next.id, score: next.score, because: next.because.id, themes: sharedThemes(index, next.because.profile, next.profile) })
    for (const item of pool) item.repeat = Math.max(item.repeat, likeness(item.profile, next.profile))
  }
  return chosen
}

/** The two techniques that make two instructionals alike the most. */
function sharedThemes(index: SuggestionIndex, a: Profile, b: Profile): string[] {
  return [...a.techniques]
    .filter(([id]) => !index.styles.has(id))
    .map(([id, value]) => ({ id, value: value * (b.techniques.get(id) ?? 0) }))
    .filter(item => item.value > 0)
    .sort((x, y) => y.value - x.value)
    .slice(0, 2)
    .map(item => index.names.get(item.id)!)
}
