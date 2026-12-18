import { describe, expect, it } from 'vitest'
import { arrange, EMPTY_RAIL_ORDER, isCustomRailOrder, parseRailOrder, RAIL_SECTIONS, reorder } from '../src/shared/rail-order'

// The automatic order: most instructionals first.
const ids = ['mikey', 'adam', 'nicholas', 'tainan', 'roger', 'isaac']

describe('arranging the rail', () => {
  it('is the automatic order until something is pinned', () => {
    expect(arrange(ids, [])).toEqual(ids)
  })
  it('puts the pinned entries on top in their order, then the rest as they came', () => {
    expect(arrange(ids, ['roger', 'adam'])).toEqual(['roger', 'adam', 'mikey', 'nicholas', 'tainan', 'isaac'])
  })
  it('leaves out pinned entries that are not listed, and repeats none', () => {
    expect(arrange(ids, ['gone', 'roger', 'roger'])).toEqual(['roger', 'mikey', 'adam', 'nicholas', 'tainan', 'isaac'])
  })
})

describe('dragging an entry', () => {
  it('pins only the entry dragged to the top', () => {
    expect(reorder(ids, [], 'roger', 'mikey', 'before')).toEqual(['roger'])
  })
  it('pins everything down to where the entry lands', () => {
    expect(reorder(ids, [], 'mikey', 'nicholas', 'after')).toEqual(['adam', 'nicholas', 'mikey'])
    expect(reorder(ids, ['roger'], 'tainan', 'mikey', 'after')).toEqual(['roger', 'mikey', 'tainan'])
  })
  it('reorders within what is pinned without pinning more', () => {
    expect(reorder(ids, ['roger', 'isaac', 'adam'], 'adam', 'roger', 'before')).toEqual(['adam', 'roger', 'isaac'])
  })
  it('adds an entry dropped among the pinned ones', () => {
    expect(reorder(ids, ['roger', 'isaac'], 'tainan', 'isaac', 'before')).toEqual(['roger', 'tainan', 'isaac'])
  })
  it('pins down to an entry dragged out of the pinned ones', () => {
    expect(reorder(ids, ['roger', 'isaac'], 'roger', 'adam', 'after')).toEqual(['isaac', 'mikey', 'adam', 'roger'])
  })
  it('gives the order the list then shows', () => {
    const pinned = reorder(ids, ['roger'], 'isaac', 'adam', 'before')
    expect(arrange(ids, pinned)).toEqual(['roger', 'mikey', 'isaac', 'adam', 'nicholas', 'tainan'])
  })
  it('changes nothing when dropped where it was, on itself, or on something not listed', () => {
    expect(reorder(ids, ['roger'], 'adam', 'mikey', 'after')).toEqual(['roger'])
    expect(reorder(ids, ['roger'], 'adam', 'nicholas', 'before')).toEqual(['roger'])
    expect(reorder(ids, ['roger'], 'adam', 'adam', 'before')).toEqual(['roger'])
    expect(reorder(ids, ['roger'], 'adam', 'gone', 'before')).toEqual(['roger'])
    expect(reorder(ids, ['roger'], 'gone', 'adam', 'before')).toEqual(['roger'])
  })
  it('keeps pinned entries a search has hidden, after the entry they followed', () => {
    const searched = ['mikey', 'tainan', 'isaac']
    expect(reorder(searched, ['hidden', 'tainan', 'roger', 'isaac'], 'mikey', 'tainan', 'before')).toEqual(['hidden', 'mikey', 'tainan', 'roger', 'isaac'])
    expect(reorder(searched, ['tainan', 'roger', 'adam'], 'isaac', 'tainan', 'before')).toEqual(['isaac', 'tainan', 'roger', 'adam'])
  })
  it('orders the sections, which are all pinned once one is dragged', () => {
    const sections = [...RAIL_SECTIONS]
    const dragged = reorder(sections, arrange(sections, []), 'area', 'instructor', 'before')
    expect(dragged).toEqual(['area', 'instructor', 'academy', 'own'])
    expect(reorder(sections, arrange(sections, dragged), 'own', 'area', 'after')).toEqual(['area', 'own', 'instructor', 'academy'])
  })
})

describe('a saved order', () => {
  it('reads back what was saved', () => {
    const order = { sections: ['area', 'instructor', 'academy', 'own'], pinned: { instructor: ['roger'], 'area:guard': ['x-guard'] } }
    expect(parseRailOrder(JSON.stringify(order))).toEqual(order)
    expect(isCustomRailOrder(order)).toBe(true)
  })
  it('is no order when nothing or nonsense was saved', () => {
    for (const raw of [null, '', 'not json', '3', '[]', '{"sections":5,"pinned":"x"}']) expect(parseRailOrder(raw)).toEqual(EMPTY_RAIL_ORDER)
    expect(isCustomRailOrder(EMPTY_RAIL_ORDER)).toBe(false)
  })
  it('drops sections it does not know, values that are not ids, and empty lists', () => {
    expect(parseRailOrder('{"sections":["area","bogus",7],"pinned":{"instructor":["roger",3],"academy":[],"own":"x"}}')).toEqual({ sections: ['area'], pinned: { instructor: ['roger'] } })
  })
})
