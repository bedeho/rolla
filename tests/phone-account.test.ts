// When the computer's side of phone viewing is in touch with the phone server, as someone signs up and
// out. Electron's window is a stand-in: whether there is one is what counts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneViewer, type PhoneViewerOptions } from '../src/main/phone-viewer'
import type { PhoneAccount } from '../src/main/rolla-credit'
import type { PhoneHostConfig } from '../src/shared/types'

const electron = vi.hoisted(() => ({ windows: [] as Array<{ webContents: object; gone: boolean }>, handlers: new Map<string, (event: object, ...args: unknown[]) => unknown>(), awake: false }))
vi.mock('electron', () => ({
  BrowserWindow: class {
    gone = false
    webContents = { on: () => undefined, send: () => undefined, isDestroyed: () => this.gone }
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

function viewer(account: PhoneAccount, devices: object[], enabled = true) {
  const world = { account }
  const onRefused = vi.fn()
  const options = {
    phoneUrl: 'https://phone.test', account: () => world.account, onRefused, version: '1',
    readSettings: () => ({ phoneViewer: { enabled, keepAwake: true, secret: SECRET, sharedLink: false, devices } }),
    writeSettings: () => undefined, onStatus: () => undefined, hostPage: { file: 'phone-host.html' }, preloadPath: 'preload.js',
  }
  const instance = new PhoneViewer(options as unknown as PhoneViewerOptions)
  const page = () => electron.windows.find(window => !window.gone) ?? null
  const ask = <T>(channel: string, ...args: unknown[]) => electron.handlers.get(channel)!({ sender: page()!.webContents }, ...args) as T
  return { instance, page, ask, onRefused, become: (next: PhoneAccount) => { world.account = next; instance.accountChanged() } }
}

describe('phones and the account on the computer', () => {
  it('lets phones in while someone is signed in, with their session', () => {
    const { instance, page, ask } = viewer(signedIn, [phone])
    expect(page()).not.toBeNull()
    expect(ask<PhoneHostConfig>('phone-host:config')).toMatchObject({ session: 'rolla_ada' })
    expect(instance.status()).toMatchObject({ needsAccount: false, signaling: 'connecting', awake: true })
  })

  it('waits where paired phones look for it when nobody is, so that they can say why, and keeps nothing awake for that', () => {
    const { instance, page, ask, onRefused } = viewer(signedOut, [phone])
    expect(page()).not.toBeNull()
    expect(ask<PhoneHostConfig>('phone-host:config')).toMatchObject({ session: null })
    ask('phone-host:report', { signaling: 'needs-account', phones: [], error: null })
    expect(instance.status()).toMatchObject({ needsAccount: true, signaling: 'off', awake: false, pairing: null })
    // It was refused for having no session, which says nothing new about an account.
    expect(onRefused).not.toHaveBeenCalled()
    expect(instance.startPairing().pairing).toBeNull()
  })

  it('asks the phone server nothing while signed out with no phone paired, or with phone viewing off', () => {
    expect(viewer(signedOut, []).page()).toBeNull()
    expect(viewer(signedOut, [phone], false).page()).toBeNull()
    const { instance, page } = viewer(signedOut, [phone])
    instance.removeDevice(phone.id)
    expect(page()).toBeNull()
  })

  it('starts again with the new session as someone signs up, and ends the phones\' connections as they sign out', () => {
    const { page, ask, become } = viewer(signedOut, [phone])
    const waiting = page()
    become(signedIn)
    expect(page()).not.toBe(waiting)
    expect(ask<PhoneHostConfig>('phone-host:config')).toMatchObject({ session: 'rolla_ada' })
    const watching = page()
    become(signedIn)
    expect(page()).toBe(watching)
    become(signedOut)
    expect(page()).not.toBe(watching)
    expect(ask<PhoneHostConfig>('phone-host:config')).toMatchObject({ session: null })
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
