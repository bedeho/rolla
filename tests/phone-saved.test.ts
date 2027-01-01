import { describe, expect, it } from 'vitest'
import { libraryId } from '../src/shared/phone-pairing'
import { computerName, DEMO_LIBRARY, libraryName, libraryOf, NOTHING_SAVED, readSaved, withLibrary, withoutLibraries, type Saved } from '../phone/src/saved'

const KEY = 'k'.repeat(43)
const room = (letter: string) => letter.repeat(32)
const result = (letter: string, more = {}) => ({ room: room(letter), device: `device-${letter}-0000000000`, key: KEY, hostName: `Computer ${letter}`, library: room(letter.toUpperCase()), ...more })
const own = (letter: string, byAccount = false) => libraryOf('https://phone.example', result(letter), 'mac', byAccount)
/** On a computer with which this phone doesn't share progress. */
const apart = (letter: string, more = {}) => libraryOf('https://phone.example', result(letter, { shares: false, ...more }), 'windows')

describe('what the phone has saved', () => {
  it('comes back as it was', async () => {
    const saved: Saved = { account: { session: 's', email: 'ana@example.com', handle: 'ana' }, libraries: [own('a', true), apart('b')], current: apart('b').id }
    expect(await readSaved(JSON.stringify(saved), false)).toEqual(saved)
  })

  it('takes over the one computer an app from before accounts was paired with', async () => {
    const { pairing } = own('a')
    // That app knew one room, which the library is known by from now on, also to the account's computers.
    const id = await libraryId(room('a'))
    const saved = await readSaved(JSON.stringify(pairing), false, JSON.stringify({ name: 'Home computer', platform: 'mac' }))
    expect(saved).toEqual({ account: null, current: id, libraries: [{ ...own('a'), id, computer: 'Home computer' }] })
    expect((await readSaved(JSON.stringify(pairing), false, 'not json')).libraries[0]).toMatchObject({ pairing, computer: null, platform: null })
  })

  it('takes over the sample library, only in an app that has one', async () => {
    expect(await readSaved('"demo"', true)).toEqual({ account: null, libraries: [DEMO_LIBRARY], current: 'demo' })
    expect(await readSaved('"demo"', false)).toEqual(NOTHING_SAVED)
    expect(await readSaved(JSON.stringify({ account: null, libraries: [DEMO_LIBRARY], current: 'demo' }), false)).toEqual(NOTHING_SAVED)
  })

  it('is nothing when it can’t be read', async () => {
    for (const text of [null, '', '{', '7', '[]', '{"libraries":{}}', '{"libraries":[null,{"kind":"computer"}],"account":{"session":""}}', JSON.stringify({ libraries: [{ ...apart('b'), id: 'b' }] })]) expect(await readSaved(text, true), String(text)).toEqual(NOTHING_SAVED)
  })

  it('opens another library when the open one can’t be read', async () => {
    expect((await readSaved(JSON.stringify({ account: null, libraries: [own('a')], current: 'gone' }), false)).current).toBe(own('a').id)
  })
})

describe('the list of libraries', () => {
  const saved: Saved = { account: null, libraries: [own('a', true), apart('b')], current: own('a').id }

  it('puts the person’s own first', () => {
    expect(withLibrary(saved, own('c')).libraries.map(library => library.computer)).toEqual(['Computer a', 'Computer c', 'Computer b'])
  })

  it('has one library for a computer, whichever way the phone came to it', () => {
    expect(withLibrary(saved, { ...own('a'), computer: 'New name' }).libraries.map(library => library.computer)).toEqual(['New name', 'Computer b'])
    // Another code gives it another room.
    const { libraries } = withLibrary(saved, apart('d', { library: room('B') }))
    expect(libraries).toHaveLength(2)
    expect(libraries[1].pairing?.room).toBe(room('d'))
    expect(withLibrary(saved, apart('d', { library: room('A') })).libraries).toHaveLength(2)
  })

  it('opens the first one left when the open one goes', () => {
    expect(withoutLibraries(saved, library => library.byAccount)).toMatchObject({ libraries: [{ shares: false }], current: apart('b').id })
    expect(withoutLibraries(saved, library => !library.shares).current).toBe(own('a').id)
    expect(withoutLibraries(saved, () => true).current).toBeNull()
  })
})

describe('what a library is called', () => {
  it('is the person’s own, until there are several', () => {
    expect(libraryName(own('a'), [own('a'), apart('b')])).toBe('Your library')
    expect(libraryName(own('a'), [own('a'), own('c')])).toBe('Computer a')
  })

  it('is the computer’s name where progress isn’t shared, unless the phone is signed in to the same account', () => {
    expect(libraryName(apart('b'), [])).toBe('Computer b')
    expect(computerName(apart('b'))).toBe('Computer b')
    expect(libraryName({ ...apart('b'), byAccount: true }, [])).toBe('Your library')
    expect(libraryName({ ...apart('b'), computer: null }, [])).toBe('Another computer')
  })
})
