import { describe, expect, it } from 'vitest'
import type { LibraryEntry } from '../src/shared/library-view'
import { recommended } from '../src/shared/recommend'
import type { WatchedItem } from '../src/shared/watch-next'

const HOUR = 3_600_000, DAY = 24 * HOUR, NOW = 1000 * DAY
type Entry = LibraryEntry & { item: WatchedItem }
/** labels: "technique:closed guard", with how strong the evidence is after an @ (100 without). */
function entry(title: string, labels: string[], watched: { hours?: number; daysAgo?: number; opened?: boolean } = {}): Entry {
  const seen = watched.hours !== undefined || watched.opened
  const at = NOW - (watched.daysAgo ?? 0) * DAY
  return {
    id: title, title, createdAt: '', runtimeMs: 10 * HOUR,
    labels: labels.map(text => {
      const [id, score] = text.split('@')
      const [kind, name] = id.split(':') as ['technique' | 'instructor' | 'academy', string]
      return { id, kind, name, category: kind === 'technique' ? 'guards' : null, score: Number(score ?? 100) }
    }),
    item: { durationMs: 10 * HOUR, watchedMs: (watched.hours ?? 0) * HOUR, place: seen ? { positionMs: 0, updatedAt: at } : null, resume: seen ? { positionMs: 0, number: 1 } : null, lastWatchedAt: seen ? at : null },
  }
}
const titles = (entries: Entry[], count?: number) => recommended(entries, count).map(item => item.title)
/** Enough others that a label on a few of the library says something. */
const others = Array.from({ length: 20 }, (_, index) => entry(`Other ${index}`, [`technique:other ${index}`]))

describe('what is recommended', () => {
  it('is nothing until something was watched, not just opened', () => {
    const candidate = entry('X guard basics', ['technique:x guard'])
    expect(titles([entry('X guard', ['technique:x guard']), candidate])).toEqual([])
    expect(titles([entry('X guard', ['technique:x guard'], { opened: true }), candidate])).toEqual([])
  })

  it('is on the techniques or by the instructor of what was watched, the techniques first', () => {
    const library = [
      entry('Watched', ['technique:x guard', 'instructor:ana'], { hours: 2 }),
      entry('By Ana', ['technique:kimura', 'instructor:ana']), entry('More x guard', ['technique:x guard', 'instructor:bo']), ...others,
    ]
    expect(titles(library)).toEqual(['More x guard', 'By Ana'])
  })

  it('leaves out what was opened, watched or finished already', () => {
    const library = [
      entry('Watched', ['technique:x guard'], { hours: 2 }), entry('Opened', ['technique:x guard'], { opened: true }),
      entry('Finished', ['technique:x guard'], { hours: 10 }), entry('New', ['technique:x guard']), ...others,
    ]
    expect(titles(library)).toEqual(['New'])
  })

  it('counts what was watched latest and longest the most', () => {
    const candidates = [entry('Armbar', ['technique:armbar']), entry('X guard', ['technique:x guard'])]
    const order = (armbar: Parameters<typeof entry>[2], xGuard: Parameters<typeof entry>[2]) =>
      titles([entry('Seen armbar', ['technique:armbar'], armbar), entry('Seen x guard', ['technique:x guard'], xGuard), ...candidates, ...others])
    expect(order({ hours: 2, daysAgo: 90 }, { hours: 2 })).toEqual(['X guard', 'Armbar'])
    expect(order({ hours: 2 }, { hours: 2, daysAgo: 90 })).toEqual(['Armbar', 'X guard'])
    expect(order({ hours: 2 }, { hours: 0.05 })).toEqual(['Armbar', 'X guard'])
  })

  it('goes by what an instructional is named for before what it mentions, and leaves out chance mentions', () => {
    const library = [
      entry('Watched', ['technique:x guard', 'technique:kimura@20'], { hours: 2 }),
      entry('Mentions it', ['technique:x guard@50', 'technique:armbar']), entry('About it', ['technique:x guard']),
      entry('Mentions a mention', ['technique:kimura@20', 'technique:half guard']), ...others,
    ]
    expect(titles(library)).toEqual(['About it', 'Mentions it'])
  })

  it('goes by rare labels before those on much of the library, and not by the academy', () => {
    const common = Array.from({ length: 15 }, (_, index) => entry(`Sweeps ${index}`, ['technique:sweeps', 'academy:shop', `technique:other ${index}`]))
    const library = [entry('Watched', ['technique:sweeps', 'technique:x guard', 'academy:shop'], { hours: 2 }), entry('X guard', ['technique:x guard']), entry('Same shop', ['academy:shop']), ...common]
    expect(titles(library)[0]).toBe('X guard')
    expect(titles(library, 100)).not.toContain('Same shop')
  })

  it('still finds something after watching many different things', () => {
    const watched = Array.from({ length: 40 }, (_, index) => entry(`Watched ${index}`, [`technique:topic ${index}`], { hours: 2 }))
    expect(titles([...watched, entry('Topic 7 again', ['technique:topic 7']), ...others])).toEqual(['Topic 7 again'])
  })

  it('works in a library where everything has the same label', () => {
    expect(titles([entry('One', ['instructor:ana'], { hours: 1 }), entry('Two', ['instructor:ana'])])).toEqual(['Two'])
  })

  it('has at most three by one instructor, and no more than asked for', () => {
    const byAna = Array.from({ length: 6 }, (_, index) => entry(`Ana ${index}`, ['technique:x guard', 'instructor:ana']))
    const byBo = entry('Bo', ['technique:x guard@60', 'instructor:bo'])
    const library = [entry('Watched', ['technique:x guard', 'instructor:ana'], { hours: 2 }), ...byAna, byBo, ...others]
    expect(titles(library)).toEqual(['Ana 0', 'Ana 1', 'Ana 2', 'Bo'])
    expect(titles(library, 2)).toEqual(['Ana 0', 'Ana 1'])
  })
})
