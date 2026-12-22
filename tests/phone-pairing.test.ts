import { afterEach, describe, expect, it, vi } from 'vitest'
import { PhoneDevices, readSavedPhones, type SavedPhones } from '../src/main/phone-devices'
import {
  appPairingLink, commitmentTo, formatPairingCode, isKey, isPairingResult, matchingNumber, newKey, newPairingCode, PAIRING_MINUTES, pairingFragment, pairingLink,
  phoneName, readPairing, readPairingCode, readPairingLink, roomForCode, roomForSecret, serverOrigin,
} from '../src/shared/phone-pairing'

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
  it('reads the QR code, the app’s own link, and links from older versions', async () => {
    const token = newKey(), secret = newKey()
    expect(readPairingLink(pairingLink(`${SERVER}/`, 'ABCDEFGH', token))).toEqual({ kind: 'pair', server: SERVER, code: 'ABCDEFGH', token })
    expect(readPairingLink(appPairingLink(SERVER, 'ABCDEFGH', token))).toEqual({ kind: 'pair', server: SERVER, code: 'ABCDEFGH', token })
    expect(readPairingLink(`${SERVER}/#k=${secret}`)).toEqual({ kind: 'shared', server: SERVER, secret })
    const room = await roomForSecret(secret)
    const pairing = { server: SERVER, room, device: 'device-1', key: token }
    expect(readPairingLink(SERVER + '/' + pairingFragment(pairing))).toEqual({ kind: 'device', server: SERVER, device: 'device-1', key: token, room })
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
    expect(phoneName('x'.repeat(200), 'web', [])).toHaveLength(40)
  })
})

describe('paired phones', () => {
  const open: PhoneDevices[] = []
  afterEach(() => { open.splice(0).forEach(devices => devices.stopPairing()); vi.useRealTimers() })
  function setUp(saved: unknown = undefined) {
    const phones = readSavedPhones(saved)
    const writes: SavedPhones[] = []
    const removed: Array<string | null> = []
    let now = 1000
    const devices = new PhoneDevices(phones, {
      phoneUrl: SERVER, hostName: () => 'Studio', save: value => writes.push(structuredClone(value)), onChange: () => undefined, onPairing: () => undefined, onRemoved: device => removed.push(device), now: () => now,
    })
    open.push(devices)
    return { devices, writes, removed, at: (time: number) => { now = time } }
  }

  it('pairs a phone that scanned the code, with a key of its own, once', async () => {
    const { devices, writes } = setUp()
    devices.startPairing()
    const result = await devices.pair({ name: 'iPhone', kind: 'ios', number: null })
    expect(isPairingResult(result)).toBe(true)
    expect(result).toMatchObject({ hostName: 'Studio', room: await roomForSecret(devices.secret()) })
    expect(result.key).not.toBe(devices.secret())
    expect(devices.keyOf(result.device)).toBe(result.key)
    expect(devices.paired()).toMatchObject({ name: 'iPhone', kind: 'ios' })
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
    expect(devices.keyOf(one.device)).toBeNull()
    expect(devices.keyOf(two.device)).toBe(two.key)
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
})
