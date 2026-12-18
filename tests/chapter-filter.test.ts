import { describe, expect, it } from 'vitest'
import { filterTerms, highlightParts, matchesTerms } from '../src/shared/chapter-filter'

describe('filter terms', () => {
  it('splits the query into folded words, once each', () => {
    expect(filterTerms('  Berimbolo  DLR berimbolo ')).toEqual(['berimbolo', 'dlr'])
    expect(filterTerms('   ')).toEqual([])
  })
})

describe('matching', () => {
  it('needs every word, in any order, ignoring case and accents', () => {
    const terms = filterTerms('mount bolo')
    expect(matchesTerms(terms, 'Full Guard Berimbolo To The Mount')).toBe(true)
    expect(matchesTerms(terms, 'Stomp Berimbolo')).toBe(false)
    expect(matchesTerms(filterTerms('de la riva'), 'Using De La Riva Double Guard')).toBe(true)
    expect(matchesTerms(filterTerms('jose'), 'José Aldo')).toBe(true)
  })

  it('can find the words across several texts, like a chapter and its volume', () => {
    expect(matchesTerms(filterTerms('volume 2 crab'), 'Crab Ride Back Take', 'Volume 2')).toBe(true)
    expect(matchesTerms(filterTerms('volume 3 crab'), 'Crab Ride Back Take', 'Volume 2')).toBe(false)
  })
})

describe('highlighting', () => {
  it('marks each matching stretch', () => {
    expect(highlightParts('Stomp Berimbolo', filterTerms('bolo stomp'))).toEqual([
      { text: 'Stomp', match: true },
      { text: ' Berim', match: false },
      { text: 'bolo', match: true },
    ])
  })

  it('keeps accented letters in place', () => {
    expect(highlightParts('José Aldo', filterTerms('jose'))).toEqual([
      { text: 'José', match: true },
      { text: ' Aldo', match: false },
    ])
  })

  it('leaves the text whole with no terms', () => {
    expect(highlightParts('Intro', [])).toEqual([{ text: 'Intro', match: false }])
  })
})
