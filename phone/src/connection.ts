// The phone's connection to the computer running Rolla: finding it through the phone server, the
// WebRTC connection, requests and media over it, and one anonymous report of how it turned out.
// Protocol: src/renderer/src/phone-link.ts.
import {
  connectionRoute, iceGatheringDone, mediaLabel, PHONE_ICE_SERVERS, RPC_CHANNEL, signalUrl, signDescription, verifyDescription,
  type MediaRequest, type PhoneEvent, type PhoneRoute, type PhoneRpc, type PhoneRpcMethod, type PhoneRpcReply, type ServerNotice, type SignalMessage, type StreamStart,
} from '../../src/renderer/src/phone-link'
import { diagnoseFailure, HOST_PLATFORMS, sdpCandidates, type FailureCause, type HostPlatform, type OutcomeReport } from '../../src/shared/phone-outcome'
import { PHONE_PROTOCOL, type PhonePairing } from '../../src/shared/phone-pairing'
import { allowed } from './consent'
import type { Platform } from './platform'

/** outdated: this client is too old for the Rolla on the computer. */
export type Stage = 'signaling' | 'host-offline' | 'connecting' | 'connected' | 'failed' | 'refused' | 'outdated'

export interface MediaHandlers { onBytes: (bytes: ArrayBuffer) => void; onEnd: () => void; onError: (message: string) => void; onStatus?: (status: string) => void; onStart?: (start: StreamStart) => void; initialCredit: number }
export interface MediaChannel { grant(bytes: number): void; close(): void; received(): number }

/** A library that is on the phone itself, and answers as a computer would (demo.ts). */
export interface LocalLibrary {
  request<M extends PhoneRpcMethod>(method: M, params: PhoneRpc[M]['params']): Promise<PhoneRpc[M]['result']>
  /** A whole video, from its start, or picture. */
  media(request: MediaRequest): Promise<ArrayBuffer>
}

let platform: Platform
let pairing: PhonePairing | null = null
let local: LocalLibrary | null = null
let stage: Stage = 'signaling'
let stageDetail = ''
let socket: WebSocket | null = null
let connection: RTCPeerConnection | null = null
let rpcChannel: RTCDataChannel | null = null
let route: Awaited<ReturnType<typeof connectionRoute>> | null = null
let hostOnline = false
/** The computer is there, but its owner has to sign up in Rolla before phones can reach it. */
let hostNeedsAccount = false
let failureCause: FailureCause | null = null
/** Counts the times a pairing was taken up, so what belongs to an earlier one stops. */
let session = 0
/** The connection whose outcome was last sent to the phone server: one report per connection. */
let reported: RTCPeerConnection | null = null
let offlineTimer: ReturnType<typeof setTimeout> | undefined
/** When "computer offline" was last counted, or the computer last reached: neither is followed by another count within the hour. */
let offlineSettledAt = 0
let lastReading: { peer: RTCPeerConnection; route: PhoneRoute } | null = null
let retries = 0
let nextRpc = 1
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

/** What the screen on show wants to hear of the connection; cleared with each new screen. */
export const stageListeners = new Set<() => void>()
const connectedListeners = new Set<() => void>()
const eventListeners = new Set<(event: PhoneEvent) => void>()
/** Runs the listener each time the phone is connected (again). */
export function onConnected(listener: () => void): void { connectedListeners.add(listener) }
export function onEvent(listener: (event: PhoneEvent) => void): void { eventListeners.add(listener) }

export const connectionState = () => ({ stage, detail: stageDetail, hostNeedsAccount, route, failureCause, paired: pairing !== null, server: pairing?.server ?? null })

// ---------- The computer's name ----------

// Kept once known, so the next visit can name it before connecting.
const HOST_KEY = 'rolla-host'
let hostName: string | null = null
let hostKind: HostPlatform | null = null
try {
  const saved = JSON.parse(localStorage.getItem(HOST_KEY) ?? 'null') as { name?: unknown; platform?: unknown } | null
  if (typeof saved?.name === 'string' && saved.name) hostName = saved.name
  if (HOST_PLATFORMS.includes(saved?.platform as HostPlatform)) hostKind = saved!.platform as HostPlatform
} catch { /* nothing saved */ }
export function rememberHost(name: string | null, kind: HostPlatform | null): void {
  if (name) hostName = name
  if (kind) hostKind = kind
  localStorage.setItem(HOST_KEY, JSON.stringify({ name: hostName, platform: hostKind }))
}
export function forgetHost(): void { hostName = hostKind = null; localStorage.removeItem(HOST_KEY) }
/** "your computer", or its name once known. */
export const computer = (): string => hostName ?? 'your computer'
export const computerKind = (): HostPlatform | null => hostKind

// ---------- Connecting ----------

function setStage(next: Stage, detail = ''): void {
  const before = stage
  stage = next
  stageDetail = detail
  if (next === 'connected') { offlineSettledAt = Date.now(); clearTimeout(offlineTimer) }
  for (const listener of [...stageListeners]) listener()
  if (next === 'connected' && before !== 'connected') for (const listener of [...connectedListeners]) listener()
}

/** Sets the connection up, once. */
export function setUpConnection(on: Platform): void {
  platform = on
  setInterval(() => void refreshRoute(), 5000)
  platform.onReturn(() => void wake())
}

/** Connects to the computer of a pairing, dropping any connection before it. */
export function connectTo(next: PhonePairing): void {
  disconnect()
  pairing = next
  connectSignaling(session)
}

/** Uses a library on the phone instead of a computer's, dropping any connection. It is there at once. */
export function useLocal(open: (changed: (event: PhoneEvent) => void) => LocalLibrary): void {
  disconnect()
  const own = session
  local = open(event => { if (own === session) for (const listener of [...eventListeners]) listener(event) })
  setStage('connected')
}

export function disconnect(): void {
  session++
  local = null
  closePeer()
  const old = socket
  socket = null
  old?.close()
  pairing = null
  hostOnline = false
  hostNeedsAccount = false
  retries = 0
  failureCause = null
  clearTimeout(offlineTimer)
  stage = 'signaling'
  stageDetail = ''
}

/** Tries again now, after a failure. */
export function tryAgain(): void {
  retries = 0
  if (hostOnline) void startPeer()
  else { setStage('signaling'); socket?.close() }
}

/** Back in Rolla after the phone slept or changed network: a connection can be gone without the browser saying so yet. */
async function wake(): Promise<void> {
  if (!pairing) return
  const peer = connection
  if (socket && socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING) socket.close()
  if (stage === 'failed') { tryAgain(); return }
  if (stage === 'host-offline') countOffline()
  if (!peer) return
  if (['failed', 'closed', 'disconnected'].includes(peer.connectionState)) { void startPeer(); return }
  if (peer.connectionState !== 'connected') return
  try { await request('preferences', {}, 4000) } catch { if (connection === peer) void startPeer() }
}

/**
 * Counts someone wanting to watch while the computer is off: only if it stays away, since a computer
 * waking up is back in seconds, and not when it was just reached and then turned off.
 */
function countOffline(): void {
  const own = session
  clearTimeout(offlineTimer)
  offlineTimer = setTimeout(() => {
    if (!allowed('count') || own !== session || hostOnline || hostNeedsAccount || stage === 'connected' || Date.now() - offlineSettledAt < 3600_000) return
    offlineSettledAt = Date.now()
    void sendReport({ outcome: 'computer-offline', cause: null, host: hostKind ?? 'other' })
  }, 15_000)
}

/** The computer left the phone server. Its connection can live on without it, or be gone with the browser not saying so for half a minute. */
async function stillThere(): Promise<void> {
  const peer = connection
  try { await request('preferences', {}, 3000) } catch {
    if (connection === peer && !hostOnline) { closePeer(); setStage('host-offline') }
  }
}

function connectSignaling(own: number, attempt = 0): void {
  if (own !== session || !pairing) return
  const opened = new WebSocket(signalUrl(pairing.server, pairing.room, 'phone'))
  socket = opened
  let ping: ReturnType<typeof setInterval> | undefined
  opened.onopen = () => { attempt = 0; ping = setInterval(() => opened.readyState === WebSocket.OPEN && opened.send('ping'), 25_000) }
  opened.onmessage = event => {
    if (own !== session || event.data === 'pong') return
    let message: { notice?: ServerNotice; data?: SignalMessage }
    try { message = JSON.parse(String(event.data)) as typeof message } catch { return }
    if (message.notice?.type === 'host') {
      hostOnline = message.notice.online === true
      hostNeedsAccount = message.notice.needsAccount === true
      clearTimeout(offlineTimer)
      if (!hostOnline) {
        if (stage === 'connected') void stillThere()
        else setStage('host-offline')
        countOffline()
      }
      // The computer is (back) in the room: connect unless a connection is alive, or one is being made.
      else if (connection?.connectionState !== 'connected' && !(stage === 'connecting' && connection?.connectionState === 'new')) { retries = 0; void startPeer() }
    }
    if (message.data?.type === 'answer') void acceptAnswer(message.data)
    if (message.data?.type === 'refused') { closePeer(); setStage('refused', message.data.reason) }
  }
  opened.onclose = () => {
    clearInterval(ping)
    if (own !== session) return
    if (stage !== 'connected' && stage !== 'refused' && stage !== 'outdated') setStage('signaling', navigator.onLine ? 'Trying again…' : "You're offline.")
    setTimeout(() => connectSignaling(own, attempt + 1), Math.min(20_000, 1000 * 2 ** attempt))
  }
}

async function startPeer(): Promise<void> {
  const own = pairing
  if (!own) return
  closePeer()
  setStage('connecting')
  const peer = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS })
  connection = peer
  const channel = peer.createDataChannel(RPC_CHANNEL)
  rpcChannel = channel
  channel.onopen = () => { if (connection === peer) void greet(peer) }
  channel.onmessage = event => {
    let message: PhoneRpcReply | PhoneEvent
    try { message = JSON.parse(String(event.data)) as PhoneRpcReply | PhoneEvent } catch { return }
    if ('event' in message) { for (const listener of eventListeners) listener(message); return }
    const waiting = pending.get(message.id)
    if (!waiting) return
    pending.delete(message.id)
    if ('error' in message) waiting.reject(new Error(message.error))
    else waiting.resolve(message.result)
  }
  // The computer closed it: Rolla quit there, or the phone was removed. Start over, and hear which.
  channel.onclose = () => { if (connection === peer && stage !== 'outdated') { if (hostOnline) void startPeer(); else { closePeer(); setStage('host-offline') } } }
  peer.onconnectionstatechange = () => {
    if (connection !== peer) return
    // One more try on its own (networks change, the computer may have restarted), then say why.
    if (peer.connectionState === 'failed') {
      if (hostOnline && retries++ < 1) void startPeer()
      else {
        failureCause = diagnoseFailure(sdpCandidates(peer.localDescription?.sdp ?? ''), sdpCandidates(peer.remoteDescription?.sdp ?? ''))
        report(peer, { outcome: 'failed', cause: failureCause, host: hostKind ?? 'other' })
        setStage('failed')
      }
    }
    if (peer.connectionState === 'disconnected') setStage('connecting', 'Reconnecting…')
    if (peer.connectionState === 'connected') {
      retries = 0
      // Back by itself after a short gap.
      if (channel.readyState === 'open' && stage === 'connecting') setStage('connected')
      void refreshRoute()
    }
  }
  await peer.setLocalDescription(await peer.createOffer())
  await iceGatheringDone(peer)
  if (connection !== peer) return
  const sdp = peer.localDescription!.sdp
  const offer: SignalMessage = { type: 'offer', sdp, proof: await signDescription(own.key, 'phone', sdp), ...(own.device ? { device: own.device } : {}) }
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ data: offer }))
  // No answer in time: the computer may have missed the offer.
  setTimeout(() => { if (connection === peer && peer.remoteDescription === null) void startPeer() }, 15_000)
}

/** The first request: whether the two versions can talk. Rolla 0.3.6 and older don't know it, and can. */
async function greet(peer: RTCPeerConnection): Promise<void> {
  try {
    const hello = await request('hello', { protocol: PHONE_PROTOCOL, kind: platform.kind, version: platform.version })
    if (connection !== peer) return
    rememberHost(hello.hostName, hello.platform)
    if (hello.oldestPhone > PHONE_PROTOCOL) { closePeer(); setStage('outdated'); return }
  } catch { /* an older Rolla */ }
  if (connection !== peer) return
  setStage('connected')
  void refreshRoute()
}

async function acceptAnswer(message: Extract<SignalMessage, { type: 'answer' }>): Promise<void> {
  const peer = connection
  if (!peer || !pairing || peer.remoteDescription) return
  if (!(await verifyDescription(pairing.key, 'host', message.sdp, message.proof))) { closePeer(); setStage('refused', "Another computer answered. Pair again to be safe."); return }
  if (message.platform) rememberHost(null, message.platform)
  await peer.setRemoteDescription({ type: 'answer', sdp: message.sdp })
}

function closePeer(): void {
  for (const waiting of pending.values()) waiting.reject(new Error(`The connection to ${computer()} closed.`))
  pending.clear()
  rpcChannel = null
  const peer = connection
  connection = null
  peer?.close()
  route = null
}

async function refreshRoute(): Promise<void> {
  const peer = connection
  if (peer?.connectionState === 'connected') {
    const reading = await connectionRoute(peer)
    if (connection !== peer) return
    route = reading
    failureCause = null
    // The pair in use can change in the first seconds: report it once two readings agree.
    if (route.route !== 'unknown' && lastReading?.peer === peer && lastReading.route === route.route) report(peer, { outcome: route.route, cause: null, host: hostKind ?? 'other' })
    lastReading = { peer, route: route.route }
  }
  for (const listener of [...stageListeners]) listener()
}

// ---------- What the phone server is told ----------

/** Tells the phone server how a connection turned out, once (src/shared/phone-outcome.ts), if the person allowed it. */
function report(peer: RTCPeerConnection, outcome: OutcomeReport): void {
  if (!allowed('count') || reported === peer || socket?.readyState !== WebSocket.OPEN) return
  reported = peer
  void sendReport(outcome)
}
async function sendReport(outcome: OutcomeReport): Promise<void> {
  const network = await platform.network().catch(() => 'unknown' as const)
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ report: { ...outcome, client: platform.kind, network } }))
}

const INTEREST_KEY = 'rolla-relay-interest'
/** Whether this phone asked to be told of a relay. */
export const wantsRelay = (): boolean => localStorage.getItem(INTEREST_KEY) !== null
/** Counts this phone, once and anonymously, among those a relay would help. False: the server couldn't be reached. */
export function askForRelay(): boolean {
  if (wantsRelay()) return true
  if (socket?.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify({ interest: 'relay' }))
  localStorage.setItem(INTEREST_KEY, '1')
  return true
}

/** What the phone server says of itself: where to read about a relay once there is one. */
export interface ServerStatus { relay: string | null }
export async function serverStatus(server: string): Promise<ServerStatus | null> {
  try {
    const answer = await (await fetch(`${server}/status`, { signal: AbortSignal.timeout(4000), credentials: 'omit' })).json() as { relay?: unknown }
    return { relay: typeof answer.relay === 'string' && answer.relay.startsWith('https://') ? answer.relay : null }
  } catch { return null }
}

// ---------- Requests and media ----------

function request<M extends PhoneRpcMethod>(method: M, params: PhoneRpc[M]['params'], timeoutMs = 20_000): Promise<PhoneRpc[M]['result']> {
  if (local) return local.request(method, params)
  const channel = rpcChannel
  if (!channel || channel.readyState !== 'open') return Promise.reject(new Error(`Not connected to ${computer()}.`))
  const id = nextRpc++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
    channel.send(JSON.stringify({ id, method, params }))
    setTimeout(() => { if (pending.delete(id)) reject(new Error(`${computer()} took too long to answer.`)) }, timeoutMs)
  })
}
export const rpc = <M extends PhoneRpcMethod>(method: M, params: PhoneRpc[M]['params']): Promise<PhoneRpc[M]['result']> => request(method, params)

/** Opens a media channel. The computer sends only as many bytes as it is granted. */
export function openMedia(media: MediaRequest, handlers: MediaHandlers): MediaChannel {
  if (local) return localMedia(local.media(media), media, handlers)
  // Answered later, as a channel would be: callers use what this returns in their handlers.
  if (!connection || connection.connectionState === 'closed') { queueMicrotask(() => handlers.onError(`Not connected to ${computer()}.`)); return { grant() {}, close() {}, received: () => 0 } }
  const channel = connection.createDataChannel(mediaLabel(media))
  channel.binaryType = 'arraybuffer'
  let received = 0
  let finished = false
  channel.onopen = () => channel.send(`credit:${handlers.initialCredit}`)
  channel.onmessage = event => {
    if (typeof event.data !== 'string') { received += (event.data as ArrayBuffer).byteLength; handlers.onBytes(event.data as ArrayBuffer); return }
    if (event.data === 'end') { finished = true; channel.close(); handlers.onEnd() }
    else if (event.data.startsWith('error:')) { finished = true; channel.close(); handlers.onError(event.data.slice(6)) }
    else if (event.data.startsWith('status:')) handlers.onStatus?.(event.data.slice(7))
    else if (event.data.startsWith('start:')) { try { handlers.onStart?.(JSON.parse(event.data.slice(6)) as StreamStart) } catch { /* ignore a malformed start */ } }
  }
  channel.onclose = () => { if (!finished) { finished = true; handlers.onError('The stream stopped.') } }
  return {
    grant: bytes => { if (channel.readyState === 'open') channel.send(`credit:${bytes}`) },
    close: () => { finished = true; channel.close() },
    received: () => received,
  }
}

/** A video or picture that is on the phone: all of it at once, and a video from its start, wherever it is to play from. */
function localMedia(loading: Promise<ArrayBuffer>, media: MediaRequest, handlers: MediaHandlers): MediaChannel {
  let open = true
  let received = 0
  loading.then(bytes => {
    if (!open) return
    if (media.kind === 'play') handlers.onStart?.({ startMs: 0, quality: '720p' })
    received = bytes.byteLength
    handlers.onBytes(bytes)
    handlers.onEnd()
  }, () => { if (open) handlers.onError("Couldn't open this.") })
  return { grant() {}, close: () => { open = false }, received: () => received }
}
