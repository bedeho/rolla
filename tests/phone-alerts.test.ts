// Which rooms a phone asks to alert it of their computer (phone/src/alerts.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Platform } from '../phone/src/platform'
import { libraryOf, type SavedLibrary } from '../phone/src/saved'

const SERVER = 'https://phone.example'
const libraryIn = (letter: string, more = {}) => libraryOf(SERVER, { room: letter.repeat(32), device: `device-${letter.repeat(10)}`, key: 'k'.repeat(43), hostName: 'Studio', library: letter.toUpperCase().repeat(32), ...more }, 'mac')
const own = libraryIn('a'), other = libraryIn('b'), apart = libraryIn('c', { shares: false })

describe('alerts on a phone', () => {
  const kept = new Map<string, string>()
  let asked: string[], online: boolean, serverSends: unknown, permission: 'ask' | 'allowed' | 'blocked', token: string, libraries: SavedLibrary[], stopped: number
  let returned: () => void

  beforeEach(() => {
    kept.clear(); asked = []; online = true; serverSends = { ios: true }; permission = 'ask'; token = '1'.repeat(64); libraries = [own, apart]; stopped = 0
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) } })
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (!online) throw new Error('offline')
      if (url === `${SERVER}/status`) return Response.json({ alerts: serverSends })
      const { token: to, on } = JSON.parse(init!.body!) as { token: string; on: boolean }
      asked.push(`${on ? 'on' : 'off'} ${url.at(-1)} ${to[0]}`)
      return new Response(null, { status: 204 })
    })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  /** The app, started on this phone. */
  async function start(kind: 'ios' | 'android' = 'ios') {
    vi.resetModules()
    const alerts = await import('../phone/src/alerts')
    const platform = {
      kind, onReturn: (listener: () => void) => { returned = listener },
      alerts: kind === 'android' ? null : { permission: async () => permission, ask: async () => { permission = 'allowed'; return true }, address: async () => token, stop: async () => { stopped++ }, settings: () => undefined },
    }
    alerts.setUpAlerts(platform as unknown as Platform, () => libraries, () => undefined)
    await alerts.syncAlerts()
    return alerts
  }

  it('are off until the person turns them on, and then only of their own computers', async () => {
    const alerts = await start()
    expect([alerts.alertsState(), alerts.alertsState(own), alerts.alertsState(apart), asked]).toEqual(['off', 'off', null, []])
    expect(await alerts.turnAlertsOn()).toBe(true)
    await alerts.syncAlerts()
    expect([alerts.alertsState(own), asked]).toEqual(['on', ['on a 1']])
  })

  it('are asked for again after a while, and when the phone’s address changes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const alerts = await start()
    await alerts.turnAlertsOn()
    await alerts.syncAlerts()
    await alerts.syncAlerts()
    expect(asked).toEqual(['on a 1'])
    vi.setSystemTime(Date.now() + alerts.ASK_AGAIN_MS)
    returned()
    await alerts.syncAlerts()
    token = '2'.repeat(64)
    await alerts.syncAlerts()
    expect(asked).toEqual(['on a 1', 'on a 1', 'on a 2'])
  })

  it('end with the library, and when turned off, also after being offline', async () => {
    libraries = [own, other]
    const alerts = await start()
    await alerts.turnAlertsOn()
    await alerts.syncAlerts()
    libraries = [own]
    await alerts.syncAlerts()
    online = false
    alerts.turnAlertsOff()
    await alerts.syncAlerts()
    expect([stopped, alerts.alertsState(), asked]).toEqual([1, 'off', ['on a 1', 'on b 1', 'off b 1']])
    online = true
    await start()
    expect(asked.at(-1)).toBe('off a 1')
  })

  it('wait for the phone’s own settings when those block them', async () => {
    const alerts = await start()
    permission = 'blocked'
    expect(await alerts.turnAlertsOn()).toBe(false)
    await alerts.syncAlerts()
    expect([alerts.alertsState(), asked]).toEqual(['blocked', []])
    permission = 'allowed'
    await alerts.syncAlerts()
    expect([alerts.alertsState(), asked]).toEqual(['on', ['on a 1']])
  })

  it('aren’t offered where none can be had', async () => {
    serverSends = undefined
    expect((await start()).alertsState()).toBeNull()
    serverSends = { ios: true }
    expect((await start('android')).alertsState()).toBeNull()
  })
})
