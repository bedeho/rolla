// Which library opens as the phone signs in, meets its computers, uses a code and is turned away
// (phone/src/libraries.ts), and how it asks the account's computers to let it in (phone/src/account-room.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Platform } from '../phone/src/platform'
import { libraryOf, NOTHING_SAVED, type Saved, type SavedLibrary } from '../phone/src/saved'

interface Introduction { room: string; known: unknown; stopped: boolean; done(library: SavedLibrary): void; fail(error: Error): void }
const world = vi.hoisted(() => ({
  introductions: [] as Introduction[], sockets: [] as Array<{ onmessage(event: { data: string }): void; onclose(event: { code: number }): void }>,
  stage: { stage: 'connected', away: null }, toasts: [] as string[], signedOut: false, cleared: [] as string[],
}))
vi.mock('../phone/src/pair-link', () => ({
  introduceTo: (_platform: unknown, _server: string, known: unknown, send: (offer: object) => void) => {
    const entry = { known, stopped: false } as Introduction
    const library = new Promise<SavedLibrary>((resolve, reject) => { entry.done = resolve; entry.fail = reject })
    world.introductions.push(entry)
    send({})
    return { library, heard: () => undefined, stop: () => { entry.stopped = true } }
  },
}))
vi.mock('../phone/src/connection', () => ({ connectionState: () => world.stage, rpc: async () => undefined }))
vi.mock('../phone/src/dom', () => ({ toast: (text: string) => world.toasts.push(text) }))
vi.mock('../phone/src/demo', () => ({ forgetDemo: () => undefined }))
vi.mock('../phone/src/own-progress', () => ({ forgetProgress: () => undefined }))
// As far as this goes: another name for the same computer, known only after a moment.
vi.mock('../src/shared/phone-pairing', async original => ({ ...await original<object>(), libraryId: async (room: string) => room.toUpperCase() }))
vi.mock('../phone/src/account', () => {
  class SignedOut extends Error {}
  return { SignedOut, accountServer: () => ({ read: async (session: string) => { if (world.signedOut) throw new SignedOut(); return { session, email: 'ana@example.com', handle: 'ana' } }, signOut: async () => undefined, remove: async () => undefined }) }
})

const ROOM = 'r'.repeat(32), LIBRARY = ROOM.toUpperCase(), SERVER = 'https://phone.example'
const account = { session: 'rolla_s', email: 'ana@example.com', handle: 'ana' }
const way = (key: string, more = {}) => ({ room: ROOM, device: `device-${key.repeat(10)}`, key: key.repeat(43), hostName: 'Studio', library: LIBRARY, ...more })
const own = (key = 'k', byAccount = true) => libraryOf(SERVER, way(key), 'mac', byAccount)
/** On another computer, with which this phone doesn't share progress. */
const apart = libraryOf(SERVER, way('f', { room: 'g'.repeat(32), shares: false, library: 'O'.repeat(32) }), 'mac')
const settle = async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve() }

async function start(before: Partial<Saved> = {}) {
  vi.resetModules()
  const libraries = await import('../phone/src/libraries')
  let saved: Saved = NOTHING_SAVED
  const events = { opened: vi.fn(), changed: vi.fn() }
  const platform = { server: SERVER, credits: 'https://credits.example', onReturn: () => undefined, save: async (value: Saved) => { saved = value }, cacheOf: (id: string) => ({ clear: async () => { world.cleared.push(id) } }) }
  libraries.startLibraries(platform as unknown as Platform, { ...NOTHING_SAVED, ...before }, events)
  await settle()
  const online = async () => { world.sockets.at(-1)!.onmessage({ data: JSON.stringify({ notice: { type: 'computers', computers: [{ room: ROOM, online: true }] } }) }); await settle() }
  return { libraries, events, online, saved: () => saved }
}

beforeEach(() => {
  world.introductions.length = world.sockets.length = world.toasts.length = world.cleared.length = 0
  world.signedOut = false
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', class {
    static OPEN = 1
    static CONNECTING = 0
    readyState = 1
    onmessage = () => undefined
    onclose = () => undefined
    constructor() { world.sockets.push(this) }
    send(): void { /* the other side is played by the test */ }
    close(): void { this.readyState = 3 }
  })
  return () => { vi.useRealTimers(); vi.unstubAllGlobals() }
})

describe('the person’s own library', () => {
  it('opens by itself right after signing in, over another computer’s', async () => {
    const { libraries, online } = await start({ libraries: [apart], current: apart.id })
    libraries.signedIn(account)
    await online()
    world.introductions[0].done(own())
    await settle()
    expect(libraries.current()?.id).toBe(LIBRARY)
  })

  it('doesn’t take over from another computer’s video once that moment has passed, or another was chosen', async () => {
    for (const meanwhile of ['wait', 'choose', 'code']) {
      const { libraries, online } = await start({ libraries: [apart], current: apart.id })
      libraries.signedIn(account)
      if (meanwhile === 'wait') vi.advanceTimersByTime(60_000)
      if (meanwhile === 'choose') libraries.choose(apart.id)
      if (meanwhile === 'code') libraries.added(apart)
      await online()
      world.introductions.at(-1)!.done(own())
      await settle()
      expect(libraries.current()?.id, meanwhile).toBe(apart.id)
      expect(libraries.libraries(), meanwhile).toHaveLength(2)
      expect(world.toasts.at(-1)).toContain('added')
    }
  })

  it('that came with a code tells its computer that the phone is signed in, and stays as it is', async () => {
    const before = own('k', false)
    const { libraries, events, online } = await start({ libraries: [before], current: before.id })
    libraries.signedIn(account)
    events.opened.mockClear()
    await online()
    expect(world.introductions).toMatchObject([{ known: before.pairing }])
    world.introductions[0].done(own('k'))
    await settle()
    expect(libraries.current()).toMatchObject({ byAccount: true, pairing: before.pairing })
    expect(events.opened).not.toHaveBeenCalled()
    expect(world.toasts).toEqual([])
    // Known as signed in, it isn't asked again.
    await online()
    expect(world.introductions).toHaveLength(1)
  })

  it('tells it again after another code', async () => {
    const { libraries, online } = await start({ account, libraries: [own()], current: LIBRARY })
    await online()
    expect(world.introductions).toEqual([])
    libraries.added(own('n', false))
    expect(world.introductions).toMatchObject([{ known: { key: 'n'.repeat(43) } }])
  })
})

describe('a computer that a code connected the phone to, in a room of its own', () => {
  const gym = libraryOf(SERVER, way('k', { room: 'd'.repeat(32), shares: false }), 'mac')

  it('is the same library once the phone signs in to its account', async () => {
    const { libraries, online } = await start({ libraries: [gym], current: gym.id })
    libraries.signedIn(account)
    await online()
    expect(world.introductions).toMatchObject([{ known: gym.pairing }])
    world.introductions[0].done(libraryOf(SERVER, way('k', { room: 'd'.repeat(32), shares: false }), 'mac', true))
    await settle()
    expect(libraries.libraries()).toMatchObject([{ id: LIBRARY, byAccount: true, shares: false }])
    expect(world.toasts).toEqual([])
    await online()
    expect(world.introductions).toHaveLength(1)
  })

  it('may have progress shared later, or no longer: only the copy of its library goes', async () => {
    const { libraries, events, saved } = await start({ libraries: [gym], current: gym.id })
    events.opened.mockClear()
    expect(libraries.heard({ name: 'Studio', kind: 'mac', shares: null })).toBe(false)
    expect(libraries.heard({ name: 'Studio', kind: 'mac', shares: false })).toBe(false)
    expect(world.cleared).toEqual([])
    expect(libraries.heard({ name: 'Studio', kind: 'mac', shares: true })).toBe(true)
    expect(saved().libraries).toMatchObject([{ id: LIBRARY, shares: true }])
    expect(libraries.heard({ name: 'Studio', kind: 'mac', shares: true })).toBe(false)
    expect(world.cleared).toEqual([LIBRARY])
    // Whoever is watching isn't interrupted.
    expect(events.opened).not.toHaveBeenCalled()
    // Connected again with a code that says otherwise.
    libraries.added(gym)
    expect(libraries.current()).toMatchObject({ shares: false })
    expect(world.cleared).toEqual([LIBRARY, LIBRARY])
  })
})

describe('a phone that its computer no longer knows', () => {
  it('signs out when its sign-in ended with that', async () => {
    const { libraries } = await start({ account, libraries: [own(), apart], current: LIBRARY })
    world.signedOut = true
    await libraries.wasRefused()
    expect(libraries.account()).toBeNull()
    expect(libraries.libraries().map(library => library.id)).toEqual([apart.id])
  })

  it('doesn’t keep the library when its sign-in turns out to have ended only later', async () => {
    const { libraries, online, saved } = await start({ account, libraries: [own(), apart], current: LIBRARY })
    await online()
    // The computer turned it away before it could tell the accounts server.
    await libraries.wasRefused()
    expect(libraries.libraries()).toHaveLength(2)
    world.sockets.at(-1)!.onmessage({ data: JSON.stringify({ notice: { type: 'signed-out' } }) })
    expect(libraries.account()).toBeNull()
    expect(saved().libraries.map(library => library.id)).toEqual([apart.id])
  })

  it('asks to be let in again while it is still signed in', async () => {
    const { libraries, events, online } = await start({ account, libraries: [own()], current: LIBRARY })
    await online()
    await libraries.wasRefused()
    expect(world.introductions).toHaveLength(1)
    events.opened.mockClear()
    world.introductions[0].done(own('n'))
    await settle()
    expect(libraries.current()).toMatchObject({ byAccount: true, pairing: { key: 'n'.repeat(43) } })
    expect(events.opened).toHaveBeenCalledOnce()
  })
})

describe('asking a computer to let the phone in', () => {
  it('goes by the last try alone', async () => {
    const { libraries, online } = await start({ account })
    await online()
    const [first] = world.introductions
    first.fail(new Error('Too slow.'))
    await settle()
    expect(libraries.accountComputers().problem).toBe('Too slow.')
    vi.advanceTimersByTime(14_000)
    libraries.askAccountAgain()
    expect(world.introductions).toHaveLength(2)
    // The first try's wait ends while the second is under way.
    vi.advanceTimersByTime(5000)
    await settle()
    expect(world.introductions).toHaveLength(2)
    world.introductions[1].done(own('n'))
    await settle()
    expect(libraries.current()).toMatchObject({ pairing: { key: 'n'.repeat(43) } })
  })

  it('is tried again by itself after a while', async () => {
    const { online } = await start({ account })
    await online()
    world.introductions[0].fail(new Error('Too slow.'))
    await settle()
    vi.advanceTimersByTime(15_000)
    expect(world.introductions).toHaveLength(2)
  })
})
