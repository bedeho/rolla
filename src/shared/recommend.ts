// What to watch next that hasn't been watched yet, worked out from what has: instructionals on the
// same techniques, or by the same instructors. It uses only the library's own labels, so nothing is
// sent anywhere for it. Used by the phone's Home (phone/src/app.ts).
import type { LibraryEntry } from './library-view'
import { lastWatched, watchStatus, type WatchedItem } from './watch-next'

/** As many as a row on the phone's Home has. */
const COUNT = 12
/** No more than this many by one instructor, or a favourite one would be all there is. */
const PER_INSTRUCTOR = 3
/** What was watched this long before the latest counts half as much as it. */
const HALF_LIFE_MS = 30 * 86_400_000
/** Watched this long, an instructional counts in full. */
const FULL_INTEREST_MS = 60 * 60_000
/** An instructor's name says less about what an instructional teaches than its techniques do. */
const INSTRUCTOR_WEIGHT = 0.6
/** Less in common than this with everything watched is chance: a technique mentioned in passing in both. */
const LEAST_ALIKE = 0.1

type Entry = LibraryEntry & { item: WatchedItem }
type Traits = Map<string, number>

/**
 * What each entry is about, as how much of it is about each technique and instructor (the squares add
 * up to 1). A label on much of the library says little about any one of them, and one from the title
 * says far more than one only heard in the speech.
 */
function traitsOf(entries: readonly Entry[]): Map<string, Traits> {
  const telling = (entry: Entry) => entry.labels.filter(label => label.kind === 'technique' || label.kind === 'instructor')
  const counts = new Map<string, number>()
  for (const entry of entries) for (const label of telling(entry)) counts.set(label.id, (counts.get(label.id) ?? 0) + 1)
  return new Map(entries.map(entry => {
    const traits: Traits = new Map(telling(entry).map(label => {
      const strength = Math.min(Math.max(label.score, 0), 100) / 100
      return [label.id, strength ** 2 * Math.log(1 + entries.length / counts.get(label.id)!) * (label.kind === 'instructor' ? INSTRUCTOR_WEIGHT : 1)]
    }))
    const length = Math.hypot(...traits.values())
    return [entry.id, new Map([...traits].filter(([, value]) => value > 0).map(([id, value]) => [id, value / length]))]
  }))
}

/** From 0, nothing in common, to 1, the same. */
function likeness(a: Traits, b: Traits): number {
  let sum = 0
  for (const [id, value] of a) sum += value * (b.get(id) ?? 0)
  return sum
}

/**
 * Instructionals never opened, the most like what was watched first. What was watched longest and
 * latest counts most, and what was only opened doesn't count. Empty until something was watched.
 */
export function recommended<T extends Entry>(entries: readonly T[], count = COUNT): T[] {
  const watched = entries.filter(entry => lastWatched(entry.item) > 0 && watchStatus(entry.item) !== 'new')
  if (!watched.length) return []
  const traits = traitsOf(entries)
  const latest = Math.max(...watched.map(entry => lastWatched(entry.item)))
  const interests = watched.map(({ id, item }) => ({
    traits: traits.get(id)!,
    weight: 0.5 ** ((latest - lastWatched(item)) / HALF_LIFE_MS) * Math.min(1, 0.25 + item.watchedMs / FULL_INTEREST_MS),
  }))
  const ranked = entries
    .filter(entry => lastWatched(entry.item) === 0)
    .map(entry => {
      const alike = interests.map(interest => likeness(interest.traits, traits.get(entry.id)!))
      return { entry, closest: Math.max(...alike), score: alike.reduce((sum, value, index) => sum + value * interests[index].weight, 0) }
    })
    .filter(({ closest }) => closest >= LEAST_ALIKE)
    .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title))
  const by = new Map<string, number>()
  const picked: T[] = []
  for (const { entry } of ranked) {
    if (picked.length === count) break
    const instructors = entry.labels.filter(label => label.kind === 'instructor')
    if (instructors.some(label => (by.get(label.id) ?? 0) >= PER_INSTRUCTOR)) continue
    for (const label of instructors) by.set(label.id, (by.get(label.id) ?? 0) + 1)
    picked.push(entry)
  }
  return picked
}
