// What the computer running Rolla (the host) and a paired phone say to each other when the phone
// watches the computer's library.
//
// Pairing gives each phone a key of its own (src/shared/phone-pairing.ts). Phones paired with Rolla
// 0.3.6 or older share one secret instead, which the QR code held then and still works. The host
// waits in a signaling room named after a hash of that shared secret, so the signaling server only
// ever sees the room's name, never a secret or a key.
//
// Connecting: the phone and the host swap a WebRTC offer and answer through the signaling server
// (phone/src/worker.ts). Each signs the DTLS fingerprint in its own description with the phone's key.
// The other side checks the signature before it connects, so the signaling server, or anyone else
// who learns the room's name, cannot put itself between them. After that, everything travels over
// the encrypted WebRTC connection, directly between the two whenever the networks allow it.
//
// Used by the host's hidden page (phone-host.ts, beside this file), and by the phone page and the
// phone app (phone/src/app.ts), all in browsers, so it uses Web Crypto only.

import { isPlaybackQuality, type PlaybackOptions, type PlaybackQuality } from '../../shared/playback-quality'
import type { LabelKind } from '../../shared/labels'
import type { ResumePlace } from '../../shared/types'
import { readPreviewRequest, type PreviewRequest } from '../../shared/timeline-preview'
import { networkOf, sdpCandidates, type HostPlatform } from '../../shared/phone-outcome'
import { base64Url, fromBase64Url, type CodeOffer, type PairingResult, type PhoneKind } from '../../shared/phone-pairing'
import type { HostNotice } from '../../shared/phone-signal'
import type { WatchQuizMode, WatchQuizResult, WatchQuizResults, WatchQuizSetting, WatchQuizVideo } from '../../shared/watch-quiz'

/** STUN servers: they only tell each side its public address, and carry no video. */
export const PHONE_ICE_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]
/** How long to wait for network addresses before sending an offer or answer without the rest. */
export const ICE_GATHER_TIMEOUT_MS = 3000
/** The data channel for requests and replies. Each video or picture gets a channel of its own. */
export const RPC_CHANNEL = 'rpc'
/** Bytes per message on a media channel: well under every browser's data channel limit. */
export const MEDIA_CHUNK_BYTES = 16 * 1024

const encoder = new TextEncoder()

/** The WebSocket address of a room on the signaling server. */
export function signalUrl(phoneUrl: string, room: string, role: 'host' | 'phone'): string {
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
export async function signDescription(secret: string, role: 'host' | 'phone', sdp: string): Promise<string> {
  const fingerprints = sdpFingerprints(sdp)
  if (!fingerprints) throw new Error('The connection description has no certificate fingerprint.')
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(`rolla-phone|${role}|${fingerprints}`))
  return base64Url(new Uint8Array(signature))
}

export async function verifyDescription(secret: string, role: 'host' | 'phone', sdp: string, proof: unknown): Promise<boolean> {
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
  /** device: the phone's id, once it has a key of its own. proof: null from a phone pairing by a typed code, which has nothing to sign with yet. */
  | { type: 'offer'; sdp: string; proof: string | null; device?: string }
  /** platform: the kind of computer answering, so the phone can give advice that fits it. */
  | { type: 'answer'; sdp: string; proof: string | null; platform?: HostPlatform }
  | { type: 'refused'; reason: string }

/** From the server: to a phone, whether the host is in the room; to the host, that a phone left, or that it needs a Rolla account before any phone can reach it. */
export type ServerNotice = HostNotice | { type: 'phone-left'; id: string } | { type: 'needs-account' }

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
  // "peer reflexive" with no address: host and peer-reflexive only, with no public address known,
  // means the same network. So do two addresses of one network, such as public IPv6 addresses that
  // share their first 64 bits, which many home networks hand out. A browser hides its own address,
  // though, so also: both sides behind one public IPv4 address (what STUN told each) means one router.
  const [here, there] = [local?.address ?? local?.ip, remote?.address ?? remote?.ip].map(address => typeof address === 'string' && address.length > 0 ? address : null)
  const route: PhoneRoute = types.includes('relay') ? 'relay'
    : !types.some(type => type) ? 'unknown'
    : (here && there && sameNetwork(here, there)) || behindOneRouter(connection) ? 'local-network'
    : types.includes('srflx') || [here, there].some(address => address && !isPrivateAddress(address) && !address.endsWith('.local')) ? 'direct'
    : 'local-network'
  return { route, rttMs: rtt, local: local?.candidateType ?? null, remote: remote?.candidateType ?? null, protocol: local?.protocol ?? null }
}

/** Whether both sides of a connection found the same public address: they share a router. */
function behindOneRouter(connection: RTCPeerConnection): boolean {
  const ours = networkOf(sdpCandidates(connection.localDescription?.sdp ?? '')).publicAddresses
  const theirs = networkOf(sdpCandidates(connection.remoteDescription?.sdp ?? '')).publicAddresses
  return ours.some(address => theirs.includes(address))
}

/**
 * Whether two addresses that reached each other are on one network: the same address (one router,
 * or one machine), two private IPv4 addresses, or IPv6 addresses in the same /64.
 */
export function sameNetwork(a: string, b: string): boolean {
  const [x, y] = [a, b].map(address => address.replace(/^\[|\]$/g, '').toLowerCase())
  if (x === y) return true
  if (x.includes(':') && y.includes(':')) {
    const prefix = (ip: string) => expandIpv6(ip)?.slice(0, 4).join(':') ?? null
    const [p, q] = [prefix(x), prefix(y)]
    return p !== null && p === q
  }
  return !x.includes(':') && !y.includes(':') && isPrivateAddress(x) && isPrivateAddress(y)
}

/** An IPv6 address's eight groups, or null if it isn't one. */
function expandIpv6(ip: string): string[] | null {
  const halves = ip.split('%')[0].split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - head.length - tail.length
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail]
  return groups.every(group => /^[0-9a-f]{1,4}$/.test(group)) ? groups.map(group => group.replace(/^0+(?=.)/, '')) : null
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
//
// The computer's database holds one shared state, which Rolla's own window and every phone read and
// write: watched stretches, where each instructional was left off, favourites, chapter marks and
// the player's settings. When it changes, the computer tells the phones ("changed" events below)
// and Rolla's window, so each shows what the other did.

/** Where an instructional was left off, on any device. updatedAt: ms since 1970. */
export interface PhonePlace { videoId: string; positionMs: number; updatedAt: number }
export interface PhoneInstructional {
  id: string; title: string; videoCount: number; durationMs: number; hasCover: boolean; favourite: boolean; watchedMs: number
  /** Where it was left off, or null if never watched. */
  place: PhonePlace | null
  // Rolla 0.3.5 and older don't send the rest: the phone page is deployed apart from the app.
  /** Where to carry on, which is the next video once one was finished. Null: never watched, or finished. */
  resume?: PhoneResume | null
  /** When any of it was last watched, in ms since 1970, or null. */
  lastWatchedAt?: number | null
  /** When it was added to the library, in ms since 1970. */
  addedAt?: number
}
export type PhoneResume = ResumePlace
/**
 * How the library is sorted: its instructors, academies, techniques (by area) and people's own
 * labels. Only labels in use. applied: each instructional's labels, the strongest first, as [index
 * in labels, how strong the evidence is], which keeps a big library in one message.
 */
export interface PhoneCatalogue {
  labels: Array<{ id: string; kind: LabelKind; name: string; category: string | null }>
  areas: Array<{ id: string; name: string }>
  applied: Array<{ instructionalId: string; labels: Array<[number, number]> }>
}
/** A starred chapter. title: the video's own when it has no chapters. */
export interface PhoneFavouriteChapter { instructionalId: string; videoId: string; startMs: number; title: string; volumeLabel: string | null }
export interface PhoneChapter { title: string; startMs: number }
/** title: made readable from its file name. volumeLabel: the volume's name from its chapters' source, or null ("Video N"). chapters: every one, sorted by start, as Rolla shows them. */
export interface PhoneVideo {
  id: string; title: string; durationMs: number | null; volumeLabel: string | null; chapters: PhoneChapter[]; watched: Array<[number, number]>
  /** The heading it comes under, or null. Rolla 0.3.13 and older don't send it. */
  section?: string | null
}
/** A chapter's marks, keyed by video and start (0 for a video without chapters). viewed: null means "from what was watched". */
export interface PhoneMark { videoId: string; startMs: number; favourite: boolean; viewed: boolean | null }
export interface PhoneInstructionalDetail {
  id: string; title: string; favourite: boolean; videos: PhoneVideo[]; marks: PhoneMark[]; place: PhonePlace | null
  /** Where each chapter was left off, or video without any. Rolla 0.3.17 and older don't send it. */
  places?: PhonePlace[]
}
export interface PhoneSubtitle { startMs: number; endMs: number; text: string }
/** The player's settings, shared by Rolla's window and every phone. */
export interface PlayerPreferences { rate: number; subtitles: boolean; subtitleSize: 'small' | 'medium' | 'large' }

/**
 * Requests on the rpc channel, and what each returns. A phone that keeps its own progress may ask only for
 * what is in the library (hello, library, catalogue, instructional, subtitles and playback), and is told
 * nothing of what is kept here (phone/src/own-progress.ts).
 */
export interface PhoneRpc {
  /** The first request: which versions the two sides are, and whether this phone shares progress. Unknown to Rolla 0.3.6 and older (protocol 1). Up to 0.3.19 there is no `shares`, and every phone does. */
  hello: { params: { protocol: number; kind: PhoneKind; version: string }; result: { protocol: number; oldestPhone: number; version: string; hostName: string; platform: HostPlatform; shares?: boolean } }
  /** The person unpaired this phone on the phone: the computer forgets it. */
  unpair: { params: Record<string, never>; result: { ok: true } }
  library: { params: Record<string, never>; result: { instructionals: PhoneInstructional[]; hostName: string; platform: HostPlatform } }
  instructional: { params: { id: string }; result: PhoneInstructionalDetail }
  /** Unknown to Rolla 0.3.5 and older, as is favouriteChapters: they answer with an error. */
  catalogue: { params: Record<string, never>; result: PhoneCatalogue }
  /** Every starred chapter, the latest starred first. */
  favouriteChapters: { params: Record<string, never>; result: PhoneFavouriteChapter[] }
  /** A stretch that was watched. */
  record: { params: { videoId: string; startMs: number; endMs: number }; result: { ok: true } }
  /** Where the person is now in an instructional: saved every few seconds while playing. */
  place: { params: { instructionalId: string; videoId: string; positionMs: number }; result: { ok: true } }
  setFavourite: { params: { instructionalId: string; favourite: boolean }; result: { ok: true } }
  /** Sets a chapter's favourite or viewed mark; viewed null goes back to "from what was watched". */
  setMark: { params: { videoId: string; startMs: number; favourite?: boolean; viewed?: boolean | null }; result: PhoneMark }
  /** A video's transcript lines, for subtitles; empty when it has none. */
  subtitles: { params: { videoId: string }; result: PhoneSubtitle[] }
  preferences: { params: Record<string, never>; result: PlayerPreferences }
  setPreferences: { params: Partial<PlayerPreferences>; result: PlayerPreferences }
  /** The qualities the host can send of a video. */
  playback: { params: { videoId: string }; result: PlaybackOptions }
  /** Quizzes while watching (src/shared/watch-quiz.ts): an instructional's setting, a video's questions, an answer (choice null: skipped), the results. */
  quizSetting: { params: { instructionalId: string }; result: WatchQuizSetting }
  setQuizSetting: { params: { instructionalId: string; enabled?: boolean; mode?: WatchQuizMode }; result: WatchQuizSetting }
  quiz: { params: { videoId: string }; result: WatchQuizVideo }
  quizAnswer: { params: { questionId: string; choice: number | null }; result: { result: WatchQuizResult } }
  quizResults: { params: { instructionalId: string }; result: WatchQuizResults }
}
/**
 * Sent by the host on the rpc channel without a request, when the shared state changed (on any
 * device, this phone included): { event: "changed", what, instructionalId? }. A phone reloads what
 * it shows of that.
 */
export type PhoneEvent = { event: 'changed'; what: 'library' | 'labels' | 'watch' | 'favourites' | 'marks' | 'place' | 'preferences' | 'quiz'; instructionalId?: string }
/**
 * The requests on the rpc channel of a connection with a phone that has no key yet, which serves nothing
 * else. In the account's room: "signedIn". In a code's: "look" says what it opens, and "accept" uses it.
 * Rolla 0.3.19 and older don't know those, and want what an app that old asks any computer. After scanning:
 * "scanned". After typing the code: "start", then "reveal", whose answer comes once the person has confirmed
 * the number on the computer, or at once from a Rolla that compares none.
 */
export interface PairingRpc {
  signedIn: { params: { name: string; kind: PhoneKind }; result: PairingResult }
  look: { params: Record<string, never>; result: CodeOffer }
  accept: { params: { kind: PhoneKind }; result: PairingResult }
  scanned: { params: { name: string; kind: PhoneKind }; result: PairingResult }
  start: { params: { commitment: string; name: string; kind: PhoneKind }; result: { nonce: string } }
  reveal: { params: { nonce: string }; result: PairingResult }
}
export type PhoneRpcMethod = keyof PhoneRpc
export type PhoneRpcRequest = { [M in PhoneRpcMethod]: { id: number; method: M; params: PhoneRpc[M]['params'] } }[PhoneRpcMethod]
export type PhoneRpcReply = { id: number; result: unknown } | { id: number; error: string }

/**
 * What a media channel carries, named in its label. For a video, the host first sends a text message
 * "start:<json>" with where the stream really starts and at what quality ({ startMs, quality }): a
 * copied original starts at a keyframe, and a quality the host can't make becomes the closest it can.
 * The host sends the bytes as binary messages, then a text message: "end" when everything was sent,
 * or "error:<reason>". The phone grants the host bytes to send with text messages "credit:<bytes>",
 * so a video can't run far ahead of what the phone has played; closing the channel stops it.
 */
export type MediaRequest = { kind: 'play'; videoId: string; startMs: number; quality?: PlaybackQuality } | { kind: 'cover'; instructionalId: string }
  /** A picture from inside a video, as a JPEG. Rolla 0.3.13 and older close the channel instead. */
  | { kind: 'still'; videoId: string; atMs: number }
  /** A picture along a video's timeline, as a JPEG (src/shared/timeline-preview.ts). Rolla 0.3.16 and older close the channel instead. */
  | ({ kind: 'preview'; videoId: string } & PreviewRequest)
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
    if (value.kind === 'still' && typeof value.videoId === 'string' && Number.isSafeInteger(value.atMs) && (value.atMs as number) >= 0) return { kind: 'still', videoId: value.videoId, atMs: value.atMs as number }
    const preview = value.kind === 'preview' && typeof value.videoId === 'string' && readPreviewRequest(value)
    if (preview) return { kind: 'preview', videoId: value.videoId as string, ...preview }
  } catch { /* not a media label */ }
  return null
}

/** The MIME type of what a play channel carries: Rolla's 720p stream (src/main/playback-stream.ts). */
export const PLAYBACK_MIME = 'video/mp4; codecs="avc1.640028, mp4a.40.2"'
