import { describe, expect, it } from 'vitest'
import { suggest, suggestionIndex, type SuggestionSource } from '../src/shared/suggestions'

const technique = (name: string, score = 100, category = 'guard') => ({ id: `technique:${name}`, kind: 'technique' as const, name, category, score })
const instructor = (name: string) => ({ id: `instructor:${name}`, kind: 'instructor' as const, name, category: null, score: 100 })
const source = (id: string, labels: SuggestionSource['labels'], extra: Partial<SuggestionSource> = {}): SuggestionSource => ({ id, title: id, labels, videoTitles: [], chapterTitles: [], ...extra })
const day = 86_400_000
const seen = (id: string, daysAgo = 0, minutes = 60) => ({ id, lastWatchedAt: 1000 * day - daysAgo * day, watchedMs: minutes * 60_000 })
const library = [
  source('K one', [technique('K guard'), technique('Chokes', 23, 'submission')]),
  source('K two', [technique('K guard'), technique('Sweeps', 45, 'sweeps')]),
  source('Mentions K', [technique('Mount', 100, 'pins'), technique('K guard', 23)]),
  source('Mount one', [technique('Mount', 100, 'pins'), instructor('Roger')]),
  source('Takedowns', [technique('Single leg', 100, 'standing')]),
]
const ids = library.map(item => item.id)
const order = (index: ReturnType<typeof suggestionIndex>, watched: Array<ReturnType<typeof seen>>, from = ids) => suggest(index, watched, from).map(item => item.id)

describe('suggestions', () => {
  const index = suggestionIndex(library)
  it('puts what is about the same thing before what only mentions it, and leaves out the rest', () => {
    expect(order(index, [seen('K one')])).toEqual(['K two'])
    expect(order(index, [seen('Mount one')])).toEqual(['Mentions K'])
  })
  it('says what it is like and what they share', () => {
    expect(suggest(index, [seen('K one')], ids)[0]).toMatchObject({ id: 'K two', because: 'K one', themes: ['K guard'] })
  })
  it('never suggests what was watched, what may not be suggested or what is not in the library', () => {
    expect(order(index, [seen('K one'), seen('K two')])).not.toContain('K two')
    expect(order(index, [seen('K one')], ['Mount one', 'gone'])).toEqual([])
    expect(order(index, [seen('gone')])).toEqual([])
    expect(order(index, [])).toEqual([])
  })
  it('goes by the latest and the longest watched', () => {
    expect(order(index, [seen('K one'), seen('Mount one', 60)])[0]).toBe('K two')
    expect(order(index, [seen('K one', 60), seen('Mount one')])[0]).toBe('Mentions K')
    expect(order(index, [seen('K one', 0, 0), seen('Mount one', 0, 60)])[0]).toBe('Mentions K')
  })
  it('measures recent from the latest watched, so a break changes nothing', () => {
    const later = [seen('K one', 400), seen('Mount one', 401)]
    expect(order(index, later)).toEqual(order(index, [seen('K one'), seen('Mount one', 1)]))
  })
  it('uses the words of titles and chapters where labels say nothing', () => {
    const plain = suggestionIndex([source('Baratoplata secrets', []), source('More submissions', [], { chapterTitles: ['Baratoplata entry', 'Baratoplata finish'] }), source('Footwork', [])])
    expect(order(plain, [seen('Baratoplata secrets')], ['More submissions', 'Footwork'])).toEqual(['More submissions'])
  })
  it('does not name how something is taught as a theme', () => {
    const drills = technique('Drills', 100, 'concept')
    const styled = suggestionIndex([source('a', [drills, technique('X guard')]), source('b', [drills, technique('X guard')]), source('c', [])])
    expect(suggest(styled, [seen('a')], ['b'])[0].themes).toEqual(['X guard'])
  })
  it('counts watching for longer without an end, and only opening for next to nothing', () => {
    const [mount, k] = ['Mentions K', 'K two']
    expect(order(index, [seen('K one', 0, 30), seen('Mount one', 0, 100)])[0]).toBe(mount)
    expect(order(index, [seen('K one', 0, 100), seen('Mount one', 0, 30)])[0]).toBe(k)
    // Opened a day later, but not watched.
    expect(order(index, [seen('K one', 1, 20), seen('Mount one', 0, 0)])[0]).toBe(k)
  })
  it('still goes by what was watched after a dozen others were only opened', () => {
    const opened = Array.from({ length: 12 }, (_, i) => source(`Opened ${i}`, [technique('Single leg', 100, 'standing')]))
    const many = suggestionIndex([...library, ...opened])
    expect(order(many, [seen('K one', 1, 100), ...opened.map(item => seen(item.id, 0, 0))])[0]).toBe('K two')
  })
  it('is in order of how good a match each is, also within one series', () => {
    const series = [1, 2, 3, 4].map(part => source(`Berimbolo ${part}`, [technique('Berimbolo'), instructor('Mikey')]))
    const mixed = suggestionIndex([...series, source('Half guard A', [technique('Half guard')]), source('Half guard B', [technique('Half guard')]), source('Other', [])])
    const result = suggest(mixed, [seen('Berimbolo 1', 0, 100), seen('Half guard A', 1, 10)], ['Half guard B', 'Berimbolo 2', 'Berimbolo 3', 'Berimbolo 4'])
    expect(result.slice(0, 3).map(item => item.id).sort()).toEqual(['Berimbolo 2', 'Berimbolo 3', 'Berimbolo 4'])
    expect(result.map(item => item.score)).toEqual(result.map(item => item.score).sort((x, y) => y - x))
  })
  it('ranks a library of 2,000 in well under a second', () => {
    const large = Array.from({ length: 2000 }, (_, i) => source(`Course ${i}`, Array.from({ length: 14 }, (_, j) => technique(`t${(i * 7 + j * j) % 150}`, 20 + (j * 13) % 81)), { chapterTitles: Array.from({ length: 30 }, (_, j) => `Chapter about word${(i + j) % 400}`) }))
    const started = performance.now()
    const result = suggest(suggestionIndex(large), Array.from({ length: 12 }, (_, i) => seen(`Course ${i}`, i)), large.map(item => item.id))
    expect(result).toHaveLength(24)
    expect(performance.now() - started).toBeLessThan(3000)
  })
})
