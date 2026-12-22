// Pairing a phone with the computer running Rolla. Each phone is paired once and gets a key of its
// own, so there is no address to lose and one phone can be removed without touching the others.
//
// While its Phone dialog shows a code, the computer also waits in a pairing room, named after a hash
// of that code. A phone gets there in one of two ways:
//
// - Scanning the QR code, which holds the code and a token of 32 random bytes. The phone signs its
//   connection with the token, which only someone who saw the screen can do, so the computer pairs
//   it at once.
// - Typing the code. A code short enough to type is also short enough for the phone server to work
//   out, so it proves nothing by itself. Both screens therefore show a six-digit number made from both
//   ends' certificates, and the person confirms on the computer that they match. Someone between
//   the two has a certificate of their own on each side, so the numbers differ. Each side commits
//   to its part before it sees the other's (the phone sends a hash first), so nobody can keep
//   trying until the numbers happen to agree: one try, one chance in a million.
//
// Either way the computer then sends the phone its key and the computer's room over the encrypted
// connection, never through the server. Used by Rolla's main process, its hidden phone page, the
// phone page and the phone app, so it uses Web Crypto only.

/**
 * The version of what the two sides say to each other. The app, the phone page and Rolla on the
 * computer are updated apart, so each says its version ("hello") and copes with the other's.
 * 1: Rolla 0.3.6 and older, which don't know "hello". 2: pairing by code, a key for each phone.
 */
export const PHONE_PROTOCOL = 2
/** The oldest phone this Rolla can serve. Raise it only for a change an older phone can't live with. */
export const OLDEST_PHONE_PROTOCOL = 1

/** Which Rolla a paired phone uses: the app on an iPhone or Android phone, or the page in a browser. */
export type PhoneKind = 'ios' | 'android' | 'web'
export const PHONE_KINDS: readonly PhoneKind[] = ['ios', 'android', 'web']
export const isPhoneKind = (value: unknown): value is PhoneKind => (PHONE_KINDS as readonly unknown[]).includes(value)

/** How long a code works. */
export const PAIRING_MINUTES = 10
/** Digits and capitals without the ones easily mistaken for another: 0 O, 1 I L, U. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CODE_LENGTH = 8

const encoder = new TextEncoder()

export function base64Url(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(text: string): Uint8Array {
  const plain = atob(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '='))
  return Uint8Array.from(plain, char => char.charCodeAt(0))
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
}

/** 32 random bytes: a phone's key, a QR code's token, or one side's part of the matching number. */
export function newKey(): string { return base64Url(crypto.getRandomValues(new Uint8Array(32))) }
export function isKey(text: unknown): text is string { return typeof text === 'string' && /^[A-Za-z0-9_-]{43}$/.test(text) }

const ROOM = /^[A-Za-z0-9_-]{32}$/
const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/
export const isDeviceId = (value: unknown): value is string => typeof value === 'string' && DEVICE_ID.test(value)

// ---------- The code ----------

export function newPairingCode(): string {
  let code = ''
  // Bytes past the last whole multiple of the alphabet are thrown away, so every letter is as likely.
  const limit = 256 - (256 % CODE_ALPHABET.length)
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) if (byte < limit && code.length < CODE_LENGTH) code += CODE_ALPHABET[byte % CODE_ALPHABET.length]
  }
  return code
}

/** A code as someone typed it, however they spaced it or cased it, or null if it can't be one. */
export function readPairingCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s\-–—.]/g, '')
  return code.length === CODE_LENGTH && [...code].every(char => CODE_ALPHABET.includes(char)) ? code : null
}

/** As it is shown: ABCD-EFGH. */
export const formatPairingCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`

/** The room the computer waits in for its paired phones: a hash of its secret, so the server can't work the secret out. */
export async function roomForSecret(secret: string): Promise<string> {
  return base64Url(await sha256(`rolla-phone-room|${secret}`)).slice(0, 32)
}

/** The room the computer waits in for a phone with this code. */
export async function roomForCode(code: string): Promise<string> {
  return base64Url(await sha256(`rolla-phone-pairing|${code}`)).slice(0, 32)
}

// ---------- The matching number ----------

/** What the phone sends of its part before it sees the computer's. */
export async function commitmentTo(nonce: string): Promise<string> { return base64Url(await sha256(`rolla-phone-commit|${nonce}`)) }

/** The six digits both screens show. The fingerprints are those of the two ends' certificates (sdpFingerprints). */
export async function matchingNumber(ends: { phone: string; computer: string }, nonces: { phone: string; computer: string }): Promise<string> {
  const digest = await sha256(['rolla-phone-match', ends.phone, ends.computer, nonces.phone, nonces.computer].join('|'))
  return String(new DataView(digest.buffer).getUint32(0) % 1_000_000).padStart(6, '0')
}

export const formatMatchingNumber = (number: string): string => `${number.slice(0, 3)} ${number.slice(3)}`

// ---------- What a phone keeps ----------

/** How a phone reaches its computer again. device null: paired through a link made by Rolla 0.3.6 or older, which every such phone shares. */
export interface PhonePairing { server: string; room: string; device: string | null; key: string }

/** What the computer sends a phone it has paired. */
export interface PairingResult { room: string; device: string; key: string; hostName: string }

export function isPairingResult(value: unknown): value is PairingResult {
  const result = value as Partial<PairingResult> | null
  return typeof result === 'object' && result !== null && typeof result.room === 'string' && ROOM.test(result.room) && isDeviceId(result.device) && isKey(result.key) && typeof result.hostName === 'string'
}

/** A saved pairing, checked, or null. */
export function readPairing(value: unknown): PhonePairing | null {
  const saved = value as Partial<PhonePairing> | null
  if (typeof saved !== 'object' || saved === null) return null
  if (typeof saved.server !== 'string' || !serverOrigin(saved.server) || typeof saved.room !== 'string' || !ROOM.test(saved.room) || !isKey(saved.key)) return null
  if (saved.device !== null && !isDeviceId(saved.device)) return null
  return { server: saved.server, room: saved.room, device: saved.device, key: saved.key }
}

/** A pairing as the phone page keeps it in its address, whose fragment never reaches a server. */
export const pairingFragment = (pairing: PhonePairing): string => (pairing.device ? `#d=${pairing.device}.${pairing.key}.${pairing.room}` : `#k=${pairing.key}`)

// ---------- Links ----------

/** What a QR code or link asks for: pairing by code (and token), or an older Rolla's shared link. */
export type PairingLink =
  | { kind: 'pair'; server: string; code: string; token: string | null }
  | { kind: 'shared'; server: string; secret: string }
  | { kind: 'device'; server: string; device: string; key: string; room: string }

/** A phone server's address, or null: https, or http on this computer or a home network. */
export function serverOrigin(text: string): string | null {
  let url: URL
  try { url = new URL(text) } catch { return null }
  if (url.protocol === 'https:') return url.origin
  const local = url.hostname === 'localhost' || url.hostname.endsWith('.local') || /^(127|10)\.\d+\.\d+\.\d+$/.test(url.hostname) || /^192\.168\.\d+\.\d+$/.test(url.hostname) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(url.hostname)
  return url.protocol === 'http:' && local ? url.origin : null
}

/** What the QR code holds: opened by a phone's camera it is the phone page, and the app reads it itself. */
export const pairingLink = (phoneUrl: string, code: string, token: string): string => `${phoneUrl.replace(/\/+$/, '')}/#pair=${code}.${token}`
/** The same, for the phone page to hand over to the app on that phone. */
export const appPairingLink = (server: string, code: string, token: string): string => `rolla://pair?server=${encodeURIComponent(server)}#pair=${code}.${token}`

export function readPairingLink(text: string): PairingLink | null {
  let url: URL
  try { url = new URL(text.trim()) } catch { return null }
  const server = url.protocol === 'rolla:' ? serverOrigin(url.searchParams.get('server') ?? '') : serverOrigin(url.origin)
  if (!server) return null
  const fragment = new URLSearchParams(url.hash.slice(1))
  const pair = fragment.get('pair')
  if (pair) {
    const [typed, token] = pair.split('.')
    const code = readPairingCode(typed)
    return code && (token === undefined || isKey(token)) ? { kind: 'pair', server, code, token: token ?? null } : null
  }
  const device = fragment.get('d')
  if (device) {
    const [id, key, room] = device.split('.')
    return isDeviceId(id) && isKey(key) && ROOM.test(room ?? '') ? { kind: 'device', server, device: id, key, room } : null
  }
  const secret = fragment.get('k')
  return isKey(secret) ? { kind: 'shared', server, secret } : null
}

/** A phone's name as the computer lists it: what the phone says, cleaned, or what kind it is. */
export function phoneName(name: unknown, kind: PhoneKind, taken: readonly string[]): string {
  // eslint-disable-next-line no-control-regex
  const said = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) : ''
  const base = said || { ios: 'iPhone', android: 'Android phone', web: 'Phone browser' }[kind]
  if (!taken.includes(base)) return base
  for (let number = 2; ; number++) if (!taken.includes(`${base} ${number}`)) return `${base} ${number}`
}
