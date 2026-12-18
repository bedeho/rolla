// Finds instructionals already in the library that are probably a given BJJ Fanatics product,
// so Rolla does not download gigabytes of something the user already has under another name.
//
// Local titles come from folder names and differ from the store's in many ways:
//   store:  "Modern 50/50 Fundamentals: Guard by Nick Salles and Danny Maira"
//   local:  "Nick Salles & Danny Maira - Modern 5050 Fundementals Guard [4] (1080p)"
// So titles are compared as sets of words after cleaning: release noise removed, "50/50" and
// "5050" made the same, small typos forgiven, the instructor's name looked for anywhere.
// Numbers must agree exactly ("Part 2" is not "Part 1"), and a different named instructor
// means a different product even with the same title ("Closed Guard Fundamentals").
// When the product's length is known, matching total length is strong evidence either way.
import { displayTitle } from '../shared/instructional-title'
import type { FanaticsMatch } from '../shared/bjjfanatics'
import type { AppDatabase } from './database'

export interface LocalInstructional { id: string; title: string; durationMs: number | null; videoCount: number; linkedProductId: string | null }

/** Instructionals in the library, with their length and the BJJ Fanatics product each is linked to. */
export function localInstructionals(db: Pick<AppDatabase, 'fanaticsLinks' | 'listVideos' | 'listInstructionals'>): LocalInstructional[] {
  const links = new Map(db.fanaticsLinks().filter(row => row.instructionalId && (row.status === 'imported' || row.status === 'linked')).map(row => [row.instructionalId!, row.productId]))
  const videos = db.listVideos()
  return db.listInstructionals().map(item => {
    const own = videos.filter(video => video.instructionalId === item.id)
    const known = own.every(video => video.durationMs)
    return { id: item.id, title: item.title, videoCount: own.length, durationMs: own.length && known ? own.reduce((sum, video) => sum + video.durationMs!, 0) : null, linkedProductId: links.get(item.id) ?? null }
  })
}
export interface ProductFacts { id: string; title: string; durationMs?: number | null }

const STOP = new Set(['by', 'the', 'and', 'of', 'a', 'an', 'to', 'in', 'on', 'for', 'from', 'with', 'vs', 'bjj', 'fanatics', 'vol', 'volume', 'volumes', 'part', 'instructional', 'series', 'complete', 'gi', 'nogi', 'no'])
// Release noise that names no product: resolution, codecs, sizes, episode counts.
const NOISE = /\[[^\]]*\]|\((?:[^)]*\d{3,4}p[^)]*|\d+|aac|web-?dl)\)|\b\d{3,4}p\b|\b[xh]\.?26[45]\b|\bweb-?dl\b|\bhevc\b|\baac\b|\bmp4\b|\b\d+h\d+m\b/gi

/** The words that identify a title, lowercased and without accents or noise. */
export function words(raw: string): string[] {
  // "Modern.50.50.Fundamentals" uses dots as spaces.
  const text = !/\s/.test(raw) && /[._]/.test(raw) ? raw.replace(/[._]+/g, ' ') : raw
  return text
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(NOISE, ' ')
    .toLowerCase()
    // "50/50", "50-50", "50 50" and "5050" are the same guard.
    .replace(/(\d+)\s*[/-]\s*(\d+)/g, '$1$2')
    .replace(/\b(\d+)\s+\1\b/g, '$1$1')
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(word => word && !STOP.has(word))
}

/** Whether two words are the same allowing one typo in longer words ("fundementals"). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  if (/\d/.test(a) || /\d/.test(b) || Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false
  // At most one insertion, deletion or substitution.
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++edits > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else { i++; j++ }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}
const contains = (haystack: string[], word: string) => haystack.some(other => sameWord(other, word))
const coverage = (needles: string[], haystack: string[]) => (needles.length ? needles.filter(word => contains(haystack, word)).length / needles.length : 0)
const numbers = (list: string[]) => list.filter(word => /^\d+$/.test(word)).sort().join(' ')

export interface TitleComparison { core: number; local: number; numbersAgree: boolean; instructor: 'same' | 'different' | 'unknown' }

/** How the store title and a local title compare. */
export function compareTitles(productTitle: string, localTitle: string): TitleComparison {
  const product = displayTitle(productTitle)
  const local = displayTitle(localTitle)
  const core = words(product.title)
  const productInstructor = words(product.instructor ?? '')
  const localAll = words(localTitle)
  const localInstructor = words(local.instructor ?? '')
  // The local title's words that are neither the product's title nor its instructor.
  const known = [...core, ...productInstructor]
  let instructor: TitleComparison['instructor'] = 'unknown'
  if (productInstructor.length) {
    // A surname is enough: "Salles" in "Nick Salles & Danny Maira".
    if (productInstructor.some(word => word.length > 2 && contains(localAll, word))) instructor = 'same'
    else if (localInstructor.length) instructor = 'different'
  }
  return {
    core: coverage(core, localAll),
    local: coverage(localAll.filter(word => !(instructor === 'same' && contains(productInstructor, word))), known),
    numbersAgree: numbers(core) === numbers(words(local.title)),
    instructor,
  }
}

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(60_000, b * 0.03)
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`

/**
 * Instructionals in the library that may be this product, best first. A library item linked
 * to the product is certain; otherwise matches are 'likely' or 'possible'.
 */
export function findMatches(product: ProductFacts, library: LocalInstructional[]): FanaticsMatch[] {
  const matches: Array<FanaticsMatch & { score: number }> = []
  for (const item of library) {
    if (item.linkedProductId === product.id) { matches.push({ kind: 'linked', instructionalId: item.id, title: item.title, reason: 'Added from this BJJ Fanatics instructional', score: 10 }); continue }
    // Linked to another product: it is that one, not this one.
    if (item.linkedProductId) continue
    const titles = compareTitles(product.title, item.title)
    const lengthKnown = Boolean(product.durationMs && item.durationMs)
    const sameLength = lengthKnown && close(item.durationMs!, product.durationMs!)
    const strongTitle = titles.core >= 0.8 && titles.local >= 0.6 && titles.numbersAgree && titles.instructor !== 'different'
    // Each title has a word the other lacks ("…: Guard" and "…: Passing"): siblings, not copies.
    const conflict = titles.core < 1 && titles.local < 1
    const someTitle = titles.core >= 0.5 && titles.numbersAgree && (titles.instructor === 'same' || titles.core >= 0.7) && (!conflict || sameLength) && (titles.instructor !== 'different' || sameLength)
    const sameInstructor = titles.instructor === 'same' ? ' and instructor' : ''
    if (strongTitle && (sameLength || !lengthKnown)) {
      matches.push({ kind: 'likely', instructionalId: item.id, title: item.title, reason: sameLength ? `Same title${sameInstructor} and length (${minutes(item.durationMs!)})` : `Same title${sameInstructor}`, score: 3 + titles.core + (sameLength ? 1 : 0) })
    } else if (someTitle && sameLength) {
      matches.push({ kind: 'likely', instructionalId: item.id, title: item.title, reason: `Similar title, same length (${minutes(item.durationMs!)})`, score: 2.5 + titles.core })
    } else if (strongTitle || someTitle) {
      const lengthNote = lengthKnown ? `, but ${minutes(item.durationMs!)} long instead of ${minutes(product.durationMs!)}` : ''
      matches.push({ kind: 'possible', instructionalId: item.id, title: item.title, reason: `Similar title${sameInstructor}${lengthNote}`, score: 1 + titles.core })
    }
  }
  return matches.sort((a, b) => b.score - a.score).map(({ kind, instructionalId, title, reason }) => ({ kind, instructionalId, title, reason }))
}
