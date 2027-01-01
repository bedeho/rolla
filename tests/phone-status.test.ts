import { describe, expect, it } from 'vitest'
import { libraryOf } from '../phone/src/saved'
import { libraryState, lostOf, statusOf, timeLabel, waitingFor, type ConnectionState } from '../phone/src/status'

const result = { room: 'a'.repeat(22), device: 'device-a-0000000000', key: 'k'.repeat(43), hostName: 'Home computer' }
const own = libraryOf('https://phone.example', result, 'mac')
const guest = libraryOf('https://phone.example', { ...result, guest: true }, 'mac')
const now = new Date(2027, 0, 1, 16, 0).getTime()
const since = new Date(2027, 0, 1, 14, 32).getTime()
const time = timeLabel(since, now)
const state = (more: Partial<ConnectionState>): ConnectionState => ({ stage: 'host-offline', detail: '', noInternet: false, serverLost: false, away: null, hostNeedsAccount: false, route: null, failureCause: null, ...more })

describe('why a library can’t be watched', () => {
  it('is nothing while it can, or may in a moment', () => {
    expect(statusOf(own, state({ stage: 'connected', route: 'local-network' }), 'ios', now)).toEqual({ word: 'Same network', problem: null })
    expect(statusOf(own, state({ stage: 'connected', route: 'direct' }), 'ios', now)).toEqual({ word: 'Online', problem: null })
    for (const stage of ['signaling', 'connecting'] as const) expect(statusOf(own, state({ stage }), 'ios', now)).toEqual({ word: 'Connecting…', problem: null })
  })

  it('says what the computer last did, and what to do there', () => {
    const asleep = state({ away: { reason: 'asleep', since } })
    expect(statusOf(own, asleep, 'ios', now)).toEqual({ word: 'Asleep', problem: { icon: 'moon', title: 'Home computer is asleep', detail: `Since ${time}. Wake it to watch.` } })
    expect(statusOf(guest, asleep, 'ios', now)).toEqual(statusOf(own, asleep, 'ios', now))
    expect(statusOf(own, state({ away: { reason: 'closed', since } }), 'ios', now).problem).toMatchObject({ title: 'Rolla is closed on Home computer' })
    expect(statusOf(own, state({ away: { reason: 'offline', since } }), 'ios', now).problem?.detail).toContain(`Last online ${time}`)
    expect(statusOf(own, state({}), 'ios', now).problem).toMatchObject({ title: 'Home computer can’t be reached' })
    expect(statusOf({ ...own, computer: 'iMac' }, state({}), 'ios', now).problem?.title).toBe('iMac can’t be reached')
    expect(statusOf({ ...own, computer: null }, state({}), 'ios', now).problem?.title).toBe('Your computer can’t be reached')
  })

  it('blames the phone’s own internet first', () => {
    expect(statusOf(own, state({ noInternet: true, away: { reason: 'asleep', since } }), 'ios', now)).toMatchObject({ word: 'No internet', problem: { title: 'This phone has no internet' } })
  })

  it('says how a phone that was removed comes back', () => {
    expect(statusOf(guest, state({ stage: 'refused' }), 'ios', now).problem).toMatchObject({ title: 'This phone was removed', detail: 'To connect it again, get a new code from Rolla on Home computer.' })
    expect(statusOf(own, state({ stage: 'refused' }), 'ios', now).problem?.title).toBe('This phone was removed')
  })
})

describe('a video whose computer went away', () => {
  it('says where it will go on from', () => {
    expect(lostOf(own, state({ away: { reason: 'asleep', since } }), 'ios', '12:40')).toEqual({ icon: 'moon', title: 'Home computer went to sleep', detail: 'Wake it, and the video goes on from 12:40.' })
    expect(lostOf(own, state({ stage: 'connecting' }), 'ios', '12:40')).toBeNull()
  })
})

describe('a computer in a list', () => {
  it('has one line', () => {
    expect(libraryState(null, now)).toEqual({ tone: 'off', text: 'Checking…' })
    expect(libraryState({ online: true }, now)).toEqual({ tone: 'on', text: 'Online' })
    expect(libraryState({ online: false, away: { reason: 'asleep', since } }, now)).toEqual({ tone: 'asleep', text: `Asleep since ${time}` })
    expect(libraryState({ online: false }, now)).toEqual({ tone: 'off', text: 'Offline' })
  })

  it('says what to do there when it is the one being waited for', () => {
    expect(waitingFor([], now)).toBeNull()
    expect(waitingFor([{ room: 'a', online: false, away: { reason: 'closed', since } }, { room: 'b', online: false, away: { reason: 'asleep', since: since + 1 } }], now)).toMatchObject({ title: 'Wake your computer' })
    expect(waitingFor([{ room: 'a', online: false, away: { reason: 'closed', since } }, { room: 'b', online: true }], now)).toMatchObject({ title: 'Opening your library…' })
  })
})

describe('a moment in the past', () => {
  it('has the day only when it isn’t today', () => {
    expect(timeLabel(new Date(2026, 11, 31, 14, 32).getTime(), now)).toBe(`yesterday ${time}`)
    expect(timeLabel(new Date(2026, 11, 29, 14, 32).getTime(), now)).toMatch(/29/)
    // The server's clock may be a little ahead.
    expect(timeLabel(now + 5000, now)).not.toMatch(/yesterday/)
  })
})
