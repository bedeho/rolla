// What the Mac and a paired phone say to each other when the phone watches the Mac's library.
//
// Pairing: the Mac makes a random secret and shows it in a QR code, as the fragment of the phone
// page's address (a fragment never reaches a server). Both sides derive the signaling room from the
// secret, so the signaling server only ever sees the room's name, never the secret.
//
// Connecting: the phone and the Mac swap a WebRTC offer and answer through the signaling server
// (phone/src/worker.ts). Each signs the DTLS fingerprint in its own description with the secret.
// The other side checks the signature before it connects, so the signaling server, or anyone else
// who learns the room's name, cannot put itself between them. After that, everything travels over
// the encrypted WebRTC connection, directly between the two whenever the networks allow it.
//
// Used by the Mac's hidden host page (phone-host.ts, beside this file) and the phone page
// (phone/src/app.ts), both in browsers, so it uses Web Crypto only.

import { isPlaybackQuality, type PlaybackOptions, type PlaybackQuality } from '../../shared/playback-quality'

/** STUN servers: they only tell each side its public address, and carry no video. */
export const PHONE_ICE_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]
/** How long to wait for network addresses before sending an offer or answer without the rest. */
export const ICE_GATHER_TIMEOUT_MS = 3000
/** The data channel for requests and replies. Each video or picture gets a channel of its own. */
export const RPC_CHANNEL = 'rpc'
/** Bytes per message on a media channel: well under every browser's data channel limit. */
export const MEDIA_CHUNK_BYTES = 16 * 1024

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

/** A new pairing secret: 32 random bytes. */
export function newPairingSecret(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)))
}

export function isPairingSecret(text: unknown): text is string {
  return typeof text === 'string' && /^[A-Za-z0-9_-]{43}$/.test(text)
}

/** The signaling room for a secret: a hash of it, so the server can't work the secret out. */
export async function roomForSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`rolla-phone-room|${secret}`))
  return base64Url(new Uint8Array(digest)).slice(0, 32)
}

/** The phone page's address for a secret, as the QR code holds it. */
export function pairingUrl(phoneUrl: string, secret: string): string {
  return `${phoneUrl.replace(/\/+$/, '')}/#k=${secret}`
}

/** The WebSocket address of a room on the signaling server. */
export function signalUrl(phoneUrl: string, room: string, role: 'mac' | 'phone'): string {
  const base = new URL(phoneUrl)
  base.protocol = base.protocol === 'http:' ? 'ws:' : 'wss:'
  base.pathname = `/signal/${room}`
  base.search = `?role=${role}`
  base.hash = ''
  return base.toString()
}

/** The DTLS certificate fingerprints in a session description, which identify the side that made it. */
export function sdpFingerprints(sdp: string): string {
  const prints = [...sdp.matchAll(/^a=fingerprint:(\S+) (\S+)\s*$/gim)].map(match => `${match[1].toLowerCase()} ${match[2].toUpperCase()}`)
  return [...new Set(prints)].sort().join(',')
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', fromBase64Url(secret) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Proof that whoever made this description holds the pairing secret. */
export async function signDescription(secret: string, role: 'mac' | 'phone', sdp: string): Promise<string> {
  const fingerprints = sdpFingerprints(sdp)
  if (!fingerprints) throw new Error('The connection description has no certificate fingerprint.')
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(`rolla-phone|${role}|${fingerprints}`))
  return base64Url(new Uint8Array(signature))
}

export async function verifyDescription(secret: string, role: 'mac' | 'phone', sdp: string, proof: unknown): Promise<boolean> {
  const fingerprints = sdpFingerprints(sdp)
  if (!fingerprints || typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof)) return false
  return crypto.subtle.verify('HMAC', await hmacKey(secret), fromBase64Url(proof) as BufferSource, encoder.encode(`rolla-phone|${role}|${fingerprints}`))
}

/** Waits until the connection has found its network addresses, or gives up after a few seconds. */
export function iceGatheringDone(connection: RTCPeerConnection, timeoutMs = ICE_GATHER_TIMEOUT_MS): Promise<void> {
  if (connection.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); connection.removeEventListener('icegatheringstatechange', check); resolve() }
    const check = () => { if (connection.iceGatheringState === 'complete') done() }
    const timer = setTimeout(done, timeoutMs)
    connection.addEventListener('icegatheringstatechange', check)
  })
}

/** Messages through the signaling server. The server wraps each one with who it is from or for. */
export type SignalMessage =
  | { type: 'offer'; sdp: string; proof: string }
  | { type: 'answer'; sdp: string; proof: string }
  | { type: 'refused'; reason: string }

/** From the server to a phone: whether the Mac is connected to the room. */
export type ServerNotice = { type: 'mac'; online: boolean } | { type: 'phone-left'; id: string }

/** How the two ended up connected. */
export type PhoneRoute = 'local-network' | 'direct' | 'relay' | 'unknown'

/** Reads the connection's chosen route and round-trip time from WebRTC's statistics. */
export async function connectionRoute(connection: RTCPeerConnection): Promise<{ route: PhoneRoute; rttMs: number | null; local: string | null; remote: string | null; protocol: string | null }> {
  const stats = await connection.getStats()
  let pair: Record<string, unknown> | undefined
  stats.forEach(report => {
    if (report.type === 'transport' && report.selectedCandidatePairId) pair = stats.get(report.selectedCandidatePairId)
  })
  if (!pair) stats.forEach(report => { if (!pair && report.type === 'candidate-pair' && report.state === 'succeeded' && (report.nominated || report.selected)) pair = report })
  if (!pair) return { route: 'unknown', rttMs: null, local: null, remote: null, protocol: null }
  const local = stats.get(String(pair.localCandidateId))
  const remote = stats.get(String(pair.remoteCandidateId))
  const types = [local?.candidateType, remote?.candidateType]
  const rtt = typeof pair.currentRoundTripTime === 'number' ? Math.round(pair.currentRoundTripTime * 1000) : null
  // Crossing the internet through a home router needs a public ("server reflexive") address on at
  // least one side. Browsers hide local addresses, so a phone on the same Wi-Fi often shows up as
  // "peer reflexive" with no address: host and peer-reflexive only, with no public address known
  // (such as a public IPv6 one), means the same network.
  const addresses = [local?.address ?? local?.ip, remote?.address ?? remote?.ip].filter((address): address is string => typeof address === 'string' && address.length > 0)
  const route: PhoneRoute = types.includes('relay') ? 'relay'
    : !types.some(type => type) ? 'unknown'
    : types.includes('srflx') || addresses.some(address => !isPrivateAddress(address) && !address.endsWith('.local')) ? 'direct'
    : 'local-network'
  return { route, rttMs: rtt, local: local?.candidateType ?? null, remote: remote?.candidateType ?? null, protocol: local?.protocol ?? null }
}

/** Whether an address only works inside a home or office network. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase()
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(ip)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  }
  return ip === '::1' || /^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip)
}

// ---------- The library as the phone sees it ----------

export interface PhoneInstructional { id: string; title: string; videoCount: number; durationMs: number; hasCover: boolean; favourite: boolean; watchedMs: number }
export interface PhoneChapter { title: string; startMs: number }
export interface PhoneVideo { id: string; title: string; durationMs: number | null; chapters: PhoneChapter[]; watched: Array<[number, number]> }
export interface PhoneInstructionalDetail { id: string; title: string; videos: PhoneVideo[] }

/** Requests on the rpc channel, and what each returns. */
export interface PhoneRpc {
  library: { params: Record<string, never>; result: { instructionals: PhoneInstructional[]; macName: string } }
  instructional: { params: { id: string }; result: PhoneInstructionalDetail }
  record: { params: { videoId: string; startMs: number; endMs: number }; result: { ok: true } }
  /** The qualities the Mac can send of a video. */
  playback: { params: { videoId: string }; result: PlaybackOptions }
}
export type PhoneRpcMethod = keyof PhoneRpc
export type PhoneRpcRequest = { [M in PhoneRpcMethod]: { id: number; method: M; params: PhoneRpc[M]['params'] } }[PhoneRpcMethod]
export type PhoneRpcReply = { id: number; result: unknown } | { id: number; error: string }

/**
 * What a media channel carries, named in its label. For a video, the Mac first sends a text message
 * "start:<json>" with where the stream really starts and at what quality ({ startMs, quality }): a
 * copied original starts at a keyframe, and a quality this Mac can't make becomes the closest it can.
 * The Mac sends the bytes as binary messages, then a text message: "end" when everything was sent, or "error:<reason>". The phone grants the
 * Mac bytes to send with text messages "credit:<bytes>", so a video can't run far ahead of what
 * the phone has played; closing the channel stops it.
 */
export type MediaRequest = { kind: 'play'; videoId: string; startMs: number; quality?: PlaybackQuality } | { kind: 'cover'; instructionalId: string }
export interface StreamStart { startMs: number; quality: PlaybackQuality }
export const MEDIA_LABEL_PREFIX = 'media:'
export function mediaLabel(request: MediaRequest): string { return `${MEDIA_LABEL_PREFIX}${JSON.stringify(request)}` }
export function parseMediaLabel(label: string): MediaRequest | null {
  if (!label.startsWith(MEDIA_LABEL_PREFIX)) return null
  try {
    const value = JSON.parse(label.slice(MEDIA_LABEL_PREFIX.length)) as Record<string, unknown>
    if (value.kind === 'play' && typeof value.videoId === 'string' && Number.isSafeInteger(value.startMs) && (value.startMs as number) >= 0) {
      if (value.quality !== undefined && !isPlaybackQuality(value.quality)) return null
      return { kind: 'play', videoId: value.videoId, startMs: value.startMs as number, ...(value.quality ? { quality: value.quality } : {}) }
    }
    if (value.kind === 'cover' && typeof value.instructionalId === 'string') return { kind: 'cover', instructionalId: value.instructionalId }
  } catch { /* not a media label */ }
  return null
}

/** The MIME type of what a play channel carries: Rolla's 720p stream (src/main/playback-stream.ts). */
export const PLAYBACK_MIME = 'video/mp4; codecs="avc1.640028, mp4a.40.2"'
