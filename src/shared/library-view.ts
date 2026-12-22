// How the Instructionals page orders its library and splits it into shelves:
// one per instructor, academy or technique area, largest first.

import type { LabelKind } from './labels'

export type LibraryGroupBy = 'instructor' | 'academy' | 'area' | 'none'
export type LibrarySort = 'title' | 'recent' | 'runtime'
/** Technique-area shelves have an order of their own: what is most about the area first. */
export type LibraryAreaSort = LibrarySort | 'relevance'

export const LIBRARY_GROUPS: Array<{ id: LibraryGroupBy; name: string }> = [
  { id: 'instructor', name: 'Instructor' },
  { id: 'academy', name: 'Academy' },
  { id: 'area', name: 'Technique area' },
  { id: 'none', name: 'None' },
]
export const LIBRARY_SORTS: Array<{ id: LibrarySort; name: string }> = [
  { id: 'title', name: 'Title' },
  { id: 'recent', name: 'Recently added' },
  { id: 'runtime', name: 'Longest first' },
]
export const LIBRARY_AREA_SORTS: Array<{ id: LibraryAreaSort; name: string }> = [{ id: 'relevance', name: 'Most relevant' }, ...LIBRARY_SORTS]

/** One instructional, reduced to what ordering and grouping need. */
export interface LibraryEntry {
  id: string
  /** The title as the card shows it. */
  title: string
  createdAt: string
  runtimeMs: number
  /** `score` is how strong the evidence for the label is: 100 for a title, less for chapters and speech. */
  labels: Array<{ id: string; kind: LabelKind; name: string; category: string | null; score: number }>
}
export interface LibraryShelf {
  /** The label or category the shelf is for; "other" for what no shelf took. */
  id: string
  name: string
  /** Instructional ids, in the order the entries came. */
  items: string[]
}

/** An instructor or academy gets a shelf of its own from this many instructionals. */
export const SHELF_MINIMUM = 2

const byTitle = (a: LibraryEntry, b: LibraryEntry) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })

/** By relevance is by title here: relevance is to a technique area, which buildShelves knows. */
export function sortEntries<T extends LibraryEntry>(entries: readonly T[], sort: LibraryAreaSort): T[] {
  const compare =
    sort === 'recent' ? (a: T, b: T) => b.createdAt.localeCompare(a.createdAt) || byTitle(a, b)
    : sort === 'runtime' ? (a: T, b: T) => b.runtimeMs - a.runtimeMs || byTitle(a, b)
    : byTitle
  return [...entries].sort(compare)
}

/**
 * How much an instructional is about a technique area, as [strongest, share]: its strongest
 * label in the area, then how much of all its technique evidence is in the area. A course
 * named after a guard leads the guard shelf; one that mentions guards in passing trails it,
 * and a focused course comes before a survey of everything. A label added by hand counts as
 * a title does.
 */
export function areaRelevance(entry: LibraryEntry, category: string): [number, number] {
  let strongest = 0
  let inArea = 0
  let total = 0
  for (const label of entry.labels) {
    if (label.kind !== 'technique' || !label.category) continue
    const score = Math.min(Math.max(label.score, 0), 100)
    total += score
    if (label.category !== category) continue
    inArea += score
    strongest = Math.max(strongest, score)
  }
  return [strongest, total ? inArea / total : 0]
}

/**
 * Shelves for the entries, which keep their order inside each shelf. An entry is on every
 * shelf it belongs to (both instructors of a collaboration, each technique area it covers).
 * Instructors and academies with a single instructional share the last shelf with whatever
 * has no such label, so the page is not a column of one-card shelves.
 *
 * With `byRelevance`, a technique area's shelf has what is most about the area first (see
 * areaRelevance) and the entries' order only settles ties. Without it every area shelf opens
 * with the same broad courses, which are on all of them.
 */
export function buildShelves(entries: readonly LibraryEntry[], groupBy: LibraryGroupBy, categories: ReadonlyArray<{ id: string; name: string }>, byRelevance = false): LibraryShelf[] {
  if (groupBy === 'none') return []
  const shelves = new Map<string, LibraryShelf>()
  const add = (id: string, name: string, entry: LibraryEntry) => {
    const shelf = shelves.get(id) ?? { id, name, items: [] }
    if (!shelf.items.includes(entry.id)) shelf.items.push(entry.id)
    shelves.set(id, shelf)
  }
  const categoryNames = new Map(categories.map(category => [category.id, category.name]))
  for (const entry of entries)
    for (const label of entry.labels) {
      if (groupBy === 'area') {
        const name = label.kind === 'technique' && label.category ? categoryNames.get(label.category) : undefined
        if (name) add(label.category!, name, entry)
      } else if (label.kind === groupBy) add(label.id, label.name, entry)
    }
  const kept = [...shelves.values()].filter(shelf => groupBy === 'area' || shelf.items.length >= SHELF_MINIMUM)
  if (groupBy === 'area') {
    const order = new Map(categories.map((category, index) => [category.id, index]))
    kept.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    if (byRelevance) {
      const byId = new Map(entries.map(entry => [entry.id, entry]))
      for (const shelf of kept) {
        const relevance = new Map(shelf.items.map(id => [id, areaRelevance(byId.get(id)!, shelf.id)]))
        // Array.prototype.sort is stable: equally relevant entries keep the order they came in.
        shelf.items.sort((a, b) => relevance.get(b)![0] - relevance.get(a)![0] || relevance.get(b)![1] - relevance.get(a)![1])
      }
    }
  } else kept.sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name))
  const shelved = new Set(kept.flatMap(shelf => shelf.items))
  const rest = entries.filter(entry => !shelved.has(entry.id)).map(entry => entry.id)
  if (rest.length) kept.push({ id: 'other', name: !kept.length ? 'All instructionals' : groupBy === 'instructor' ? 'Other instructors' : 'Everything else', items: rest })
  return kept
}

/**
 * Every label of a kind that is on something, with what it is on in the entries' order: the most
 * used first. Unlike a shelf, one instructional is enough. "own" is what people made themselves,
 * and techniques outside every area, as in the browse rail's "Your labels".
 */
export function labelGroups(entries: readonly LibraryEntry[], kind: 'instructor' | 'academy' | 'own'): LibraryShelf[] {
  const groups = new Map<string, LibraryShelf>()
  for (const entry of entries)
    for (const label of entry.labels) {
      if (kind === 'own' ? !(label.kind === 'other' || (label.kind === 'technique' && !label.category)) : label.kind !== kind) continue
      const group = groups.get(label.id) ?? { id: label.id, name: label.name, items: [] }
      group.items.push(entry.id)
      groups.set(label.id, group)
    }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name))
}

/** Hours and minutes of video, as "12h 05m" or "45m". */
export function runtimeLabel(ms: number): string {
  const minutes = Math.round(ms / 60000)
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`
}
