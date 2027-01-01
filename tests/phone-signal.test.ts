// What a computer, a phone and the phone server say to find each other (src/shared/phone-signal.ts), and
// what a room makes of who is there (phone/src/presence.ts).
import { describe, expect, it } from 'vitest'
import { isHeard, isImpostor, isLive, noticeOf, type HostConnection, type Remembered } from '../phone/src/presence'
import type { AwayReason } from '../src/shared/phone-signal'
import { readComputers, readHostNotice, sessionIn, sessionProtocols, SIGNAL_PROTOCOL } from '../src/shared/phone-signal'

describe('the session a computer joins its room with', () => {
  const session = `rolla_${'a1'.repeat(32)}`

  it('comes out of the request as it went in', () => {
    expect(sessionIn(sessionProtocols(session).join(', '))).toBe(session)
    expect(sessionIn(sessionProtocols(session).join(','))).toBe(session)
  })

  it('is none while signed out, and for phones and older Rollas, which offer no protocol', () => {
    expect(sessionProtocols(null)).toEqual([SIGNAL_PROTOCOL])
    for (const offered of [sessionProtocols(null).join(), 'session.', '', null]) expect(sessionIn(offered)).toBeNull()
  })

  it('is made of what a browser allows in a protocol\'s name', () => {
    for (const protocol of sessionProtocols(session)) expect(protocol).toMatch(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/)
  })
})

describe('whether a computer is there', () => {
  const now = 1_800_000_000_000
  const left = (reason: AwayReason, until = now + 1): Map<string, Remembered> => new Map([['', { reason, since: now - 60_000, until }]])

  it('says why it is away and since when, as it said itself', () => {
    for (const reason of ['asleep', 'closed', 'off', 'offline'] as const) expect(noticeOf([], left(reason), now)).toEqual({ type: 'host', online: false, away: { reason, since: now - 60_000 } })
    // It went to sleep with its connection still open.
    expect(noticeOf([{ role: 'host' }], left('asleep'), now)).toMatchObject({ online: false, away: { reason: 'asleep' } })
  })

  it('knows nothing of a room no computer was ever in, or whose code has ended', () => {
    expect(noticeOf([], new Map(), now)).toEqual({ type: 'host', online: false })
    expect(noticeOf([], left('offline', now), now)).toEqual({ type: 'host', online: false })
  })

  it('is there while connected, or waits for its owner to sign up', () => {
    expect(noticeOf([{ role: 'host' }], new Map(), now)).toEqual({ type: 'host', online: true })
    expect(noticeOf([{ role: 'waiting' }], new Map(), now)).toEqual({ type: 'host', online: false, needsAccount: true })
    expect(noticeOf([{ role: 'waiting' }, { role: 'host' }], new Map(), now)).toEqual({ type: 'host', online: true })
  })

  it('counts as gone after a minute without a sound', () => {
    expect(isLive(now - 60_000, now, 60_000)).toBe(true)
    expect(isLive(now - 60_001, now, 60_000)).toBe(false)
  })

  it('won’t come back to a room it is done with', () => {
    const ended = new Map<string, Remembered>([['', { ended: true, until: now + 1 }]])
    expect(noticeOf([], ended, now)).toEqual({ type: 'host', online: false, ended: true })
    expect(readHostNotice(noticeOf([], ended, now))).toEqual({ type: 'host', online: false, ended: true })
    expect(noticeOf([], ended, now + 1)).toEqual({ type: 'host', online: false })
  })

  it('reads what older servers say, and nothing that is not a notice', () => {
    expect(readHostNotice({ type: 'host', online: true })).toEqual({ type: 'host', online: true })
    expect(readHostNotice({ type: 'host', online: false, needsAccount: true })).toEqual({ type: 'host', online: false, needsAccount: true })
    expect(readHostNotice({ type: 'host', online: false, away: { reason: 'on holiday', since: now } })).toEqual({ type: 'host', online: false })
    for (const other of [null, 7, {}, { type: 'phone-left', id: 'x' }]) expect(readHostNotice(other)).toBeNull()
  })

  it('reads the computers of an account', () => {
    const room = 'r'.repeat(32)
    expect(readComputers([{ room, online: true }, { room, online: false, away: { reason: 'asleep', since: now } }, { room: 'short' }, null]))
      .toEqual([{ room, online: true }, { room, online: false, away: { reason: 'asleep', since: now } }])
    expect(readComputers(undefined)).toEqual([])
  })
})

describe('someone else in a computer’s place', () => {
  const host = (account: string, role: HostConnection['role'] = 'host', computer = ''): HostConnection => ({ role, computer, account })

  it('is turned away while the computer is there', () => {
    expect(isImpostor(host('eve'), [host('ana')])).toBe(true)
    expect(isImpostor(host('ana'), [host('ana')])).toBe(false)
    expect(isImpostor(host('eve'), [])).toBe(false)
    // One that only waits for its owner to sign up holds no place, and another computer of an account's room has its own.
    expect(isImpostor(host('ana'), [host('', 'waiting')])).toBe(false)
    expect(isImpostor(host('ana', 'host', 'laptop'), [host('bo', 'host', 'desktop')])).toBe(false)
  })

  it('can’t be taken for the computer while the accounts server couldn’t say whose either is', () => {
    expect(isImpostor(host(''), [host('ana')])).toBe(true)
    expect(isImpostor(host('ana'), [host('')])).toBe(true)
    // The same computer again during the outage, or on a server without accounts.
    expect(isImpostor(host(''), [host('')])).toBe(false)
  })

  it('is not believed without an account while the computer is there', () => {
    expect(isHeard(host('', 'waiting'), [host('ana')])).toBe(false)
    expect(isHeard(host('', 'waiting'), [host('', 'waiting')])).toBe(true)
    expect(isHeard(host('ana'), [host('ana')])).toBe(true)
  })
})
