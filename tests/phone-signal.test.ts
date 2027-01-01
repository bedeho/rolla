// How a computer says whose it is to the phone server (src/shared/phone-signal.ts).
import { describe, expect, it } from 'vitest'
import { hostProtocols, sessionIn, SIGNAL_PROTOCOL } from '../src/shared/phone-signal'

describe('the session a computer joins its room with', () => {
  const session = `rolla_${'a1'.repeat(32)}`

  it('comes out of the request as it went in', () => {
    expect(sessionIn(hostProtocols(session).join(', '))).toBe(session)
    expect(sessionIn(hostProtocols(session).join(','))).toBe(session)
  })

  it('is none while signed out, and for phones and older Rollas, which offer no protocol', () => {
    expect(hostProtocols(null)).toEqual([SIGNAL_PROTOCOL])
    for (const offered of [hostProtocols(null).join(), 'session.', '', null]) expect(sessionIn(offered)).toBeNull()
  })

  it('is made of what a browser allows in a protocol\'s name', () => {
    for (const protocol of hostProtocols(session)) expect(protocol).toMatch(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/)
  })
})
