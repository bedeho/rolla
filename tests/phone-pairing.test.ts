import { afterEach, describe, expect, it, vi } from 'vitest'
import { PhoneDevices, readSavedPhones, type SavedPhones } from '../src/main/phone-devices'
import {
  appPairingLink, commitmentTo, formatPairingCode, isKey, isPairingResult, INVITE_HOURS, matchingNumber, MAX_GUESTS, newKey, newPairingCode, PAIRING_MINUTES, pairingLink,
  phoneName, readPairing, readPairingCode, readPairingLink, roomForCode, roomForSecret, serverOrigin,
} from '../src/shared/phone-pairing'
import { isRoom } from '../src/shared/phone-signal'
import type { PhoneHostCode } from '../src/shared/types'

const SERVER = 'https://phone.example'

describe('the typed code', () => {
  it('reads what someone types, however they space and case it', () => {
    for (let i = 0; i < 200; i++) expect(readPairingCode(formatPairingCode(newPairingCode()).toLowerCase())).toMatch(/^[2-9A-HJKMNP-TV-Z]{8}$/)
    expect(readPairingCode(' abcd efgh ')).toBe('ABCDEFGH')
    for (const wrong of ['ABCDEFG', 'ABCDEFGHJ', 'ABCD0FGH', 'ABCD1FGH', '']) expect(readPairingCode(wrong)).toBeNull()
  })

  it('names a room of its own', async () => {
    expect(await roomForCode('ABCDEFGH')).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(await roomForCode('ABCDEFGH')).not.toBe(await roomForCode('ABCDEFGJ'))
    expect(await roomForCode('ABCDEFGH')).not.toBe(await roomForSecret('ABCDEFGH'))
  })
})

describe('the matching number', () => {
  it('is the same on both ends, and another for anyone in between', async () => {
    const nonces = { phone: newKey(), computer: newKey() }
    const honest = await matchingNumber({ phone: 'P', computer: 'C' }, nonces)
    expect(honest).toMatch(/^\d{6}$/)
    expect(await matchingNumber({ phone: 'P', computer: 'C' }, nonces)).toBe(honest)
    // Someone between them has certificates of their own (M), passing the nonces on.
    const seenByPhone = await matchingNumber({ phone: 'P', computer: 'M' }, { phone: 'a', computer: 'b' })
    const seenByComputer = await matchingNumber({ phone: 'M', computer: 'C' }, { phone: 'a', computer: 'b' })
    expect(seenByPhone).not.toBe(seenByComputer)
  })

  it('commits to a nonce without giving it away', async () => {
    const nonce = newKey()
    expect(isKey(await commitmentTo(nonce))).toBe(true)
    expect(await commitmentTo(nonce)).not.toBe(await commitmentTo(newKey()))
  })
})

describe('links', () => {
  it('reads the QR code, the app’s own link, and links from older versions', () => {
    const token = newKey(), secret = newKey()
    expect(readPairingLink(pairingLink(`${SERVER}/`, 'ABCDEFGH', token))).toEqual({ kind: 'pair', server: SERVER, code: 'ABCDEFGH', token })
    expect(readPairingLink(appPairingLink(SERVER, 'ABCDEFGH', token))).toEqual({ kind: 'pair', server: SERVER, code: 'ABCDEFGH', token })
    expect(readPairingLink(`${SERVER}/#k=${secret}`)).toEqual({ kind: 'shared', server: SERVER, secret })
  })

  it('refuses anything else', () => {
    for (const text of ['hello', 'https://phone.example/', 'https://phone.example/#pair=ABCDEFGH.short', 'https://phone.example/#k=short', 'http://phone.example/#pair=ABCDEFGH', 'rolla://pair#pair=ABCDEFGH', 'javascript:alert(1)#pair=ABCDEFGH']) expect(readPairingLink(text), text).toBeNull()
  })

  it('takes an unencrypted server only at home', () => {
    expect(serverOrigin('http://127.0.0.1:8787/x')).toBe('http://127.0.0.1:8787')
    expect(serverOrigin('http://192.168.1.4:8787')).toBe('http://192.168.1.4:8787')
    for (const text of ['http://phone.example', 'http://10.evil.example', 'http://192.168.1.4.evil.example', 'ftp://phone.example']) expect(serverOrigin(text), text).toBeNull()
  })

  it('checks a saved pairing', () => {
    const good = { server: SERVER, room: 'r'.repeat(32), device: 'device-1', key: newKey() }
    expect(readPairing(good)).toEqual(good)
    expect(readPairing({ ...good, device: null })).toEqual({ ...good, device: null })
    for (const bad of [null, {}, { ...good, key: 'x' }, { ...good, room: '../x' }, { ...good, server: 'http://phone.example' }, { ...good, device: 5 }]) expect(readPairing(bad)).toBeNull()
  })
})

describe('a phone’s name', () => {
  it('is what the phone says, cleaned, and told apart from the others', () => {
    expect(phoneName('  My\u202e phone\n', 'ios', [])).toBe('My phone')
    expect(phoneName('', 'android', [])).toBe('Android phone')
    expect(phoneName('iPhone', 'ios', ['iPhone', 'iPhone 2'])).toBe('iPhone 3')
    expect(phoneName('x'.repeat(200), 'android', [])).toHaveLength(40)
  })
})

describe('the phones a computer lets in', () => {
  const open: PhoneDevices[] = []
  afterEach(() => { open.splice(0).forEach(devices => devices.stop()); vi.useRealTimers() })
  function setUp(saved: unknown = undefined) {
    const phones = readSavedPhones(saved)
    const writes: SavedPhones[] = []
    const removed: Array<string | null> = []
    const codes: PhoneHostCode[][] = []
    const ended: string[] = []
    const rooms: string[][] = []
    const hangUps: string[][] = []
    const endings: string[][] = []
    /** Sign-ins that ended without this computer. */
    const elsewhere: string[] = []
    let now = 1000, offline = false
    const devices = new PhoneDevices(phones, {
      phoneUrl: SERVER, hostName: () => 'Studio', owner: () => 'ana', save: value => writes.push(structuredClone(value)), onChange: () => undefined, onCodes: value => codes.push(value), onRemoved: device => removed.push(device),
      endSession: async session => { if (offline) throw new Error('offline'); ended.push(session) }, now: () => now,
      onGuestRooms: value => rooms.push(value), onEnded: value => hangUps.push(value), onEndedRooms: value => endings.push(value),
      endedAmong: async sessions => { if (offline) throw new Error('offline'); return sessions.filter(session => elsewhere.includes(session)) },
    })
    open.push(devices)
    return { devices, writes, removed, codes, ended, rooms, hangUps, endings, elsewhere, at: (time: number) => { now = time }, goOffline: (value: boolean) => { offline = value } }
  }

  it('pairs a phone that scanned the code, with a key of its own, once', async () => {
    const { devices, writes } = setUp()
    devices.startPairing()
    const result = await devices.pair({ name: 'iPhone', kind: 'ios', number: null })
    expect(isPairingResult(result)).toBe(true)
    expect(result).toMatchObject({ hostName: 'Studio', room: await roomForSecret(devices.secret()) })
    expect(result.key).not.toBe(devices.secret())
    expect(devices.access(result.device)).toEqual({ key: result.key, guest: false })
    expect(devices.list()).toMatchObject([{ name: 'iPhone', kind: 'ios', guest: false, unseen: false }])
    // The list for Rolla's window has no keys, the settings do, and they read back the same.
    expect(JSON.stringify(devices.list())).not.toContain(result.key)
    expect(readSavedPhones(writes.at(-1)).devices[0].key).toBe(result.key)
    expect(devices.status()).toBeNull()
    await expect(devices.pair({ name: 'Another', kind: 'ios', number: null })).rejects.toThrow('no longer works')
  })

  it('pairs a phone that typed the code only once the person says the numbers match', async () => {
    const { devices } = setUp()
    devices.startPairing()
    const waiting = devices.pair({ name: 'Pixel', kind: 'android', number: '012345' })
    expect(devices.status()?.request).toEqual({ name: 'Pixel', number: '012345' })
    expect(devices.list()).toEqual([])
    await expect(devices.pair({ name: 'Other', kind: 'ios', number: '999999' })).rejects.toThrow('Another phone')
    devices.confirm(true)
    await expect(waiting).resolves.toMatchObject({ hostName: 'Studio' })
    expect(devices.list().map(device => device.name)).toEqual(['Pixel'])
  })

  it('pairs nothing when the person says no, the phone leaves, or the code ends', async () => {
    const { devices } = setUp()
    devices.startPairing()
    const refused = devices.pair({ name: 'Pixel', kind: 'android', number: '012345' })
    devices.confirm(false)
    await expect(refused).rejects.toThrow('turned down')
    expect(devices.status()).toBeNull()

    devices.startPairing()
    const gone = devices.pair({ name: 'Pixel', kind: 'android', number: '012345' })
    devices.left()
    await expect(gone).rejects.toThrow('left')
    expect(devices.status()).toMatchObject({ request: null })

    vi.useFakeTimers()
    devices.startPairing()
    const late = devices.pair({ name: 'Pixel', kind: 'android', number: '012345' })
    const ended = expect(late).rejects.toThrow('ran out')
    vi.advanceTimersByTime(PAIRING_MINUTES * 60_000 + 1)
    await ended
    expect(devices.list()).toEqual([])
  })

  it('removes one phone and leaves the others, and unpairs them all with a new room', async () => {
    const { devices, removed, at } = setUp()
    const pair = async (name: string, time: number) => { at(time); devices.startPairing(); return devices.pair({ name, kind: 'ios', number: null }) }
    const one = await pair('iPhone', 1), two = await pair('iPhone', 2)
    expect(devices.list().map(device => device.name)).toEqual(['iPhone 2', 'iPhone'])
    devices.remove(one.device)
    expect(removed).toEqual([one.device])
    expect(devices.access(one.device)).toBeNull()
    expect(devices.access(two.device)?.key).toBe(two.key)
    const secret = devices.secret()
    devices.removeAll()
    expect(devices.list()).toEqual([])
    expect(devices.secret()).not.toBe(secret)
  })

  it('keeps phones paired by an older Rolla’s link working until they are unpaired', () => {
    const secret = newKey()
    const old = setUp({ enabled: true, keepAwake: true, secret })
    expect(old.devices.sharedLink).toBe(true)
    expect(old.devices.secret()).toBe(secret)
    old.devices.removeAll()
    expect(old.devices.sharedLink).toBe(false)
    // Read back after a restart, and on a computer that never had the old link.
    expect(readSavedPhones(old.writes.at(-1)).sharedLink).toBe(false)
    const fresh = setUp()
    fresh.devices.secret()
    expect(readSavedPhones(fresh.writes.at(-1)).sharedLink).toBe(false)
    expect(readSavedPhones(old.writes[0]).devices).toEqual([])
  })

  it('knows a phone by its exact id and nothing like it', async () => {
    const { devices } = setUp()
    const { device } = await devices.accept({ code: devices.invite('Tom').code, kind: 'ios' })
    expect(devices.access(device)).toMatchObject({ guest: true })
    for (const other of [[device], { id: device }, '', undefined, 0, true, `${device} `]) expect(devices.access(other), JSON.stringify(other)).toBeNull()
    // Nobody in particular is let in only where phones still share an older Rolla's link, until they are unpaired.
    expect(devices.access(null)).toBeNull()
    const secret = newKey()
    const old = setUp({ enabled: true, secret })
    expect(old.devices.access(null)).toEqual({ key: secret, guest: false })
    old.devices.removeAll()
    expect(old.devices.access(null)).toBeNull()
  })

  const SESSION = 'a'.repeat(64)
  it('lets in a phone that signed in to the account, and says so until the person has seen it', async () => {
    const { devices, writes } = setUp()
    const result = await devices.signedIn({ name: 'Ana’s iPhone', kind: 'ios', session: SESSION, device: null })
    expect(isPairingResult(result)).toBe(true)
    expect(devices.list()).toMatchObject([{ name: 'Ana’s iPhone', guest: false, unseen: true }])
    // Still to be seen after a restart. The window isn't told the sign-in.
    expect(readSavedPhones(writes.at(-1)).devices[0]).toMatchObject({ unseen: true, session: SESSION })
    expect(JSON.stringify(devices.list())).not.toContain(SESSION)
    devices.noticed(result.device)
    expect(devices.list()).toMatchObject([{ unseen: false }])
    // The same sign-in once more, after the phone lost its key, is the same phone.
    const again = await devices.signedIn({ name: 'Ana’s iPhone', kind: 'ios', session: SESSION, device: null })
    expect(devices.list()).toMatchObject([{ id: again.device, name: 'Ana’s iPhone' }])
    expect(devices.access(result.device)).toBeNull()
  })

  it('ends the sign-in of a phone that is removed, and doesn’t let it back in with it', async () => {
    const { devices, ended, writes, goOffline } = setUp()
    const one = await devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: null })
    goOffline(true)
    devices.remove(one.device)
    await vi.waitFor(() => expect(readSavedPhones(writes.at(-1)).toEnd).toEqual([SESSION]))
    await expect(devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: null })).rejects.toThrow('removed')
    // The server was out of reach: it is asked again later, and then no more.
    goOffline(false)
    await devices.endOldSessions()
    await devices.endOldSessions()
    expect(ended).toEqual([SESSION])
    await expect(devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: null })).rejects.toThrow('removed')
    // One that signed out by itself may sign in again.
    const other = 'b'.repeat(64)
    const two = await devices.signedIn({ name: 'iPhone', kind: 'ios', session: other, device: null })
    devices.remove(two.device, true)
    expect(ended).toEqual([SESSION])
    await expect(devices.signedIn({ name: 'iPhone', kind: 'ios', session: other, device: null })).resolves.toBeTruthy()
  })

  it('learns the sign-in of a phone that came with a code first, so that removing it is final too', async () => {
    const { devices, ended, hangUps } = setUp()
    devices.startPairing()
    const paired = await devices.pair({ name: 'iPhone', kind: 'ios', number: null })
    expect(await devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: paired.device, proved: true })).toEqual(paired)
    // The person let it in themselves: there is nothing new to see.
    expect(devices.list()).toMatchObject([{ id: paired.device, unseen: false }])
    devices.remove(paired.device)
    await vi.waitFor(() => expect(ended).toEqual([SESSION]))
    expect(hangUps).toEqual([[SESSION]])
    await expect(devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: paired.device })).rejects.toThrow('removed')
    expect(devices.list()).toEqual([])
  })

  it('doesn’t let a removed phone back in because it signed in while this computer was away', async () => {
    const { devices, ended, writes } = setUp()
    devices.startPairing()
    const paired = await devices.pair({ name: 'iPhone', kind: 'ios', number: null })
    devices.remove(paired.device)
    // Its key is gone, so it can prove nothing, but it says which phone it is. Also after a restart.
    const later = setUp(writes.at(-1))
    await expect(later.devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: paired.device, proved: false })).rejects.toThrow('removed')
    await vi.waitFor(() => expect(later.ended).toEqual([SESSION]))
    expect(later.devices.list()).toEqual([])
    expect(ended).toEqual([])
  })

  it('lets in as new a phone it forgot for another reason, and believes none that only says which it is', async () => {
    const { devices } = setUp()
    devices.startPairing()
    const paired = await devices.pair({ name: 'iPhone', kind: 'ios', number: null })
    const liar = await devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: paired.device, proved: false })
    expect(liar.device).not.toBe(paired.device)
    devices.remove(liar.device, true)
    await expect(devices.signedIn({ name: 'iPhone', kind: 'ios', session: 'b'.repeat(64), device: liar.device, proved: false })).resolves.toBeTruthy()
  })

  it('takes the place of the phone with the same sign-in when a code let it in again', async () => {
    const { devices } = setUp()
    const first = await devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: null })
    devices.startPairing()
    const second = await devices.pair({ name: 'iPhone', kind: 'ios', number: null })
    await devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: second.device, proved: true })
    expect(devices.access(first.device)).toBeNull()
    expect(devices.list().map(device => device.id)).toEqual([second.device])
  })

  it('doesn’t make a guest the owner’s phone', async () => {
    const { devices } = setUp()
    const guest = await devices.accept({ code: devices.invite('Tom').code, kind: 'ios' })
    const own = await devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: guest.device, proved: true })
    expect(own.device).not.toBe(guest.device)
    expect(devices.access(guest.device)).toMatchObject({ guest: true })
  })

  it('lets go of phones whose sign-in ended elsewhere, and of no other', async () => {
    const { devices, ended, elsewhere, goOffline } = setUp()
    const one = await devices.signedIn({ name: 'iPhone', kind: 'ios', session: SESSION, device: null })
    const two = await devices.signedIn({ name: 'Pixel', kind: 'android', session: 'b'.repeat(64), device: null })
    const guest = await devices.accept({ code: devices.invite('Tom').code, kind: 'ios' })
    elsewhere.push(SESSION)
    goOffline(true)
    expect(await devices.dropSignedOut()).toBe(false)
    expect(devices.list()).toHaveLength(3)
    goOffline(false)
    expect(await devices.dropSignedOut()).toBe(true)
    expect(devices.access(one.device)).toBeNull()
    expect(devices.list().map(device => device.id).sort()).toEqual([two.device, guest.device].sort())
    // It had ended already.
    expect(ended).toEqual([])
  })

  it('waits for each guest in a room of their own, until they are removed', async () => {
    const { devices, rooms, writes } = setUp()
    const one = await devices.accept({ code: devices.invite('Tom').code, kind: 'ios' })
    const two = await devices.accept({ code: devices.invite('Mia').code, kind: 'android' })
    for (const { room } of [one, two]) expect(isRoom(room)).toBe(true)
    // Neither is told where the owner's phones meet the computer, nor the other guests.
    expect(new Set([one.room, two.room, await roomForSecret(devices.secret())]).size).toBe(3)
    // Both know the library by the same name, which is no room.
    expect(two.library).toBe(one.library)
    expect([one.room, two.room, await roomForSecret(devices.secret())]).not.toContain(one.library)
    expect(isPairingResult(one)).toBe(true)
    expect(isPairingResult({ ...one, library: undefined })).toBe(false)
    expect(setUp(writes.at(-1)).devices.guestRooms()).toEqual([one.room, two.room])
    devices.remove(one.device)
    expect(rooms.at(-1)).toEqual([two.room])
  })

  it('remembers the rooms of removed guests until the phone server was told', async () => {
    const { devices, endings, writes } = setUp()
    const one = await devices.accept({ code: devices.invite('Tom').code, kind: 'ios' })
    const two = await devices.accept({ code: devices.invite('Mia').code, kind: 'android' })
    devices.remove(one.device)
    expect(endings).toEqual([[one.room]])
    devices.removeAll()
    const later = setUp(writes.at(-1)).devices
    expect(later.endedRooms()).toEqual([one.room, two.room])
    later.roomEnded(one.room)
    later.roomEnded('no such room')
    expect(later.endedRooms()).toEqual([two.room])
  })

  it('invites a friend with a code that works once', async () => {
    const { devices, codes } = setUp()
    const invite = devices.invite('  Tom ')
    expect(invite).toMatchObject({ name: 'Tom', expiresAt: 1000 + INVITE_HOURS * 3_600_000 })
    expect(codes.at(-1)).toEqual([{ kind: 'invite', code: invite.code, expiresAt: invite.expiresAt }])
    const result = await devices.accept({ code: invite.code, kind: 'android' })
    expect(result).toMatchObject({ guest: true, owner: 'ana' })
    expect(devices.access(result.device)).toEqual({ key: result.key, guest: true })
    expect(devices.list()).toMatchObject([{ name: 'Tom', kind: 'android', guest: true }])
    expect(devices.invites()).toEqual([])
    expect(codes.at(-1)).toEqual([])
    await expect(devices.accept({ code: invite.code, kind: 'ios' })).rejects.toThrow('no longer works')
  })

  it('lets nobody in with an invite that was cancelled or ran out', async () => {
    const { devices, at } = setUp()
    const cancelled = devices.invite('Tom'), late = devices.invite('Tom')
    expect(late.name).toBe('Tom 2')
    devices.cancelInvite(cancelled.id)
    await expect(devices.accept({ code: cancelled.code, kind: 'ios' })).rejects.toThrow('no longer works')
    at(late.expiresAt)
    await expect(devices.accept({ code: late.code, kind: 'ios' })).rejects.toThrow('no longer works')
    expect(devices.list()).toEqual([])
  })

  it('has room for five guests, counting codes that are still out', async () => {
    const { devices } = setUp()
    const invites = Array.from({ length: MAX_GUESTS }, (_, index) => devices.invite(`Friend ${index}`))
    await devices.accept({ code: invites[0].code, kind: 'ios' })
    expect(() => devices.invite('One more')).toThrow('5 guests')
    devices.cancelInvite(invites[1].id)
    expect(devices.invite('One more').name).toBe('One more')
    expect(() => devices.invite('  ')).toThrow('name')
  })

  it('keeps invites over a restart, and drops those that ran out meanwhile', () => {
    const first = setUp()
    const invite = first.devices.invite('Tom')
    const later = setUp(first.writes.at(-1))
    expect(later.devices.codes()).toEqual([{ kind: 'invite', code: invite.code, expiresAt: invite.expiresAt }])
    const saved = { ...first.writes.at(-1)!, invites: [{ ...invite, expiresAt: 999 }] }
    expect(setUp(saved).devices.invites()).toEqual([])
  })
})
