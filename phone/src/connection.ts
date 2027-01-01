// The phone's connection to the computer of the library that is open: finding it through the phone server,
// the WebRTC connection, requests and media over it, and one anonymous report of how it turned out.
// Protocol: src/renderer/src/phone-link.ts.
import {
  connectionRoute, iceGatheringDone, mediaLabel, PHONE_ICE_SERVERS, RPC_CHANNEL, signalUrl, signDescription, verifyDescription,
  type MediaRequest, type PhoneEvent, type PhoneRoute, type PhoneRpc, type PhoneRpcMethod, type PhoneRpcReply, type SignalMessage, type StreamStart,
} from '../../src/renderer/src/phone-link'
import { diagnoseFailure, sdpCandidates, type FailureCause, type HostPlatform, type OutcomeReport } from '../../src/shared/phone-outcome'
import { PHONE_PROTOCOL, type PhonePairing } from '../../src/shared/phone-pairing'
import { readHostNotice, type Away, type HostNotice } from '../../src/shared/phone-signal'
import { allowed } from './consent'
import type { Ask } from './own-progress'
import type { Platform } from './platform'
import type { ConnectionState, Stage } from './status'

export interface MediaHandlers { onBytes: (bytes: ArrayBuffer) => void; onEnd: () => void; onError: (message: string) => void; onStatus?: (status: string) => void; onStart?: (start: StreamStart) => void; initialCredit: number }
export interface MediaChannel { grant(bytes: number): void; close(): void; received(): number }

/** A library that is on the phone itself, and answers as a computer would (demo.ts). */
export interface LocalLibrary {
  request<M extends PhoneRpcMethod>(method: M, params: PhoneRpc[M]['params']): Promise<PhoneRpc[M]['result']>
  /** A whole video, from its start, or picture. */
  media(request: MediaRequest): Promise<ArrayBuffer>
}

/** The phone server didn't answer this many times in a row: said so, rather than connecting for ever. */
const TRIES_BEFORE_LOST = 3
/** Connecting takes a second or two. After this long the person is told that it isn't working. */
export const SLOW_MS = 8000

let platform: Platform
let pairing: PhonePairing | null = null
/** Answers the screens' requests: the computer, and what is only on the phone while progress isn't shared with it (own-progress.ts). */
let answers: Ask = (method, params) => ask(method, params)
/** The two to choose from, while there is a computer. */
let layers: { direct: Ask; own: Ask } | null = null
/** The computer, in a sentence. */
let computer: () => string = () => 'your computer'
let hostKind: HostPlatform | null = null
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
/** Why the computer isn't there, and since when, as far as the phone server knows. */
let away: Away | null = null
/** Times in a row that the phone server couldn't be reached. */
let lostTries = 0
/** It has been connecting for longer than it should. */
let slow = false
let slowTimer: ReturnType<typeof setTimeout> | undefined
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

export const connectionState = (): ConnectionState & { server: string | null } => ({
  stage, detail: stageDetail, hostNeedsAccount, away, failureCause, route: route?.route ?? null, server: pairing?.server ?? null,
  // A connection over the home network lives on without the internet.
  noInternet: stage !== 'connected' && !local && !navigator.onLine, serverLost: lostTries >= TRIES_BEFORE_LOST, slow,
})

/** The computer's own name and kind, and whether this phone shares progress with it, as far as it has said. */
export interface HostSays { name: string | null; kind: HostPlatform | null; shares: boolean | null }
type HostListener = (host: HostSays) => void
const hostListeners = new Set<HostListener>()
/** Runs the listener each time the computer says what it is. */
export function onHost(listener: HostListener): void { hostListeners.add(listener) }
function heardHost(host: HostSays): void {
  if (host.kind) hostKind = host.kind
  if (host.shares !== null && layers && answers !== (host.shares ? layers.direct : layers.own)) {
    for (const listener of switchListeners) listener()
    shareProgress(host.shares)
  }
  for (const listener of hostListeners) listener(host)
}
const switchListeners = new Set<() => void>()
/** Runs the listener just before progress goes to the computer that stayed on this phone until then, or the other way round. */
export function beforeSwitch(listener: () => void): void { switchListeners.add(listener) }
function shareProgress(shares: boolean): void { if (layers) answers = shares ? layers.direct : layers.own }
const refusedListeners = new Set<() => void>()
/** Runs the listener when the computer turns this phone away. */
export function onRefused(listener: () => void): void { refusedListeners.add(listener) }

// ---------- Connecting ----------

/** Starts or ends the wait for a connection, as the stage has it. */
function timeConnecting(): void {
  if (stage !== 'signaling' && stage !== 'connecting') { clearTimeout(slowTimer); slowTimer = undefined; slow = false; return }
  slowTimer ??= setTimeout(() => { slow = true; for (const listener of [...stageListeners]) listener() }, SLOW_MS)
}

function setStage(next: Stage, detail = ''): void {
  const before = stage
  stage = next
  stageDetail = detail
  timeConnecting()
  if (next === 'connected') { offlineSettledAt = Date.now(); clearTimeout(offlineTimer) }
  for (const listener of [...stageListeners]) listener()
  if (next === 'connected' && before !== 'connected') for (const listener of [...connectedListeners]) listener()
  if (next === 'refused') for (const listener of refusedListeners) listener()
}

/** Sets the connection up, once. */
export function setUpConnection(on: Platform): void {
  platform = on
  setInterval(() => void refreshRoute(), 5000)
  platform.onReturn(() => void wake())
  const tell = () => { for (const listener of [...stageListeners]) listener() }
  addEventListener('offline', tell)
  addEventListener('online', () => { tell(); void wake() })
}

export interface ConnectOptions {
  /** The computer, in a sentence. */
  computer(): string
  platform: HostPlatform | null
  /** Whether progress is shared with it, as far as the phone knows: it says so each time they connect. */
  shares: boolean
  /** Stands between the screens and the computer while progress isn't shared. */
  own(ask: Ask, changed: (event: PhoneEvent) => void): Ask
}

/** Connects to a library's computer, dropping any connection before it. */
export function connectTo(next: PhonePairing, options: ConnectOptions): void {
  disconnect()
  const own = session
  pairing = next
  computer = options.computer
  hostKind = options.platform
  const direct: Ask = (method, params) => ask(method, params)
  layers = { direct, own: options.own(direct, event => { if (own === session) tellEvent(event) }) }
  shareProgress(options.shares)
  timeConnecting()
  connectSignaling(session)
}
const tellEvent = (event: PhoneEvent): void => { for (const listener of [...eventListeners]) listener(event) }

/** Uses a library on the phone instead of a computer's, dropping any connection. It is there at once. */
export function useLocal(open: (changed: (event: PhoneEvent) => void) => LocalLibrary): void {
  disconnect()
  const own = session
  local = open(event => { if (own === session) tellEvent(event) })
  answers = local.request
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
  away = null
  lostTries = 0
  layers = null
  answers = (method, params) => ask(method, params)
  retries = 0
  failureCause = null
  clearTimeout(offlineTimer)
  clearTimeout(slowTimer)
  slowTimer = undefined
  slow = false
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
  if (!(await answering(4000)) && connection === peer) void startPeer()
}

/** Whether the computer still answers, whatever it says: an older Rolla doesn't know this request. */
const answering = (ms: number): Promise<boolean> =>
  ask('hello', { protocol: PHONE_PROTOCOL, kind: platform.kind, version: platform.version }, ms).then(() => true, error => !(error instanceof NoAnswer))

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
  if (!(await answering(3000)) && connection === peer && !hostOnline) { closePeer(); setStage('host-offline') }
}

function heardNotice(notice: HostNotice): void {
  hostOnline = notice.online
  hostNeedsAccount = notice.needsAccount === true
  away = notice.away ?? null
  clearTimeout(offlineTimer)
  // This phone was removed, or all were. Should the computer be there again after all, it is asked.
  if (notice.ended) { closePeer(); setStage('refused'); return }
  if (!hostOnline) {
    // Gone without a goodbye, its connection may live on over the home network. After one, it is gone whether or not the phone has noticed.
    if (stage === 'connected' && (!away || away.reason === 'offline')) void stillThere()
    else { closePeer(); setStage('host-offline') }
    countOffline()
  }
  // The computer is (back) in the room: connect unless a connection is alive, or one is being made.
  else if (connection?.connectionState !== 'connected' && !(stage === 'connecting' && connection?.connectionState === 'new')) { retries = 0; void startPeer() }
}

function connectSignaling(own: number, attempt = 0): void {
  if (own !== session || !pairing) return
  const opened = new WebSocket(signalUrl(pairing.server, pairing.room, 'phone'))
  socket = opened
  let ping: ReturnType<typeof setInterval> | undefined
  opened.onopen = () => { attempt = 0; lostTries = 0; ping = setInterval(() => opened.readyState === WebSocket.OPEN && opened.send('ping'), 25_000) }
  opened.onmessage = event => {
    if (own !== session || event.data === 'pong') return
    let message: { notice?: unknown; data?: SignalMessage }
    try { message = JSON.parse(String(event.data)) as typeof message } catch { return }
    const notice = readHostNotice(message.notice)
    if (notice) heardNotice(notice)
    if (message.data?.type === 'answer') void acceptAnswer(message.data)
    if (message.data?.type === 'refused') { closePeer(); setStage('refused', message.data.reason) }
  }
  opened.onclose = () => {
    clearInterval(ping)
    if (own !== session) return
    lostTries++
    if (stage !== 'connected' && stage !== 'refused' && stage !== 'outdated') setStage('signaling')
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
    if ('event' in message) { tellEvent(message); return }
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
    if (peer.connectionState === 'disconnected') setStage('connecting')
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
    const hello = await ask('hello', { protocol: PHONE_PROTOCOL, kind: platform.kind, version: platform.version })
    if (connection !== peer) return
    // Up to Rolla 0.3.19 every phone shares, and isn't told.
    heardHost({ name: hello.hostName, kind: hello.platform, shares: hello.shares !== false })
    if (hello.oldestPhone > PHONE_PROTOCOL) { closePeer(); setStage('outdated'); return }
  } catch { /* an older Rolla */ }
  if (connection !== peer) return
  setStage('connected')
  void refreshRoute()
}

async function acceptAnswer(message: Extract<SignalMessage, { type: 'answer' }>): Promise<void> {
  const peer = connection
  if (!peer || !pairing || peer.remoteDescription) return
  if (!(await verifyDescription(pairing.key, 'host', message.sdp, message.proof))) { closePeer(); setStage('refused', 'Another computer answered.'); return }
  if (message.platform) heardHost({ name: null, kind: message.platform, shares: null })
  await peer.setRemoteDescription({ type: 'answer', sdp: message.sdp })
}

function closePeer(): void {
  for (const waiting of pending.values()) waiting.reject(new NoAnswer(`The connection to ${computer()} closed.`))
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

/** The computer didn't answer at all. */
class NoAnswer extends Error {}

/** Asks the computer itself. */
function ask<M extends PhoneRpcMethod>(method: M, params: PhoneRpc[M]['params'], timeoutMs = 20_000): Promise<PhoneRpc[M]['result']> {
  const channel = rpcChannel
  if (!channel || channel.readyState !== 'open') return Promise.reject(new NoAnswer(`Not connected to ${computer()}.`))
  const id = nextRpc++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
    channel.send(JSON.stringify({ id, method, params }))
    setTimeout(() => { if (pending.delete(id)) reject(new NoAnswer(`${computer()} took too long to answer.`)) }, timeoutMs)
  })
}
export const rpc: Ask = (method, params) => answers(method, params)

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
