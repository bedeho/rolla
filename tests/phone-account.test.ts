// When the computer's side of phone viewing is in touch with the phone server, as someone signs up and
// out. Electron's window is a stand-in: whether there is one is what counts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneViewer, type PhoneViewerOptions } from '../src/main/phone-viewer'
import type { PhoneAccount } from '../src/main/rolla-credit'
import type { PhoneHostConfig } from '../src/shared/types'

const electron = vi.hoisted(() => ({ windows: [] as Array<{ webContents: object; gone: boolean; sent: Array<[string, unknown]> }>, handlers: new Map<string, (event: object, ...args: unknown[]) => unknown>(), awake: false }))
vi.mock('electron', () => ({
  BrowserWindow: class {
    gone = false
    webContents = { on: () => undefined, send: (channel: string, value: unknown) => { this.sent.push([channel, value]) }, isDestroyed: () => this.gone }
    sent: Array<[string, unknown]> = []
    constructor() { electron.windows.push(this) }
    on(): void { /* nothing here closes it but destroy() */ }
    isDestroyed(): boolean { return this.gone }
    destroy(): void { this.gone = true }
    async loadFile(): Promise<void> { /* no page */ }
  },
  ipcMain: { handle: (channel: string, handler: (event: object, ...args: unknown[]) => unknown) => { electron.handlers.set(channel, handler) } },
  powerSaveBlocker: { start: () => { electron.awake = true; return 1 }, stop: () => { electron.awake = false }, isStarted: () => electron.awake },
}))
beforeEach(() => { electron.windows.length = 0; electron.handlers.clear(); electron.awake = false })

const SECRET = 'a'.repeat(43)
const phone = { id: '90426f88-8aed-4c37-8e33-de42ff43ad62', key: 'b'.repeat(43), kind: 'ios', name: 'iPhone', pairedAt: 1, lastSeenAt: null }
const signedOut: PhoneAccount = { needed: true, session: null }
const signedIn: PhoneAccount = { needed: true, session: 'rolla_ada' }

function viewer(account: PhoneAccount, devices: object[], enabled = true, saved: object = { keepAwake: true }) {
  const world = { account, atLogin: false, renewed: 0, ended: [] as string[], offline: false }
  const onRefused = vi.fn()
  const options = {
    phoneUrl: 'https://phone.test', account: () => world.account, onRefused, endSession: async () => undefined, endedAmong: async (sessions: string[]) => { if (world.offline) throw new Error('offline'); return sessions.filter(session => world.ended.includes(session)) }, version: '1',
    atLogin: { get: () => world.atLogin, set: (on: boolean) => { world.atLogin = on }, renew: () => { world.renewed++ } },
    still: async () => new Response('picture'), file: async (path: string) => new Response(path), quiz: () => null, labels: () => null,
    db: {
      listVideosInChapterOrder: () => [{ instructionalId: 'one' }], listInstructionals: () => [{ id: 'one', coverPath: 'one.jpg' }, { id: 'empty', coverPath: 'empty.jpg' }],
    },
    readSettings: () => ({ phoneViewer: { enabled, ...saved, secret: SECRET, sharedLink: false, devices } }),
    writeSettings: () => undefined, onStatus: () => undefined, hostPage: { file: 'phone-host.html' }, preloadPath: 'preload.js',
  }
  const instance = new PhoneViewer(options as unknown as PhoneViewerOptions)
  // The newest: one that is saying goodbye is still there for a moment.
  const page = () => electron.windows.filter(window => !window.gone && !window.sent.some(([channel, reason]) => channel === 'phone-host:away' && reason !== 'asleep' && reason !== null)).at(-1) ?? null
  const ask = <T>(channel: string, ...args: unknown[]) => electron.handlers.get(channel)!({ sender: page()!.webContents }, ...args) as T
  return { instance, page, ask, onRefused, world, become: (next: PhoneAccount) => { world.account = next; instance.accountChanged() } }
}

describe('phones and the account on the computer', () => {
  it('lets phones in while someone is signed in, with their session', async () => {
    const { instance, page, ask } = viewer(signedIn, [phone])
    expect(page()).not.toBeNull()
    expect(await ask<Promise<PhoneHostConfig>>('phone-host:config')).toMatchObject({ session: 'rolla_ada' })
    expect(instance.status()).toMatchObject({ needsAccount: false, signaling: 'connecting' })
    expect(electron.awake).toBe(true)
  })

  it('waits where paired phones look for it when nobody is, so that they can say why, and keeps nothing awake for that', async () => {
    const { instance, page, ask, onRefused } = viewer(signedOut, [phone])
    expect(page()).not.toBeNull()
    expect(await ask<Promise<PhoneHostConfig>>('phone-host:config')).toMatchObject({ session: null })
    ask('phone-host:report', { signaling: 'needs-account', phones: [], error: null })
    expect(instance.status()).toMatchObject({ needsAccount: true, signaling: 'off', pending: [] })
    expect(electron.awake).toBe(false)
    // It was refused for having no session, which says nothing new about an account.
    expect(onRefused).not.toHaveBeenCalled()
    expect(() => instance.addDevice({ name: 'iPhone', shares: true })).toThrow('Turn on phone viewing')
    expect(instance.status().pending).toEqual([])
  })

  it('asks the phone server nothing while signed out with no phone paired, or with phone viewing off', () => {
    expect(viewer(signedOut, []).page()).toBeNull()
    expect(viewer(signedOut, [phone], false).page()).toBeNull()
    const { instance, page } = viewer(signedOut, [phone])
    instance.removeDevice(phone.id)
    expect(page()).toBeNull()
  })

  it('starts again with the new session as someone signs up, and ends the phones\' connections as they sign out', async () => {
    const { page, ask, become } = viewer(signedOut, [phone])
    const waiting = page()
    become(signedIn)
    expect(page()).not.toBe(waiting)
    expect(await ask<Promise<PhoneHostConfig>>('phone-host:config')).toMatchObject({ session: 'rolla_ada' })
    const watching = page()
    become(signedIn)
    expect(page()).toBe(watching)
    become(signedOut)
    expect(page()).not.toBe(watching)
    expect(await ask<Promise<PhoneHostConfig>>('phone-host:config')).toMatchObject({ session: null })
  })

  it('has the account looked up again when the phone server refuses its session', () => {
    const { ask, onRefused } = viewer(signedIn, [phone])
    const refusal = { signaling: 'needs-account', phones: [], error: null }
    ask('phone-host:report', refusal)
    ask('phone-host:report', refusal)
    expect(onRefused).toHaveBeenCalledTimes(1)
  })

  it('needs no account where there is no server to have one with', () => {
    expect(viewer({ needed: false }, []).instance.status()).toMatchObject({ needsAccount: false, signaling: 'connecting' })
  })

  it('does nothing until it knows whether someone is signed in', () => {
    const { page, become } = viewer(null, [phone])
    expect(page()).toBeNull()
    become(signedIn)
    expect(page()).not.toBeNull()
  })
})

describe('a computer that phones can always reach', () => {
  const connected = (watching: boolean) => ({ signaling: 'online', error: null, phones: [{ id: 'p1', device: phone.id, state: 'connected', route: 'direct', rttMs: 20, cause: null, watching }] })

  it('opens Rolla at login and stays awake, until that or phone viewing is turned off', () => {
    const { instance, world } = viewer(signedIn, [phone], true, { keepAwake: false, atLogin: false })
    expect(instance.status()).toMatchObject({ alwaysReachable: false, keepsAwake: false })
    expect(electron.awake).toBe(false)
    expect(instance.setAlwaysReachable(true)).toMatchObject({ alwaysReachable: true, keepsAwake: true })
    expect([world.atLogin, electron.awake]).toEqual([true, true])
    instance.setEnabled(false)
    expect([world.atLogin, electron.awake]).toEqual([false, false])
    instance.setEnabled(true)
    expect([world.atLogin, electron.awake]).toEqual([true, true])
    instance.setAlwaysReachable(false)
    expect([world.atLogin, electron.awake]).toEqual([false, false])
  })

  it('says where Rolla is now at each start, once it opens at login', () => {
    expect(viewer(signedIn, [phone], true, { keepAwake: true, atLogin: true }).world.renewed).toBe(1)
    expect(viewer(signedIn, [phone]).world.renewed).toBe(0)
  })

  it('leaves the computer\'s list of programs alone until it was asked for', () => {
    const { world, instance } = viewer(signedIn, [phone])
    world.atLogin = true
    instance.setEnabled(false)
    expect(world.atLogin).toBe(true)
  })

  it('says it is off when the person took Rolla off that list themselves', async () => {
    const { instance, world } = viewer(signedIn, [phone], true, { keepAwake: true, atLogin: true })
    world.atLogin = false
    vi.stubGlobal('fetch', async () => new Response('{}'))
    expect(await instance.refreshApps()).toMatchObject({ alwaysReachable: false })
    vi.unstubAllGlobals()
    expect(world.atLogin).toBe(false)
  })

  it('stays awake while a phone plays something in any case', () => {
    const { ask } = viewer(signedIn, [phone], true, { keepAwake: false })
    ask('phone-host:report', connected(true))
    expect(electron.awake).toBe(true)
    ask('phone-host:report', connected(false))
    expect(electron.awake).toBe(false)
  })

  it('asks before Rolla quits under a phone, naming who watches', () => {
    const { instance, ask } = viewer(signedIn, [{ ...phone, name: 'Gym phone', shares: false, room: 'm'.repeat(32) }], true, { keepAwake: false })
    const question = { detail: 'Your devices can’t connect until you open Rolla again.', confirm: 'Keep it open', yesWhenLeft: true }
    ask('phone-host:report', connected(false))
    expect(instance.quitQuestion()).toMatchObject(question)
    ask('phone-host:report', connected(true))
    expect(instance.quitQuestion()?.detail).toBe('Gym phone is watching. Your devices can’t connect until you open Rolla again.')
  })

  it('asks before Rolla quits while no phone is connected too, but only if one could be', () => {
    expect(viewer(signedIn, [phone], true, { keepAwake: false }).instance.quitQuestion()).toMatchObject({ detail: 'Your devices can’t connect until you open Rolla again.' })
    expect(viewer(signedIn, [], true, { keepAwake: true, atLogin: true }).instance.quitQuestion()).toBeNull()
    const { instance } = viewer(signedIn, [phone])
    instance.setEnabled(false)
    expect(instance.quitQuestion()).toBeNull()
  })

  it('tells the phones\' rooms before it sleeps, quits or is turned off', async () => {
    const { instance, page, ask } = viewer(signedIn, [phone])
    const first = page()!
    instance.asleep(true)
    instance.asleep(false)
    expect(first.sent).toEqual([['phone-host:away', 'asleep'], ['phone-host:away', null]])
    instance.setEnabled(false)
    expect(first.sent.at(-1)).toEqual(['phone-host:away', 'off'])
    instance.setEnabled(true)
    const second = page()!
    expect(second).not.toBe(first)
    const stopped = instance.stop()
    expect(second.sent.at(-1)).toEqual(['phone-host:away', 'closed'])
    // The page says when it has; without that, Rolla waits a moment and no longer.
    void (electron.handlers.get('phone-host:away-told')!({ sender: second.webContents }))
    await stopped
    expect(second.gone).toBe(true)
    expect(() => ask('phone-host:codes')).toThrow()
  })
})

describe('what a phone may have', () => {
  const gym = { ...phone, id: 'device-0000000001', key: 'c'.repeat(43), shares: false, room: 'r'.repeat(32) }
  const still = { kind: 'still', videoId: 'video', atMs: 0 }
  const cover = (instructionalId: string) => ({ kind: 'cover', instructionalId })

  it('is nothing, unless it says exactly which phone it is', async () => {
    const { ask } = viewer(signedIn, [phone, gym])
    expect(ask('phone-host:access', gym.id)).toEqual({ key: gym.key, shares: false })
    // A list with the right id in it once passed for the phone, and then for one without limits.
    for (const device of [[gym.id], { id: gym.id }, 'device-0000000002', undefined, null]) {
      expect(ask('phone-host:access', device), JSON.stringify(device)).toBeNull()
      expect(() => ask('phone-host:rpc', device, 'library', {}), JSON.stringify(device)).toThrow('removed')
      expect(await ask('phone-host:open', { device }, still), JSON.stringify(device)).toEqual({ error: expect.stringContaining('removed') })
    }
    expect(await ask('phone-host:open', { device: gym.id }, still)).toEqual({ id: 1 })
  })

  it('ends as the phone is removed, also on a connection it still has', async () => {
    const { instance, ask, page } = viewer(signedIn, [phone, gym])
    expect(ask('phone-host:device-rooms')).toEqual([gym.room])
    instance.removeDevice(gym.id)
    expect(page()!.sent).toEqual([['phone-host:hang-up', gym.id], ['phone-host:device-rooms', []], ['phone-host:ended-rooms', [gym.room]]])
    ask('phone-host:room-ended', gym.room)
    expect(ask('phone-host:ended-rooms')).toEqual([])
    expect(() => ask('phone-host:rpc', gym.id, 'library', {})).toThrow('removed')
    expect(await ask('phone-host:open', { device: gym.id }, still)).toHaveProperty('error')
  })

  it('is the covers on show with a code, for someone looking at one', async () => {
    const { instance, ask } = viewer(signedIn, [phone])
    const { code, id } = instance.addDevice({ name: 'Gym phone', shares: false })
    expect(await ask('phone-host:open', { code }, cover('one'))).toHaveProperty('id')
    for (const [other, request] of [[code, cover('empty')], [code, still], ['ABCDEFGH', cover('one')]] as const) expect(await ask('phone-host:open', { code: other }, request)).toHaveProperty('error')
    instance.removeDevice(id)
    expect(await ask('phone-host:open', { code }, cover('one'))).toHaveProperty('error')
  })

  it('follows what the person chose, from the next request on', () => {
    const { instance, ask, page } = viewer(signedIn, [phone])
    ask('phone-host:rpc', phone.id, 'hello', { protocol: 3, kind: 'ios', version: '2' })
    expect(ask('phone-host:rpc', phone.id, 'hello', { protocol: 3, kind: 'ios', version: '2' })).toMatchObject({ shares: true })
    expect(instance.editDevice(phone.id, { name: 'iPhone', shares: false }).devices).toMatchObject([{ shares: false }])
    expect(page()!.sent).toEqual([['phone-host:hang-up', phone.id]])
    expect(ask('phone-host:rpc', phone.id, 'hello', { protocol: 3, kind: 'ios', version: '2' })).toMatchObject({ shares: false })
    expect(() => ask('phone-host:rpc', phone.id, 'setFavourite', { instructionalId: 'one', favourite: true })).toThrow('its own progress')
  })

  it('has every room forget the computer once all phones are unpaired', () => {
    const { instance, page } = viewer(signedIn, [phone, gym])
    const first = page()!
    instance.resetPairing()
    expect(first.sent.at(-1)).toEqual(['phone-host:away', 'forgotten'])
  })

  it('ends when its sign-in did, on another computer or because this one has another account now', async () => {
    const session = 'a'.repeat(64)
    const { instance, ask, world, become, onRefused } = viewer(signedIn, [{ ...phone, session }, gym])
    ask('phone-host:account-touched')
    expect(onRefused).toHaveBeenCalled()
    await Promise.resolve()
    expect(instance.status().devices).toHaveLength(2)
    world.ended.push(session)
    become({ needed: true, session: 'rolla_bo' })
    await vi.waitFor(() => expect(instance.status().devices.map(device => device.id)).toEqual([gym.id]))
  })

  it('ends when another computer removed it while this one slept, as soon as this one is back', async () => {
    const session = 'a'.repeat(64)
    const { instance, ask, world } = viewer(signedIn, [{ ...phone, session }])
    await new Promise(resolve => setTimeout(resolve, 0))
    world.ended.push(session)
    // The page asks for these each time it comes into the account's room.
    expect(ask('phone-host:ended-sessions')).toEqual([])
    await vi.waitFor(() => expect(instance.status().devices).toEqual([]))
  })

  it('ends as soon as the accounts server answers again', async () => {
    vi.useFakeTimers()
    try {
      const session = 'a'.repeat(64)
      const { instance, ask, world } = viewer(signedIn, [{ ...phone, session }])
      world.ended.push(session)
      world.offline = true
      await vi.advanceTimersByTimeAsync(0)
      ask('phone-host:account-touched')
      await vi.advanceTimersByTimeAsync(70_000)
      expect(instance.status().devices).toHaveLength(1)
      world.offline = false
      await vi.advanceTimersByTimeAsync(60_000)
      expect(instance.status().devices).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it('is nothing for a phone whose sign-in ended between coming and asking to be let in', async () => {
    const session = 'a'.repeat(64)
    const { instance, ask, world } = viewer(signedIn, [])
    world.ended.push(session)
    const passage = await ask<Promise<{ device: string }>>('phone-host:signed-in', { name: 'iPhone', kind: 'ios', session, device: null, proved: false })
    await vi.waitFor(() => expect(instance.status().devices).toEqual([]))
    expect(ask('phone-host:access', passage.device)).toBeNull()
  })
})
