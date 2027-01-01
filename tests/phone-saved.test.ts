import { describe, expect, it } from 'vitest'
import { computerName, DEMO_LIBRARY, libraryName, libraryOf, NOTHING_SAVED, readSaved, withLibrary, withoutLibraries, type Saved } from '../phone/src/saved'

const KEY = 'k'.repeat(43)
const room = (letter: string) => letter.repeat(32)
const result = (letter: string, more = {}) => ({ room: room(letter), device: `device-${letter}-0000000000`, key: KEY, hostName: `Computer ${letter}`, ...more })
const own = (letter: string, byAccount = false) => libraryOf('https://phone.example', result(letter), 'mac', byAccount)
const friend = (letter: string, owner = 'jonas', more = {}) => libraryOf('https://phone.example', result(letter, { guest: true, owner, library: room(letter.toUpperCase()), ...more }), 'windows')

describe('what the phone has saved', () => {
  it('comes back as it was', () => {
    const saved: Saved = { account: { session: 's', email: 'ana@example.com', handle: 'ana' }, libraries: [own('a', true), friend('b')], current: friend('b').id }
    expect(readSaved(JSON.stringify(saved), false)).toEqual(saved)
  })

  it('takes over the one computer an app from before accounts was paired with', () => {
    const { pairing } = own('a')
    const saved = readSaved(JSON.stringify(pairing), false, JSON.stringify({ name: 'Home computer', platform: 'mac' }))
    expect(saved).toEqual({ account: null, current: room('a'), libraries: [{ ...own('a'), computer: 'Home computer' }] })
    expect(readSaved(JSON.stringify(pairing), false, 'not json').libraries[0]).toMatchObject({ pairing, computer: null, platform: null })
  })

  it('takes over the sample library, only in an app that has one', () => {
    expect(readSaved('"demo"', true)).toEqual({ account: null, libraries: [DEMO_LIBRARY], current: 'demo' })
    expect(readSaved('"demo"', false)).toEqual(NOTHING_SAVED)
    expect(readSaved(JSON.stringify({ account: null, libraries: [DEMO_LIBRARY], current: 'demo' }), false)).toEqual(NOTHING_SAVED)
  })

  it('is nothing when it can’t be read', () => {
    for (const text of [null, '', '{', '7', '[]', '{"libraries":{}}', '{"libraries":[null,{"kind":"own"}],"account":{"session":""}}', JSON.stringify({ libraries: [{ ...friend('b'), id: 'b' }] })]) expect(readSaved(text, true), String(text)).toEqual(NOTHING_SAVED)
  })

  it('opens another library when the open one can’t be read', () => {
    expect(readSaved(JSON.stringify({ account: null, libraries: [own('a')], current: 'gone' }), false).current).toBe(room('a'))
  })
})

describe('the list of libraries', () => {
  const saved: Saved = { account: null, libraries: [own('a', true), friend('b')], current: room('a') }

  it('puts the person’s own first', () => {
    expect(withLibrary(saved, own('c')).libraries.map(library => library.computer)).toEqual(['Computer a', 'Computer c', 'Computer b'])
  })

  it('has one library for a computer, and another for an invite to the same', () => {
    expect(withLibrary(saved, { ...own('a'), computer: 'New name' }).libraries.map(library => library.computer)).toEqual(['New name', 'Computer b'])
    expect(withLibrary(saved, friend('a')).libraries).toHaveLength(3)
  })

  it('has one library for two invites to the same computer, each with a room of its own', () => {
    const again = friend('d', 'jonas', { library: room('B') })
    const { libraries } = withLibrary(saved, again)
    expect(libraries).toHaveLength(2)
    expect(libraries[1].pairing?.room).toBe(room('d'))
  })

  it('opens the first one left when the open one goes', () => {
    expect(withoutLibraries(saved, library => library.byAccount)).toMatchObject({ libraries: [{ kind: 'friend' }], current: friend('b').id })
    expect(withoutLibraries(saved, library => library.kind === 'friend').current).toBe(room('a'))
    expect(withoutLibraries(saved, () => true).current).toBeNull()
  })
})

describe('what a library is called', () => {
  it('is the person’s own, until there are several', () => {
    expect(libraryName(own('a'), [own('a'), friend('b')])).toBe('Your library')
    expect(libraryName(own('a'), [own('a'), own('c')])).toBe('Computer a')
  })

  it('is a friend’s by their handle, or by their computer without one', () => {
    expect(libraryName(friend('b'), [])).toBe('Jonas’s library')
    expect(computerName(friend('b'))).toBe('Jonas’s computer')
    expect(libraryName(friend('b', ''), [])).toBe('Computer b’s library')
  })
})
