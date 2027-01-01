import { afterEach, describe, expect, it, vi } from 'vitest'
import { PhoneDevices, readSavedPhones, type SavedPhones } from '../src/main/phone-devices'
import {
  appPairingLink, CODE_HOURS, commitmentTo, formatPairingCode, isKey, isPairingResult, libraryId, matchingNumber, MAX_DEVICES, newKey, newPairingCode, pairingLink,
  phoneName, readCodeOffer, readPairing, readPairingCode, readPairingLink, roomForCode, roomForSecret, serverOrigin,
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

describe('what a code opens', () => {
  it('is checked, as it comes from the other side', () => {
    const offer = { kind: 'device', computer: 'Studio', instructionals: 3, covers: ['a', 'b'], shares: false }
    expect(readCodeOffer(offer)).toEqual(offer)
    expect(readCodeOffer({ ...offer, covers: ['a', 5, 'b', 'c', 'd'], shares: undefined })).toEqual({ ...offer, covers: ['a', 'b', 'c'], shares: true })
    for (const wrong of [null, 'device', {}, { ...offer, kind: 'other' }, { ...offer, computer: 1 }, { ...offer, instructionals: '3' }]) expect(readCodeOffer(wrong)).toBeNull()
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
    const hungUp: string[] = []
    const codes: PhoneHostCode[][] = []
    const ended: string[] = []
    const rooms: string[][] = []
    const sessionsEnded: string[][] = []
    const endings: string[][] = []
    /** Sign-ins that ended without this computer. */
    const elsewhere: string[] = []
    let now = 1000, offline = false
    const devices = new PhoneDevices(phones, {
      phoneUrl: SERVER, hostName: () => 'Studio', save: value => writes.push(structuredClone(value)), onChange: () => undefined, onCodes: value => codes.push(value), onHangUp: device => hungUp.push(device),
      endSession: async session => { if (offline) throw new Error('offline'); ended.push(session) }, now: () => now,
      onDeviceRooms: value => rooms.push(value), onEnded: value => sessionsEnded.push(value), onEndedRooms: value => endings.push(value),
      endedAmong: async sessions => { if (offline) throw new Error('offline'); return sessions.filter(session => elsewhere.includes(session)) },
    })
    open.push(devices)
    /** Adds a device and has a phone use its code. */
    const connect = (name = 'iPhone', { shares = true, older = false } = {}) => devices.accept({ code: devices.addDevice({ name, shares }).code, kind: 'ios', older })
    return { devices, writes, hungUp, codes, ended, rooms, sessionsEnded, endings, elsewhere, connect, at: (time: number) => { now = time }, goOffline: (value: boolean) => { offline = value } }
  }
  const SESSION = 'a'.repeat(64)
  const signIn = { name: 'iPhone', kind: 'ios', session: SESSION, device: null }

  it('adds a device with a code that works once', async () => {
    const { devices, writes, codes } = setUp()
    const pending = devices.addDevice({ name: '  Gym phone ', shares: false })
    expect(pending).toMatchObject({ name: 'Gym phone', shares: false, expiresAt: 1000 + CODE_HOURS * 3_600_000 })
    const { code, token } = codes.at(-1)![0]
    expect(readPairingLink(pending.link)).toEqual({ kind: 'pair', server: SERVER, code, token })
    expect(pending.code).toBe(code)
    const result = await devices.accept({ code, kind: 'android', older: false })
    expect(isPairingResult(result)).toBe(true)
    // It is the device it was added as, by the same id.
    expect(result).toMatchObject({ device: pending.id, hostName: 'Studio', shares: false })
    expect(result.key).not.toBe(devices.secret())
    expect(devices.access(result.device)).toEqual({ key: result.key, shares: false })
    expect(devices.list()).toMatchObject([{ id: pending.id, name: 'Gym phone', kind: 'android', shares: false, canKeepOwn: true, unseen: false }])
    expect(devices.pending()).toEqual([])
    expect(codes.at(-1)).toEqual([])
    // The list for Rolla's window has no keys, the settings do, and they read back the same.
    expect(JSON.stringify(devices.list())).not.toContain(result.key)
    expect(readSavedPhones(writes.at(-1)).devices[0]).toMatchObject({ key: result.key, shares: false, room: result.room })
    await expect(devices.accept({ code, kind: 'ios', older: false })).rejects.toThrow('no longer works')
  })

  it('lets nobody in with a code that was cancelled or ran out', async () => {
    const { devices, at } = setUp()
    const cancelled = devices.addDevice({ name: 'Phone', shares: true }), late = devices.addDevice({ name: 'Phone', shares: true })
    expect(late.name).toBe('Phone 2')
    devices.remove(cancelled.id)
    expect(devices.pending().map(item => item.id)).toEqual([late.id])
    await expect(devices.accept({ code: cancelled.code, kind: 'ios', older: false })).rejects.toThrow('no longer works')
    at(late.expiresAt)
    await expect(devices.accept({ code: late.code, kind: 'ios', older: false })).rejects.toThrow('no longer works')
    expect(devices.list()).toEqual([])
  })

  it('keeps codes over a restart, and drops those that ran out meanwhile', () => {
    const first = setUp()
    const pending = first.devices.addDevice({ name: 'Phone', shares: false })
    expect(setUp(first.writes.at(-1)).devices.pending()).toEqual([pending])
    const saved = first.writes.at(-1)!
    expect(setUp({ ...saved, pending: [{ ...saved.pending[0], expiresAt: 999 }] }).devices.pending()).toEqual([])
  })

  it('wants a name, and has room for so many', async () => {
    const { devices, connect } = setUp()
    expect(() => devices.addDevice({ name: '  ' })).toThrow('name')
    for (let number = 1; number < MAX_DEVICES; number++) devices.addDevice({ name: 'Phone', shares: true })
    await connect()
    expect(() => devices.addDevice({ name: 'One more' })).toThrow(`${MAX_DEVICES} devices`)
    // One that signs in isn't kept out.
    await expect(devices.signedIn(signIn)).resolves.toBeTruthy()
    devices.remove(devices.pending()[0].id)
    devices.remove(devices.pending()[0].id)
    expect(devices.addDevice({ name: 'One more' }).name).toBe('One more')
  })

  it('changes what a device will be before it connects', async () => {
    const { devices, hungUp } = setUp()
    const { id, code } = devices.addDevice({ name: 'Phone', shares: true })
    devices.edit(id, { name: 'Gym phone', shares: false })
    expect(devices.pending()).toMatchObject([{ id, code, name: 'Gym phone', shares: false }])
    expect(await devices.accept({ code, kind: 'ios', older: false })).toMatchObject({ shares: false })
    expect(hungUp).toEqual([])
  })

  it('turns sharing progress on and off, and has the phone connect again to hear of it', async () => {
    const { devices, hungUp, writes, connect } = setUp()
    const { device, key } = await connect('iPhone')
    await connect('Other')
    devices.edit(device, { name: 'iPhone', shares: false })
    expect(devices.access(device)).toEqual({ key, shares: false })
    expect(readSavedPhones(writes.at(-1)).devices[0].shares).toBe(false)
    expect(hungUp).toEqual([device])
    devices.edit(device, { name: 'Ana’s iPhone', shares: true })
    expect(devices.access(device)).toEqual({ key, shares: true })
    expect(hungUp).toEqual([device, device])
    // A name alone interrupts nothing, and its own name isn't taken.
    devices.edit(device, { name: 'Ana’s iPhone', shares: true })
    devices.edit(device, { name: 'Other', shares: true })
    expect(devices.list().find(item => item.id === device)?.name).toBe('Other 2')
    expect(hungUp).toHaveLength(2)
    expect(() => devices.edit(device, { name: '', shares: true })).toThrow('name')
    expect(() => devices.edit('nobody-here', { name: 'X' })).toThrow('no longer in the list')
  })

  it('lets in an app from before codes were for one device each, if it is to share progress', async () => {
    const { devices, rooms, connect } = setUp()
    const pending = devices.addDevice({ name: 'Gym phone', shares: false })
    await expect(devices.accept({ code: pending.code, kind: 'ios', older: true })).rejects.toThrow('Update the Rolla app')
    // The code still works, as for the same phone once it is updated.
    await expect(devices.accept({ code: pending.code, kind: 'ios', older: false })).resolves.toBeTruthy()
    rooms.length = 0
    const old = await connect('iPhone', { older: true })
    // It knows the library by its room alone, which has to be the one the account's room names too.
    expect(old.room).toBe(await roomForSecret(devices.secret()))
    expect(rooms).toEqual([])
    // It can't keep its own progress until the app is a newer one, which the phone says as it connects.
    expect(() => devices.edit(old.device, { name: 'iPhone', shares: false })).toThrow('Update the Rolla app')
    devices.heardApp(old.device, 2)
    expect(devices.list().find(item => item.id === old.device)).toMatchObject({ canKeepOwn: false })
    devices.heardApp(old.device, 3)
    devices.edit(old.device, { name: 'iPhone', shares: false })
    expect(devices.access(old.device)).toMatchObject({ shares: false })
  })

  it('takes over the phones of an older Rolla, which all shared progress', () => {
    const device = { id: 'device-0000000001', key: newKey(), kind: 'ios', name: 'iPhone', pairedAt: 5, lastSeenAt: 6 }
    const { devices } = setUp({ enabled: true, secret: newKey(), sharedLink: false, devices: [device] })
    expect(devices.list()).toEqual([{ id: device.id, kind: 'ios', name: 'iPhone', pairedAt: 5, lastSeenAt: 6, shares: true, canKeepOwn: false, unseen: false }])
    expect(devices.deviceRooms()).toEqual([])
  })

  it('removes one device and leaves the others, and unpairs them all with a new room', async () => {
    const { devices, hungUp, connect, at } = setUp()
    const one = await connect()
    at(2000)
    const two = await connect()
    expect(devices.list().map(device => device.name)).toEqual(['iPhone 2', 'iPhone'])
    devices.remove(one.device)
    expect(hungUp).toEqual([one.device])
    expect(devices.access(one.device)).toBeNull()
    expect(devices.access(two.device)?.key).toBe(two.key)
    devices.addDevice({ name: 'Another', shares: true })
    const secret = devices.secret()
    devices.removeAll()
    expect(devices.list()).toEqual([])
    expect(devices.pending()).toEqual([])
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
    const { devices, connect } = setUp()
    const { device } = await connect('Gym phone', { shares: false })
    expect(devices.access(device)).toMatchObject({ shares: false })
    for (const other of [[device], { id: device }, '', undefined, 0, true, `${device} `]) expect(devices.access(other), JSON.stringify(other)).toBeNull()
    // Nobody in particular is let in only where phones still share an older Rolla's link, until they are unpaired.
    expect(devices.access(null)).toBeNull()
    const secret = newKey()
    const old = setUp({ enabled: true, secret })
    expect(old.devices.access(null)).toEqual({ key: secret, shares: true })
    old.devices.removeAll()
    expect(old.devices.access(null)).toBeNull()
  })

  it('lets in a phone that signed in to the account, and says so until the person has seen it', async () => {
    const { devices, writes } = setUp()
    const result = await devices.signedIn({ ...signIn, name: 'Ana’s iPhone' })
    expect(isPairingResult(result)).toBe(true)
    expect(result).toMatchObject({ shares: true })
    expect(devices.list()).toMatchObject([{ name: 'Ana’s iPhone', shares: true, unseen: true }])
    // Still to be seen after a restart. The window isn't told the sign-in.
    expect(readSavedPhones(writes.at(-1)).devices[0]).toMatchObject({ unseen: true, session: SESSION })
    expect(JSON.stringify(devices.list())).not.toContain(SESSION)
    devices.noticed(result.device)
    expect(devices.list()).toMatchObject([{ unseen: false }])
    // The same sign-in once more, after the phone lost its key, is the same phone.
    const again = await devices.signedIn({ ...signIn, name: 'Ana’s iPhone' })
    expect(devices.list()).toMatchObject([{ id: again.device, name: 'Ana’s iPhone' }])
    expect(devices.access(result.device)).toBeNull()
  })

  it('ends the sign-in of a phone that is removed, and doesn’t let it back in with it', async () => {
    const { devices, ended, writes, goOffline } = setUp()
    const one = await devices.signedIn(signIn)
    goOffline(true)
    devices.remove(one.device)
    await vi.waitFor(() => expect(readSavedPhones(writes.at(-1)).toEnd).toEqual([SESSION]))
    await expect(devices.signedIn(signIn)).rejects.toThrow('removed')
    // The server was out of reach: it is asked again later, and then no more.
    goOffline(false)
    await devices.endOldSessions()
    await devices.endOldSessions()
    expect(ended).toEqual([SESSION])
    await expect(devices.signedIn(signIn)).rejects.toThrow('removed')
    // One that signed out by itself may sign in again.
    const other = { ...signIn, session: 'b'.repeat(64) }
    const two = await devices.signedIn(other)
    devices.remove(two.device, true)
    expect(ended).toEqual([SESSION])
    await expect(devices.signedIn(other)).resolves.toBeTruthy()
  })

  it('learns the sign-in of a phone that came with a code first, so that removing it is final too', async () => {
    const { devices, ended, sessionsEnded, connect } = setUp()
    const came = await connect()
    expect(await devices.signedIn({ ...signIn, device: came.device, proved: true })).toEqual(came)
    // The person let it in themselves: there is nothing new to see.
    expect(devices.list()).toMatchObject([{ id: came.device, unseen: false }])
    devices.remove(came.device)
    await vi.waitFor(() => expect(ended).toEqual([SESSION]))
    expect(sessionsEnded).toEqual([[SESSION]])
    await expect(devices.signedIn({ ...signIn, device: came.device })).rejects.toThrow('removed')
    expect(devices.list()).toEqual([])
  })

  it('leaves a device as the person set it when it signs in', async () => {
    const { devices, connect } = setUp()
    const came = await connect('Gym phone', { shares: false })
    expect(await devices.signedIn({ ...signIn, device: came.device, proved: true })).toMatchObject({ device: came.device, room: came.room, shares: false })
    expect(devices.list()).toMatchObject([{ name: 'Gym phone', shares: false }])
  })

  it('doesn’t let a removed phone back in because it signed in while this computer was away', async () => {
    const { devices, ended, writes, connect } = setUp()
    const came = await connect()
    devices.remove(came.device)
    // Its key is gone, so it can prove nothing, but it says which phone it is. Also after a restart.
    const later = setUp(writes.at(-1))
    await expect(later.devices.signedIn({ ...signIn, device: came.device, proved: false })).rejects.toThrow('removed')
    await vi.waitFor(() => expect(later.ended).toEqual([SESSION]))
    expect(later.devices.list()).toEqual([])
    expect(ended).toEqual([])
  })

  it('lets in as new a phone it forgot for another reason, and believes none that only says which it is', async () => {
    const { devices, connect } = setUp()
    const came = await connect()
    const liar = await devices.signedIn({ ...signIn, device: came.device, proved: false })
    expect(liar.device).not.toBe(came.device)
    devices.remove(liar.device, true)
    await expect(devices.signedIn({ ...signIn, session: 'b'.repeat(64), device: liar.device, proved: false })).resolves.toBeTruthy()
  })

  it('takes the place of the phone with the same sign-in when a code let it in again', async () => {
    const { devices, connect } = setUp()
    const first = await devices.signedIn(signIn)
    const second = await connect()
    await devices.signedIn({ ...signIn, device: second.device, proved: true })
    expect(devices.access(first.device)).toBeNull()
    expect(devices.list().map(device => device.id)).toEqual([second.device])
  })

  it('lets go of phones whose sign-in ended elsewhere, and of no other', async () => {
    const { devices, ended, elsewhere, goOffline, connect } = setUp()
    const one = await devices.signedIn(signIn)
    const two = await devices.signedIn({ ...signIn, name: 'Pixel', kind: 'android', session: 'b'.repeat(64) })
    const three = await connect('Gym phone')
    elsewhere.push(SESSION)
    goOffline(true)
    expect(await devices.dropSignedOut()).toBe(false)
    expect(devices.list()).toHaveLength(3)
    goOffline(false)
    expect(await devices.dropSignedOut()).toBe(true)
    expect(devices.access(one.device)).toBeNull()
    expect(devices.list().map(device => device.id).sort()).toEqual([two.device, three.device].sort())
    // It had ended already.
    expect(ended).toEqual([])
  })

  it('waits for each device that came with a code in a room of its own, until it is removed', async () => {
    const { devices, rooms, writes, connect } = setUp()
    const one = await connect('One'), two = await connect('Two', { shares: false })
    for (const { room } of [one, two]) expect(isRoom(room)).toBe(true)
    // Neither is told where the others meet the computer.
    const shared = await roomForSecret(devices.secret())
    expect(new Set([one.room, two.room, shared]).size).toBe(3)
    // All know the library by the same name, which is no room, and which a phone in the account's room works out.
    for (const { library } of [one, two, await devices.signedIn(signIn)]) expect(library).toBe(await libraryId(shared))
    expect([one.room, two.room, shared]).not.toContain(one.library)
    expect(isPairingResult({ ...one, library: 'no name' })).toBe(false)
    expect(setUp(writes.at(-1)).devices.deviceRooms()).toEqual([one.room, two.room])
    devices.remove(one.device)
    expect(rooms.at(-1)).toEqual([two.room])
  })

  it('remembers the rooms of removed devices until the phone server was told', async () => {
    const { devices, endings, writes, connect } = setUp()
    const one = await connect('One'), two = await connect('Two')
    devices.remove(one.device)
    expect(endings).toEqual([[one.room]])
    devices.removeAll()
    const later = setUp(writes.at(-1)).devices
    expect(later.endedRooms()).toEqual([one.room, two.room])
    later.roomEnded(one.room)
    later.roomEnded('no such room')
    expect(later.endedRooms()).toEqual([two.room])
  })
})
