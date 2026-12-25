import { describe, expect, it } from 'vitest'
import { isPrivateAddress, sameNetwork, mediaLabel, parseMediaLabel, sdpFingerprints, signalUrl, signDescription, verifyDescription } from '../src/renderer/src/phone-link'
import { isKey, newKey, roomForSecret } from '../src/shared/phone-pairing'

const sdp = (print: string) => `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=fingerprint:sha-256 ${print}\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n`
const PHONE = 'AA:BB:CC:DD'
const OTHER = '11:22:33:44'

describe('phone pairing', () => {
  it('makes keys, and rooms the server cannot reverse', async () => {
    const secret = newKey()
    expect(isKey(secret)).toBe(true)
    expect(isKey('short')).toBe(false)
    const room = await roomForSecret(secret)
    expect(room).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(room).not.toContain(secret.slice(0, 8))
    expect(await roomForSecret(secret)).toBe(room)
    expect(await roomForSecret(newKey())).not.toBe(room)
    expect(signalUrl('https://phone.example/#k=x', room, 'host')).toBe(`wss://phone.example/signal/${room}?role=host`)
    expect(signalUrl('http://127.0.0.1:8787', room, 'phone')).toBe(`ws://127.0.0.1:8787/signal/${room}?role=phone`)
  })

  it('accepts a description signed with the secret, and nothing else', async () => {
    const secret = newKey()
    const proof = await signDescription(secret, 'phone', sdp(PHONE))
    expect(await verifyDescription(secret, 'phone', sdp(PHONE), proof)).toBe(true)
    // Another certificate (someone in the middle), the other role, another secret, or no proof.
    expect(await verifyDescription(secret, 'phone', sdp(OTHER), proof)).toBe(false)
    expect(await verifyDescription(secret, 'host', sdp(PHONE), proof)).toBe(false)
    expect(await verifyDescription(newKey(), 'phone', sdp(PHONE), proof)).toBe(false)
    expect(await verifyDescription(secret, 'phone', sdp(PHONE), undefined)).toBe(false)
    await expect(signDescription(secret, 'phone', 'v=0\r\n')).rejects.toThrow(/fingerprint/)
  })

  it('reads fingerprints however the description writes them', () => {
    expect(sdpFingerprints(sdp('aa:bb'))).toBe('sha-256 AA:BB')
    expect(sdpFingerprints(`${sdp('aa:bb')}a=fingerprint:SHA-256 AA:BB\r\n`)).toBe('sha-256 AA:BB')
  })
})

describe('phone media requests', () => {
  it('round-trips through a channel label and refuses anything else', () => {
    expect(parseMediaLabel(mediaLabel({ kind: 'play', videoId: 'v1', startMs: 1500 }))).toEqual({ kind: 'play', videoId: 'v1', startMs: 1500 })
    expect(parseMediaLabel(mediaLabel({ kind: 'cover', instructionalId: 'i1' }))).toEqual({ kind: 'cover', instructionalId: 'i1' })
    expect(parseMediaLabel(mediaLabel({ kind: 'still', videoId: 'v1', atMs: 90_000 }))).toEqual({ kind: 'still', videoId: 'v1', atMs: 90_000 })
    expect(parseMediaLabel('media:{"kind":"still","videoId":"v1","atMs":1.5}')).toBeNull()
    for (const request of [{ sheet: 3 }, { atMs: 45_000 }]) expect(parseMediaLabel(mediaLabel({ kind: 'preview', videoId: 'v1', ...request }))).toEqual({ kind: 'preview', videoId: 'v1', ...request })
    expect(parseMediaLabel('media:{"kind":"preview","videoId":"v1","sheet":-1}')).toBeNull()
    expect(parseMediaLabel('media:{"kind":"preview","videoId":"v1"}')).toBeNull()
    expect(parseMediaLabel('media:{"kind":"play","videoId":"v1","startMs":-1}')).toBeNull()
    expect(parseMediaLabel('media:{"kind":"file","path":"/etc/passwd"}')).toBeNull()
    expect(parseMediaLabel('media:not json')).toBeNull()
    expect(parseMediaLabel('rpc')).toBeNull()
  })
})

describe('same network', () => {
  it('counts public IPv6 addresses that share a /64 as one home network', () => {
    expect(sameNetwork('2a02:fe1:408f:4000:1c2d:3e4f:5a6b:7c8d', '2a02:fe1:408f:4000::9')).toBe(true)
    expect(sameNetwork('[2a02:0fe1:408f:4000::1]', '2a02:fe1:408f:4000:ffff::2')).toBe(true)
    expect(sameNetwork('2a02:fe1:408f:4000::1', '2a02:fe1:408f:4001::1')).toBe(false)
    expect(sameNetwork('2a02:fe1:408f:4000::1', '2a01:79c:cebd::1')).toBe(false)
  })

  it('counts one address, or two private IPv4 addresses, as one network', () => {
    expect(sameNetwork('84.208.12.3', '84.208.12.3')).toBe(true)
    expect(sameNetwork('192.168.1.20', '192.168.1.31')).toBe(true)
    expect(sameNetwork('84.208.12.3', '46.15.20.1')).toBe(false)
    expect(sameNetwork('192.168.1.20', '46.15.20.1')).toBe(false)
    expect(sameNetwork('192.168.1.20', 'fe80::1')).toBe(false)
  })
})

describe('private addresses', () => {
  it('tells home-network addresses from public ones', () => {
    for (const address of ['192.168.1.20', '10.0.0.5', '172.20.1.1', '169.254.3.4', 'fd12:3456::1', 'fe80::1', '::1']) expect(isPrivateAddress(address)).toBe(true)
    for (const address of ['84.208.12.3', '172.32.0.1', '2a01:79c:cebd::1', '100.71.98.4']) expect(isPrivateAddress(address)).toBe(false)
  })
})
