// When the phone server alerts phones of a computer that went away (phone/src/away-alerts.ts), and how it
// sends an alert through Apple (phone/src/apns.ts).
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { sendAlert, signature } from '../phone/src/apns'
import { ALERTS, nextAlert, standingOf, type Told } from '../phone/src/away-alerts'
import { readAlertRequest } from '../src/shared/phone-signal'

describe('when a phone is alerted', () => {
  const AWAY_MS = 60_000
  const there: Told = { there: true, changedAt: null }

  it('is once the computer has stayed away, and once it stays back', () => {
    const left = nextAlert(there, false, 1000, AWAY_MS)
    expect(left).toEqual({ told: { there: true, changedAt: 1000 }, tell: false, at: 61_000 })
    expect(nextAlert(left.told, false, 60_999, AWAY_MS).tell).toBe(false)
    const gone = nextAlert(left.told, false, 61_000, AWAY_MS)
    expect(gone).toEqual({ told: { there: false, changedAt: null }, tell: true, at: null })
    expect(nextAlert(gone.told, false, 900_000, AWAY_MS)).toEqual({ told: gone.told, tell: false, at: null })
    const back = nextAlert(gone.told, true, 1_000_000, AWAY_MS)
    expect(back).toMatchObject({ tell: false, at: 1_010_000 })
    expect(nextAlert(back.told, true, 1_010_000, AWAY_MS)).toEqual({ told: there, tell: true, at: null })
  })

  it('is not for a restart, nor for a computer that wakes for a moment', () => {
    const restarting = nextAlert(there, false, 0, AWAY_MS)
    expect(nextAlert(restarting.told, true, 30_000, AWAY_MS)).toEqual({ told: there, tell: false, at: null })
    const waking = nextAlert({ there: false, changedAt: null }, true, 0, AWAY_MS)
    expect(nextAlert(waking.told, false, 5000, AWAY_MS)).toEqual({ told: { there: false, changedAt: null }, tell: false, at: null })
  })

  it('tells how the computer stands, and nothing of a room that is done with', () => {
    expect(standingOf({ type: 'host', online: true })).toBe('there')
    expect(standingOf({ type: 'host', online: false, away: { reason: 'asleep', since: 1 } })).toBe('asleep')
    expect(standingOf({ type: 'host', online: false, needsAccount: true })).toBe('needs-account')
    expect(standingOf({ type: 'host', online: false })).toBe('offline')
    expect(standingOf({ type: 'host', online: false, ended: true })).toBeNull()
    for (const { title, body } of Object.values(ALERTS)) expect([title, body].join(' ')).not.toMatch(/!|undefined/)
  })
})

describe('what a phone asks', () => {
  it('has the form of an address from Apple', () => {
    expect(readAlertRequest({ token: 'AB'.repeat(32), on: true })).toEqual({ token: 'ab'.repeat(32), on: true })
    for (const bad of [null, {}, { token: 'ab'.repeat(32) }, { token: '../x', on: true }, { token: 'a', on: true }, { token: 'a'.repeat(300), on: false }]) expect(readAlertRequest(bad)).toBeNull()
  })
})

describe('an alert sent through Apple', () => {
  const token = 'a'.repeat(64)
  const alert = { ...ALERTS.closed, thread: 'computer-1', sound: true }
  /** Apple, as it answers each address in turn. */
  const apple = (...answers: Array<[number, string?] | Error>) => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = []
    const send = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) })
      const answer = answers[calls.length - 1]
      if (answer instanceof Error) throw answer
      return new Response(answer[1] ? JSON.stringify({ reason: answer[1] }) : null, { status: answer[0] })
    }) as typeof fetch
    return { calls, options: { signed: 'signed', servers: { production: 'https://p', sandbox: 'https://s' }, app: 'one.rolla.app', send, retryMs: 0 } }
  }

  it('says what happened, with a sound', async () => {
    const { calls, options } = apple([200])
    expect(await sendAlert({ token }, alert, options)).toEqual({ sent: true, sandbox: false })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      url: `https://p/3/device/${token}`,
      headers: { authorization: 'bearer signed', 'apns-topic': 'one.rolla.app', 'apns-push-type': 'alert', 'apns-collapse-id': 'computer-1' },
      body: { aps: { alert: { title: 'Rolla was closed on your computer', body: 'Open it there to watch on your phone.' }, sound: 'default' } },
    })
  })

  it('finds which of Apple’s servers knows the phone, and starts there next time', async () => {
    const first = apple([400, 'BadDeviceToken'], [200])
    expect(await sendAlert({ token }, alert, first.options)).toEqual({ sent: true, sandbox: true })
    const next = apple([200])
    await sendAlert({ token, sandbox: true }, alert, next.options)
    expect(next.calls[0].url).toBe(`https://s/3/device/${token}`)
  })

  it('lets go of a phone without Rolla, and keeps one when something else is wrong', async () => {
    expect(await sendAlert({ token }, alert, apple([410, 'Unregistered']).options)).toEqual({ gone: true })
    expect(await sendAlert({ token }, alert, apple([400, 'BadDeviceToken'], [400, 'BadDeviceToken']).options)).toEqual({ gone: true })
    expect(await sendAlert({ token }, alert, apple([403, 'InvalidProviderToken']).options)).toEqual({ failed: '403 InvalidProviderToken' })
  })

  it('tries once more when Apple doesn’t answer', async () => {
    expect(await sendAlert({ token }, alert, apple(new Error('no network'), [200]).options)).toEqual({ sent: true, sandbox: false })
    expect(await sendAlert({ token }, alert, apple([503], [503, 'ServiceUnavailable']).options)).toEqual({ failed: '503 ServiceUnavailable' })
  })

  it('is signed with the key from the .p8 file', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const signed = await signature({ key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, keyId: 'KEY1234567', teamId: 'TEAM123456' }, 1_800_000_000_000)
    const [head, claims, proof] = signed.split('.')
    const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as unknown
    expect([read(head), read(claims)]).toEqual([{ alg: 'ES256', kid: 'KEY1234567' }, { iss: 'TEAM123456', iat: 1_800_000_000 }])
    expect(createVerify('SHA256').update(`${head}.${claims}`).verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(proof, 'base64url'))).toBe(true)
  })
})
