import { describe, expect, it } from 'vitest'
import { areaRelevance, buildShelves, labelGroups, runtimeLabel, sortEntries, type LibraryEntry } from '../src/shared/library-view'

const instructor = (name: string) => ({ id: `instructor:${name.toLowerCase()}`, kind: 'instructor' as const, name, category: null, score: 100 })
const academy = (name: string) => ({ id: `academy:${name.toLowerCase()}`, kind: 'academy' as const, name, category: null, score: 100 })
const technique = (name: string, category: string | null, score = 100) => ({ id: `technique:${name.toLowerCase()}`, kind: 'technique' as const, name, category, score })
const entry = (id: string, title: string, labels: LibraryEntry['labels'], extra: Partial<LibraryEntry> = {}): LibraryEntry =>
  ({ id, title, createdAt: '2026-01-01T00:00:00.000Z', runtimeMs: 0, labels, ...extra })
const categories = [{ id: 'guard', name: 'Guards' }, { id: 'passing', name: 'Guard passing' }]

describe('sorting the library', () => {
  const entries = [
    entry('a', 'Part 10', [], { createdAt: '2026-03-01T00:00:00.000Z', runtimeMs: 60_000 }),
    entry('b', 'part 2', [], { createdAt: '2026-05-01T00:00:00.000Z', runtimeMs: 180_000 }),
    entry('c', 'Armbar', [], { createdAt: '2026-04-01T00:00:00.000Z', runtimeMs: 180_000 }),
  ]
  it('orders titles without regard to case, and numbers by value', () => {
    expect(sortEntries(entries, 'title').map(item => item.id)).toEqual(['c', 'b', 'a'])
  })
  it('puts the newest first', () => {
    expect(sortEntries(entries, 'recent').map(item => item.id)).toEqual(['b', 'c', 'a'])
  })
  it('puts the longest first, and equal runtimes by title', () => {
    expect(sortEntries(entries, 'runtime').map(item => item.id)).toEqual(['c', 'b', 'a'])
  })
  it('orders by title when asked for relevance, which only a technique area has', () => {
    expect(sortEntries(entries, 'relevance').map(item => item.id)).toEqual(['c', 'b', 'a'])
  })
  it('leaves the list it was given alone', () => {
    sortEntries(entries, 'title')
    expect(entries.map(item => item.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('shelves', () => {
  const entries = [
    entry('1', 'Berimbolo', [instructor('Mikey'), technique('Berimbolo', 'guard')]),
    entry('2', 'Collar sleeve', [instructor('Mikey'), technique('Collar sleeve', 'guard'), technique('Knee cut', 'passing')]),
    entry('3', 'Butterfly', [instructor('Adam'), academy('Atos')]),
    entry('4', 'Lapel passing', [instructor('Nick'), instructor('Mikey'), academy('Atos')]),
    entry('5', 'Unknown tape', []),
  ]
  it('gives an instructor with several instructionals a shelf, and gathers the rest last', () => {
    expect(buildShelves(entries, 'instructor', categories)).toEqual([
      { id: 'instructor:mikey', name: 'Mikey', items: ['1', '2', '4'] },
      { id: 'other', name: 'Other instructors', items: ['3', '5'] },
    ])
  })
  it('orders shelves by size, then by name', () => {
    const more = [...entries, entry('6', 'Sweeps', [instructor('Adam')]), entry('7', 'Zeta', [instructor('Zed')]), entry('8', 'Eta', [instructor('Zed')])]
    expect(buildShelves(more, 'instructor', categories).map(shelf => shelf.name)).toEqual(['Mikey', 'Adam', 'Zed', 'Other instructors'])
  })
  it('groups by academy', () => {
    expect(buildShelves(entries, 'academy', categories)).toEqual([
      { id: 'academy:atos', name: 'Atos', items: ['3', '4'] },
      { id: 'other', name: 'Everything else', items: ['1', '2', '5'] },
    ])
  })
  it('puts an instructional on the shelf of each technique area it covers, once, in the order of the areas', () => {
    expect(buildShelves(entries, 'area', [...categories].reverse())).toEqual([
      { id: 'passing', name: 'Guard passing', items: ['2'] },
      { id: 'guard', name: 'Guards', items: ['1', '2'] },
      { id: 'other', name: 'Everything else', items: ['3', '4', '5'] },
    ])
  })
  it('is one shelf when no instructor has enough instructionals', () => {
    expect(buildShelves(entries.slice(2), 'instructor', categories)).toEqual([{ id: 'other', name: 'All instructionals', items: ['3', '4', '5'] }])
  })
  it('makes no shelves without grouping or without entries', () => {
    expect(buildShelves(entries, 'none', categories)).toEqual([])
    expect(buildShelves([], 'instructor', categories)).toEqual([])
  })
})

describe('technique area shelves by relevance', () => {
  // In title order, as the page hands them over.
  const entries = [
    entry('survey', 'A survey of everything', [technique('Closed guard', 'guard', 45), technique('Knee cut', 'passing', 45), technique('Armbar', 'lock', 45)]),
    entry('broad', 'Broad guard course', [technique('Closed guard', 'guard'), technique('Knee cut', 'passing', 60), technique('Armbar', 'lock', 60)]),
    entry('focused', 'Closed guard only', [technique('Closed guard', 'guard'), technique('Knee cut', 'passing', 25)]),
    entry('passing', 'Passing only', [technique('Knee cut', 'passing'), technique('Closed guard', 'guard', 25)]),
    entry('twin', 'Zed closed guard', [technique('Closed guard', 'guard'), technique('Knee cut', 'passing', 25)]),
  ]
  const areas = [...categories, { id: 'lock', name: 'Arm & shoulder locks' }]
  it('opens each shelf with what is most about the area, not with the same titles', () => {
    const shelves = buildShelves(entries, 'area', areas, true)
    expect(shelves.map(shelf => [shelf.name, shelf.items])).toEqual([
      ['Guards', ['focused', 'twin', 'broad', 'survey', 'passing']],
      ['Guard passing', ['passing', 'broad', 'survey', 'focused', 'twin']],
      ['Arm & shoulder locks', ['broad', 'survey']],
    ])
  })
  it('keeps the order it was given without relevance, and for other groupings', () => {
    expect(buildShelves(entries, 'area', areas)[0].items).toEqual(['survey', 'broad', 'focused', 'passing', 'twin'])
    const taught = entries.map(item => ({ ...item, labels: [...item.labels, instructor('Mikey')] }))
    expect(buildShelves(taught, 'instructor', areas, true)[0].items).toEqual(['survey', 'broad', 'focused', 'passing', 'twin'])
  })
  it('scores an area by its strongest label, then its share of the technique evidence', () => {
    expect(areaRelevance(entries[1], 'guard')).toEqual([100, 100 / 220])
    expect(areaRelevance(entries[1], 'lock')).toEqual([60, 60 / 220])
    expect(areaRelevance(entries[3], 'lock')).toEqual([0, 0])
  })
  it('counts a label added by hand as a title, and ignores labels that are not techniques', () => {
    const byHand = entry('x', 'By hand', [technique('Closed guard', 'guard', 1000), technique('Knee cut', 'passing', 100), instructor('Mikey'), technique('Own', null, 100)])
    expect(areaRelevance(byHand, 'guard')).toEqual([100, 0.5])
  })
})

describe('runtime', () => {
  it('reads as hours and minutes', () => {
    expect(runtimeLabel(45 * 60_000)).toBe('45m')
    expect(runtimeLabel(125 * 60_000)).toBe('2h 05m')
    expect(runtimeLabel(0)).toBe('0m')
  })
})

describe('label groups', () => {
  const own = (name: string) => ({ id: `custom:${name}`, kind: 'other' as const, name, category: null, score: 1000 })
  const entries = [
    entry('1', 'A', [instructor('Mikey'), technique('Knee cut', 'passing')]),
    entry('2', 'B', [instructor('Mikey'), instructor('Adam'), own('Competition')]),
    entry('3', 'C', [technique('My move', null)]),
  ]
  it('lists every instructor, the most used first, even with one instructional', () => {
    expect(labelGroups(entries, 'instructor').map(group => [group.name, group.items])).toEqual([['Mikey', ['1', '2']], ['Adam', ['2']]])
  })
  it('counts people’s own labels and techniques outside every area as theirs', () => {
    expect(labelGroups(entries, 'own').map(group => group.name)).toEqual(['Competition', 'My move'])
  })
})
