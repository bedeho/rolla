import { describe, expect, it } from 'vitest'
import { closeTab, cycleTab, keepTabs, openTab } from '../src/shared/watch-tabs'

describe('opening tabs', () => {
  it('adds a new tab at the end and brings it to the front', () => {
    expect(openTab({ tabs: ['a'], active: 'a' }, 'b')).toEqual({ tabs: ['a', 'b'], active: 'b' })
  })
  it('switches to a tab that is already open instead of adding it again', () => {
    expect(openTab({ tabs: ['a', 'b'], active: 'b' }, 'a')).toEqual({ tabs: ['a', 'b'], active: 'a' })
  })
})

describe('closing tabs', () => {
  it('moves to the right-hand neighbour of the tab in front', () => {
    expect(closeTab({ tabs: ['a', 'b', 'c'], active: 'b' }, 'b')).toEqual({ tabs: ['a', 'c'], active: 'c' })
  })
  it('moves left when the last tab closes', () => {
    expect(closeTab({ tabs: ['a', 'b'], active: 'b' }, 'b')).toEqual({ tabs: ['a'], active: 'a' })
  })
  it('leaves nothing in front once every tab is closed', () => {
    expect(closeTab({ tabs: ['a'], active: 'a' }, 'a')).toEqual({ tabs: [], active: null })
  })
  it('keeps the front tab when a background tab closes', () => {
    expect(closeTab({ tabs: ['a', 'b', 'c'], active: 'a' }, 'c')).toEqual({ tabs: ['a', 'b'], active: 'a' })
  })
  it('keeps the rest of the app in front when it was', () => {
    expect(closeTab({ tabs: ['a', 'b'], active: null }, 'a')).toEqual({ tabs: ['b'], active: null })
  })
  it('ignores a tab that is not open', () => {
    const state = { tabs: ['a'], active: 'a' }
    expect(closeTab(state, 'z')).toBe(state)
  })
})

describe('dropping tabs whose instructional is gone', () => {
  it('closes them and keeps the same object when nothing changed', () => {
    const state = { tabs: ['a', 'b', 'c'], active: 'b' }
    expect(keepTabs(state, (id) => id !== 'b')).toEqual({ tabs: ['a', 'c'], active: 'c' })
    expect(keepTabs(state, () => true)).toBe(state)
  })
})

describe('cycling through tabs', () => {
  const state = { tabs: ['a', 'b', 'c'], active: 'c' }
  it('wraps around at both ends', () => {
    expect(cycleTab(state, 1)).toBe('a')
    expect(cycleTab({ ...state, active: 'a' }, -1)).toBe('c')
  })
  it('starts from the first or last tab when none is in front', () => {
    expect(cycleTab({ ...state, active: null }, 1)).toBe('a')
    expect(cycleTab({ ...state, active: null }, -1)).toBe('c')
    expect(cycleTab({ tabs: [], active: null }, 1)).toBeNull()
  })
})
