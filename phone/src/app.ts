// Rolla on a phone: browse the library of a paired computer and watch it, streamed straight from
// that computer over WebRTC. The pairing secret is in the page address's fragment (#k=…), which the
// QR code in Rolla holds; it never reaches the server. Protocol: src/renderer/src/phone-link.ts.
import {
  connectionRoute, iceGatheringDone, isPairingSecret, mediaLabel, PHONE_ICE_SERVERS, PLAYBACK_MIME, roomForSecret, RPC_CHANNEL,
  signalUrl, signDescription, verifyDescription,
  type MediaRequest, type PhoneInstructional, type PhoneInstructionalDetail, type PhoneRoute, type PhoneRpc, type PhoneRpcMethod, type PhoneRpcReply, type PhoneVideo, type SignalMessage, type StreamStart,
} from '../../src/renderer/src/phone-link'
import {
  AUDIO_KBPS, closestQuality, CONVERTED_QUALITIES, isPlaybackQuality, QUALITY_SIZES,
  type ConvertedQuality, type PlaybackOptions, type PlaybackQuality,
} from '../../src/shared/playback-quality'
import { diagnoseFailure, failureAdvice, sdpCandidates, type FailureCause, type HostPlatform, type OutcomeReport } from '../../src/shared/phone-outcome'

// ---------- Small DOM helpers ----------

type Child = Node | string | null | undefined | false
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, unknown>> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value as EventListener)
    else if (key === 'class') element.className = String(value)
    else if (key in element && key !== 'list') (element as unknown as Record<string, unknown>)[key] = value
    else element.setAttribute(key, String(value))
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(child)
  return element
}
const app = document.getElementById('app')!
function show(...nodes: Node[]): void { app.replaceChildren(...nodes) }

function formatDuration(ms: number | null): string {
  if (!ms) return ''
  const minutes = Math.round(ms / 60_000)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}
function capitalised(text: string): string { return text.charAt(0).toUpperCase() + text.slice(1) }
function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60
  return `${hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm}:${String(ss).padStart(2, '0')}`
}

// ---------- Pairing ----------

const STORAGE_KEY = 'rolla-pairing-secret'
const fromAddress = new URLSearchParams(location.hash.slice(1)).get('k')
const secret = isPairingSecret(fromAddress) ? fromAddress : localStorage.getItem(STORAGE_KEY)
if (isPairingSecret(fromAddress)) localStorage.setItem(STORAGE_KEY, fromAddress)

// ---------- The connection to the computer running Rolla ----------

type Stage = 'signaling' | 'host-offline' | 'connecting' | 'connected' | 'failed' | 'refused'
let stage: Stage = 'signaling'
let stageDetail = ''
let socket: WebSocket | null = null
let connection: RTCPeerConnection | null = null
let rpcChannel: RTCDataChannel | null = null
let route: { route: PhoneRoute; rttMs: number | null; local: string | null; remote: string | null; protocol: string | null } | null = null
// The computer's name and kind, once known: kept so the next visit can name it before connecting.
const HOST_KEY = 'rolla-host'
let hostName: string | null = null
let hostKind: HostPlatform | null = null
try {
  const saved = JSON.parse(localStorage.getItem(HOST_KEY) ?? 'null') as { name?: unknown; platform?: unknown } | null
  if (typeof saved?.name === 'string' && saved.name) hostName = saved.name
  if (saved?.platform === 'mac' || saved?.platform === 'windows' || saved?.platform === 'linux' || saved?.platform === 'other') hostKind = saved.platform
} catch { /* nothing saved */ }
function rememberHost(name: string | null, platform: HostPlatform | null): void {
  if (name) hostName = name
  if (platform) hostKind = platform
  localStorage.setItem(HOST_KEY, JSON.stringify({ name: hostName, platform: hostKind }))
}
/** "your computer", or its name once known. */
function computer(): string { return hostName ?? 'your computer' }
let hostOnline = false
let failureCause: FailureCause | null = null
/** The connection whose outcome was last sent to the phone server: one report per connection. */
let reported: RTCPeerConnection | null = null
let lastReading: { peer: RTCPeerConnection; route: PhoneRoute } | null = null
let retries = 0
let nextRpc = 1
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
const stageListeners = new Set<() => void>()
function setStage(next: Stage, detail = ''): void {
  stage = next
  stageDetail = detail
  for (const listener of stageListeners) listener()
}

function connectSignaling(room: string, attempt = 0): void {
  socket = new WebSocket(signalUrl(location.origin, room, 'phone'))
  let ping: ReturnType<typeof setInterval> | undefined
  socket.onopen = () => { attempt = 0; ping = setInterval(() => socket?.readyState === WebSocket.OPEN && socket.send('ping'), 25_000) }
  socket.onmessage = event => {
    if (event.data === 'pong') return
    let message: { notice?: { type: string; online?: boolean }; data?: SignalMessage }
    try { message = JSON.parse(String(event.data)) as typeof message } catch { return }
    if (message.notice?.type === 'host') {
      hostOnline = message.notice.online === true
      if (!hostOnline) { if (stage !== 'connected') setStage('host-offline') }
      // The computer is (back) in the room: connect unless a connection is alive, or one is being made.
      else if (connection?.connectionState !== 'connected' && !(stage === 'connecting' && connection?.connectionState === 'new')) { retries = 0; void startPeer() }
    }
    if (message.data?.type === 'answer') void acceptAnswer(message.data)
    if (message.data?.type === 'refused') setStage('refused', message.data.reason)
  }
  socket.onclose = () => {
    clearInterval(ping)
    if (stage !== 'connected') setStage('signaling', navigator.onLine ? 'Trying again…' : "You're offline.")
    setTimeout(() => connectSignaling(room, attempt + 1), Math.min(20_000, 1000 * 2 ** attempt))
  }
}

async function startPeer(): Promise<void> {
  closePeer()
  setStage('connecting')
  const peer = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS })
  connection = peer
  const channel = peer.createDataChannel(RPC_CHANNEL)
  rpcChannel = channel
  channel.onopen = () => { if (connection === peer) { setStage('connected'); void refreshRoute() } }
  channel.onmessage = event => {
    const reply = JSON.parse(String(event.data)) as PhoneRpcReply
    const waiting = pending.get(reply.id)
    if (!waiting) return
    pending.delete(reply.id)
    if ('error' in reply) waiting.reject(new Error(reply.error))
    else waiting.resolve(reply.result)
  }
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
    if (peer.connectionState === 'connected') retries = 0
    if (peer.connectionState === 'disconnected') setStage('connecting', 'The connection dropped. Reconnecting…')
    if (peer.connectionState === 'connected') void refreshRoute()
  }
  await peer.setLocalDescription(await peer.createOffer())
  await iceGatheringDone(peer)
  if (connection !== peer) return
  const sdp = peer.localDescription!.sdp
  socket?.send(JSON.stringify({ data: { type: 'offer', sdp, proof: await signDescription(secret!, 'phone', sdp) } }))
  // No answer in time: the computer may have missed the offer.
  setTimeout(() => { if (connection === peer && peer.remoteDescription === null) void startPeer() }, 15_000)
}

async function acceptAnswer(message: Extract<SignalMessage, { type: 'answer' }>): Promise<void> {
  const peer = connection
  if (!peer || peer.remoteDescription) return
  if (!(await verifyDescription(secret!, 'host', message.sdp, message.proof))) { setStage('refused', "Something that isn't your computer answered. Scan the code in Rolla again."); closePeer(); return }
  if (message.platform) rememberHost(null, message.platform)
  await peer.setRemoteDescription({ type: 'answer', sdp: message.sdp })
}

function closePeer(): void {
  for (const waiting of pending.values()) waiting.reject(new Error('The connection to your computer closed.'))
  pending.clear()
  rpcChannel = null
  connection?.close()
  connection = null
  route = null
}

async function refreshRoute(): Promise<void> {
  const peer = connection
  if (peer?.connectionState === 'connected') {
    route = await connectionRoute(peer)
    failureCause = null
    // The pair in use can change in the first seconds: report it once two readings agree.
    if (route.route !== 'unknown' && lastReading?.peer === peer && lastReading.route === route.route) report(peer, { outcome: route.route, cause: null, host: hostKind ?? 'other' })
    lastReading = { peer, route: route.route }
  }
  for (const listener of stageListeners) listener()
}

/** Tells the phone server how a connection turned out, once (src/shared/phone-outcome.ts). */
function report(peer: RTCPeerConnection, outcome: OutcomeReport): void {
  if (reported === peer || socket?.readyState !== WebSocket.OPEN) return
  reported = peer
  socket.send(JSON.stringify({ report: outcome }))
}
setInterval(() => void refreshRoute(), 5000)

function rpc<M extends PhoneRpcMethod>(method: M, params: PhoneRpc[M]['params']): Promise<PhoneRpc[M]['result']> {
  const channel = rpcChannel
  if (!channel || channel.readyState !== 'open') return Promise.reject(new Error('Not connected to your computer.'))
  const id = nextRpc++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
    channel.send(JSON.stringify({ id, method, params }))
    setTimeout(() => { if (pending.delete(id)) reject(new Error('Your computer took too long to answer.')) }, 20_000)
  })
}

/** Opens a media channel. The computer sends only as many bytes as it is granted. */
function openMedia(request: MediaRequest, handlers: { onBytes: (bytes: ArrayBuffer) => void; onEnd: () => void; onError: (message: string) => void; onStatus?: (status: string) => void; onStart?: (start: StreamStart) => void; initialCredit: number }): { grant(bytes: number): void; close(): void; received(): number } {
  if (!connection || connection.connectionState === 'closed') { handlers.onError('Not connected to your computer.'); return { grant() {}, close() {}, received: () => 0 } }
  const channel = connection.createDataChannel(mediaLabel(request))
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

// ---------- Covers ----------

const coverCache = new Map<string, Promise<string | null>>()
let coversLoading = 0
const coverQueue: Array<() => void> = []
function cover(instructionalId: string): Promise<string | null> {
  let url = coverCache.get(instructionalId)
  if (!url) {
    url = new Promise<string | null>(resolve => {
      const run = () => {
        coversLoading++
        const parts: ArrayBuffer[] = []
        const done = (value: string | null) => { coversLoading--; coverQueue.shift()?.(); resolve(value) }
        openMedia({ kind: 'cover', instructionalId }, {
          initialCredit: 8 * 1024 * 1024,
          onBytes: bytes => parts.push(bytes),
          onEnd: () => done(URL.createObjectURL(new Blob(parts, { type: 'image/jpeg' }))),
          onError: () => { coverCache.delete(instructionalId); done(null) },
        })
      }
      if (coversLoading < 4) run()
      else coverQueue.push(run)
    })
    coverCache.set(instructionalId, url)
  }
  return url
}
const coverObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    const image = entry.target as HTMLImageElement
    coverObserver.unobserve(image)
    void cover(image.dataset.id!).then(url => { if (url) { image.src = url; image.classList.add('loaded') } })
  }
}, { rootMargin: '400px' })

// ---------- Screens ----------

type Screen = { name: 'library' } | { name: 'instructional'; id: string } | { name: 'player'; instructionalId: string; videoId: string; startMs: number | null }
let screen: Screen = { name: 'library' }
let library: PhoneInstructional[] | null = null
let search = ''
let player: StreamPlayer | null = null

function go(next: Screen, replace = false): void {
  if (replace) history.replaceState(next, '')
  else history.pushState(next, '')
  render(next)
}
window.addEventListener('popstate', event => render((event.state as Screen | null) ?? { name: 'library' }))

function routeLabel(): string {
  if (stage !== 'connected') return ''
  if (!route) return 'Connected'
  const kind = route.route === 'local-network' ? 'Same network' : route.route === 'direct' ? 'Direct' : route.route === 'relay' ? 'Relay' : 'Connected'
  return `${kind}${route.rttMs !== null ? ` · ${route.rttMs} ms` : ''}`
}

// Android browsers (Chrome, Edge, Samsung Internet) offer to install the page as an app: keep their
// offer and show an Install button in the library's bar. iPhone has no such offer; Rolla's dialog on
// the computer says how to add it to the Home Screen there.
interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let installPrompt: InstallPrompt | null = null
const installListeners = new Set<() => void>()
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  installPrompt = event as InstallPrompt
  for (const listener of installListeners) listener()
})
window.addEventListener('appinstalled', () => {
  installPrompt = null
  for (const listener of installListeners) listener()
})

function installButton(): HTMLElement {
  const button = h('button', { class: 'install', hidden: !installPrompt }, 'Install')
  button.addEventListener('click', () => {
    const offer = installPrompt
    if (!offer) return
    installPrompt = null
    button.hidden = true
    void offer.prompt().then(() => offer.userChoice).catch(() => undefined)
  })
  installListeners.clear()
  installListeners.add(() => { button.hidden = !installPrompt })
  return button
}

function header(title: string, back?: () => void): HTMLElement {
  const badge = h('span', { class: `route route-${route?.route ?? 'unknown'}` }, routeLabel())
  stageListeners.add(() => { badge.textContent = routeLabel(); badge.className = `route route-${route?.route ?? 'unknown'}` })
  return h('header', { class: 'bar' },
    back ? h('button', { class: 'back', onclick: back, 'aria-label': 'Back' }, '‹') : h('img', { class: 'mark', src: 'icon.svg', alt: '' }),
    h('h1', {}, title),
    !back && installButton(),
    badge,
  )
}

function statusScreen(): HTMLElement {
  const messages: Record<Stage, [string, string]> = {
    signaling: [`Finding ${computer()}…`, stageDetail || 'Connecting to Rolla.'],
    'host-offline': [`${capitalised(computer())} isn't reachable`, `Open Rolla on ${computer()} and make sure it is awake, with phone viewing on.`],
    connecting: [`Connecting to ${computer()}…`, stageDetail || 'This takes a few seconds.'],
    connected: ['Connected', ''],
    failed: [`Couldn't connect to ${computer()}`, failureAdvice(failureCause ?? 'unknown', computer(), hostKind)],
    refused: ["This phone isn't paired", stageDetail || `Scan the code in Rolla on ${computer()} again.`],
  }
  const [title, detail] = messages[stage]
  return h('div', { class: 'status' },
    h('img', { class: 'status-mark', src: 'icon.svg', alt: '' }),
    h('h2', {}, title),
    detail && h('p', {}, detail),
    (stage === 'failed' || stage === 'host-offline') && h('button', { class: 'primary', onclick: () => void startPeer() }, 'Try again'),
  )
}

function render(next: Screen): void {
  player?.stop()
  player = null
  screen = next
  // The player fills the screen when the phone is turned sideways (app.css).
  document.body.dataset.screen = next.name
  stageListeners.clear()
  if (!secret) {
    show(h('div', { class: 'status' },
      h('img', { class: 'status-mark', src: 'icon.svg', alt: '' }),
      h('h2', {}, 'Pair with your computer'),
      h('p', {}, 'Open Rolla on your computer, click Phone in the top bar, and scan the code with your camera.'),
    ))
    return
  }
  if (stage !== 'connected') {
    const view = statusScreen()
    show(view)
    // Back in touch: carry on where the player was, not where it was opened.
    stageListeners.add(() => { if (stage === 'connected') render(screen.name === 'player' ? { ...screen, startMs: null } : screen); else show(statusScreen()) })
    return
  }
  stageListeners.add(() => { if (stage !== 'connected' && stage !== 'connecting') render(screen) })
  if (next.name === 'library') renderLibrary()
  else if (next.name === 'instructional') void renderInstructional(next.id)
  else void renderPlayer(next)
}

function renderLibrary(): void {
  const list = h('div', { class: 'grid' })
  const fill = () => {
    if (!library) { list.replaceChildren(h('p', { class: 'muted' }, 'Loading your library…')); return }
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    const items = library.filter(item => words.every(word => item.title.toLowerCase().includes(word)))
    if (!items.length) { list.replaceChildren(h('p', { class: 'muted' }, library.length ? 'Nothing matches.' : `No instructionals on ${computer()} yet.`)); return }
    list.replaceChildren(...items.map(item => {
      const image = h('img', { class: 'cover', alt: '', 'data-id': item.id })
      if (item.hasCover) coverObserver.observe(image)
      const progress = item.durationMs ? Math.min(1, item.watchedMs / item.durationMs) : 0
      return h('button', { class: 'card', onclick: () => go({ name: 'instructional', id: item.id }) },
        h('div', { class: 'cover-box' }, image, progress > 0 && h('span', { class: 'progress', style: `width:${Math.round(progress * 100)}%` })),
        h('span', { class: 'title' }, item.favourite ? `★ ${item.title}` : item.title),
        h('span', { class: 'meta' }, `${item.videoCount} ${item.videoCount === 1 ? 'video' : 'videos'}${item.durationMs ? ` · ${formatDuration(item.durationMs)}` : ''}`),
      )
    }))
  }
  const input = h('input', { class: 'search', type: 'search', placeholder: 'Search instructionals', value: search, oninput: (event: Event) => { search = (event.target as HTMLInputElement).value; fill() } })
  show(header('Rolla'), h('main', { class: 'page' }, input, list))
  fill()
  if (!library) {
    rpc('library', {}).then(result => { library = result.instructionals; rememberHost(result.hostName, result.platform); if (screen.name === 'library') fill() }, (error: Error) => list.replaceChildren(h('p', { class: 'error' }, error.message)))
  }
}

const details = new Map<string, PhoneInstructionalDetail>()

async function renderInstructional(id: string): Promise<void> {
  const title = library?.find(item => item.id === id)?.title ?? ''
  const body = h('main', { class: 'page' }, h('p', { class: 'muted' }, 'Loading…'))
  show(header(title, () => history.back()), body)
  let detail: PhoneInstructionalDetail
  try {
    detail = await rpc('instructional', { id })
    details.set(id, detail)
  } catch (error) {
    const cached = details.get(id)
    if (!cached) { body.replaceChildren(h('p', { class: 'error' }, (error as Error).message)); return }
    detail = cached
  }
  if (screen.name !== 'instructional' || screen.id !== id) return
  body.replaceChildren(...detail.videos.map((video, index) => {
    const watched = video.watched.reduce((sum, [start, end]) => sum + end - start, 0)
    const fraction = video.durationMs ? Math.min(1, watched / video.durationMs) : 0
    const resume = resumePosition(video)
    return h('section', { class: 'volume' },
      h('button', { class: 'volume-head', onclick: () => go({ name: 'player', instructionalId: id, videoId: video.id, startMs: null }) },
        h('span', { class: 'play' }, '▶'),
        h('span', { class: 'volume-text' },
          h('span', { class: 'title' }, video.title || `Volume ${index + 1}`),
          h('span', { class: 'meta' }, [formatDuration(video.durationMs), fraction > 0.02 ? `${Math.round(fraction * 100)}% watched` : '', resume ? `resume at ${clock(resume / 1000)}` : ''].filter(Boolean).join(' · ')),
        ),
      ),
      video.chapters.length > 0 && h('ol', { class: 'chapters' }, ...video.chapters.map(chapter =>
        h('li', {}, h('button', { onclick: () => go({ name: 'player', instructionalId: id, videoId: video.id, startMs: chapter.startMs }) },
          h('span', { class: 'time' }, clock(chapter.startMs / 1000)), h('span', {}, chapter.title))),
      )),
    )
  }))
}

// ---------- Resume ----------

const RESUME_KEY = 'rolla-resume'
function resumes(): Record<string, number> { try { return JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, number> } catch { return {} } }
function resumePosition(video: PhoneVideo): number | null {
  const at = resumes()[video.id]
  return at && at > 15_000 && (!video.durationMs || at < video.durationMs - 30_000) ? at : null
}
function saveResume(videoId: string, ms: number): void {
  const all = resumes()
  all[videoId] = Math.round(ms)
  localStorage.setItem(RESUME_KEY, JSON.stringify(all))
}

// ---------- Picture quality ----------

/** "auto", or a quality the person picked. Remembered across videos. */
type QualityChoice = PlaybackQuality | 'auto'
const QUALITY_KEY = 'rolla-quality'
/** The quality Auto last settled on, to start the next video at. */
const AUTO_LEVEL_KEY = 'rolla-auto-quality'
const USUAL_QUALITIES: ConvertedQuality[] = ['360p', '480p', '720p']
function savedChoice(): QualityChoice {
  const value = localStorage.getItem(QUALITY_KEY)
  return value === 'auto' || isPlaybackQuality(value) ? value : 'auto'
}
function savedAutoLevel(): ConvertedQuality {
  const value = localStorage.getItem(AUTO_LEVEL_KEY)
  return (CONVERTED_QUALITIES as readonly unknown[]).includes(value) ? (value as ConvertedQuality) : '720p'
}
/** What a quality needs from the connection, in kbit/s. */
const needKbps = (quality: ConvertedQuality) => QUALITY_SIZES[quality].videoKbps + AUDIO_KBPS
const qualityLabel = (quality: QualityChoice) => (quality === 'original' ? 'Original' : quality === 'auto' ? 'Auto' : quality)

// ---------- The player ----------

type ManagedMediaSourceCtor = typeof MediaSource
declare global { interface Window { ManagedMediaSource?: ManagedMediaSourceCtor } }

/** How far ahead of the playhead to keep, and how much the computer may send at once. */
const AHEAD_SECONDS = 90
const CREDIT_STEP = 2 * 1024 * 1024

/**
 * Plays one video from the computer with Media Source Extensions (Managed Media Source on iPhone).
 * The computer converts it to the quality asked for as it sends it. Seeking outside what has arrived, or
 * switching quality, asks the computer for a new stream from that point.
 */
class StreamPlayer {
  private source: MediaSource
  private buffer: SourceBuffer | null = null
  private queue: ArrayBuffer[] = []
  private stream: ReturnType<typeof openMedia> | null = null
  private generation = 0
  private granted = 0
  private ended = false
  private stopped = false
  /** True while the buffer is being cleared for a new stream: nothing may be appended. */
  private resetting = false
  /** Where the next piece appended goes on the timeline: set before a stream's first piece. */
  private pendingOffset: number | null = null
  private bytesWindow: Array<[number, number]> = []
  private streamOpenedAt = 0
  // Throughput: bytes that arrived while the computer was allowed to send, over the time it was.
  private measureFrom = 0
  private lastEventAt = 0
  private busyMs = 0
  private busyBytes = 0
  /** Kbit/s the connection and the computer manage when the phone isn't holding them back; null until measured. */
  throughputKbps: number | null = null
  /** The quality asked for, and the one the computer says it is sending (the closest it can make). */
  requested: PlaybackQuality
  sending: PlaybackQuality | null = null

  constructor(
    private video: HTMLVideoElement,
    private info: PhoneVideo,
    quality: PlaybackQuality,
    private handlers: { onStatus(text: string): void; onQuality(sending: PlaybackQuality): void; onStall(): void },
  ) {
    this.requested = quality
    const Managed = window.ManagedMediaSource
    this.source = Managed ? new Managed() : new MediaSource()
    if (Managed) video.disableRemotePlayback = true
    video.src = URL.createObjectURL(this.source)
    video.addEventListener('seeking', this.onSeeking)
    video.addEventListener('timeupdate', this.topUp)
    video.addEventListener('waiting', this.onWaiting)
  }

  async start(startMs: number): Promise<void> {
    if (this.source.readyState !== 'open') await new Promise(resolve => this.source.addEventListener('sourceopen', resolve, { once: true }))
    if (this.info.durationMs) this.source.duration = this.info.durationMs / 1000
    this.buffer = this.source.addSourceBuffer(PLAYBACK_MIME)
    this.buffer.mode = 'segments'
    this.buffer.addEventListener('updateend', () => this.pump())
    await this.streamFrom(startMs)
    this.video.currentTime = startMs / 1000
  }

  stop(): void {
    this.stopped = true
    this.stream?.close()
    this.video.removeEventListener('seeking', this.onSeeking)
    this.video.removeEventListener('timeupdate', this.topUp)
    this.video.removeEventListener('waiting', this.onWaiting)
    this.video.removeAttribute('src')
    this.video.load()
  }

  /**
   * Switches to another quality. "soon": a second or so ahead of the playhead, keeping what is
   * buffered until then. "later": where the buffered video ends, so the switch is seamless (Auto
   * going up). "now": from the playhead, dropping what is buffered (Auto after a stall).
   */
  switchTo(quality: PlaybackQuality, when: 'now' | 'soon' | 'later'): void {
    this.requested = quality
    const time = this.video.currentTime
    const reach = this.streamReach()
    if (when === 'later' && reach - 1 > time + 5) void this.streamFrom(Math.floor((reach - 1) * 1000), true)
    else if (when !== 'now' && this.bufferedAhead() > 2) void this.streamFrom(Math.floor((time + 1.5) * 1000), true)
    else void this.streamFrom(Math.floor(time * 1000))
  }

  /** Mbit/s over the last few seconds. */
  rate(): number {
    const now = performance.now()
    this.bytesWindow = this.bytesWindow.filter(([at]) => now - at < 5000)
    return (this.bytesWindow.reduce((sum, [, bytes]) => sum + bytes, 0) * 8) / 5 / 1e6
  }

  /** Called once a second: folds the last second's throughput into throughputKbps. */
  sample(): void {
    if (this.busyMs > 250) {
      const kbps = (this.busyBytes * 8) / this.busyMs
      this.throughputKbps = this.throughputKbps === null ? kbps : this.throughputKbps * 0.7 + kbps * 0.3
    }
    this.busyMs = 0
    this.busyBytes = 0
  }

  bufferedAhead(): number {
    const time = this.video.currentTime
    const ranges = this.video.buffered
    for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= time + 0.3 && ranges.end(i) >= time) return ranges.end(i) - time
    return 0
  }

  /** Everything buffered comes from the current stream (and, after a quality switch, the one before), running on from streamStart. */
  private streamStart = 0
  private streamReach(): number {
    const ranges = this.video.buffered
    let end = this.streamStart
    for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= end + 0.5) end = Math.max(end, ranges.end(i))
    return end
  }

  /** A seek within what the current stream has sent, or just past it, waits for it; anywhere else starts a new stream. */
  private onSeeking = () => {
    if (this.stopped) return
    const time = this.video.currentTime
    if (time >= this.streamStart - 0.3 && time <= this.streamReach() + 3) return
    void this.streamFrom(Math.floor(time * 1000))
  }

  /** Playback ran out of video, not because of a seek or a stream just starting. */
  private onWaiting = () => {
    if (!this.stopped && !this.video.seeking && !this.resetting && performance.now() - this.streamOpenedAt > 4000) this.handlers.onStall()
  }

  /** Counts time and bytes toward throughput, but only while the computer had credit to send. */
  private account(bytes: number, outstandingBefore: number): void {
    const now = performance.now()
    if (now >= this.measureFrom && outstandingBefore > 64 * 1024) {
      this.busyMs += now - this.lastEventAt
      this.busyBytes += bytes
    }
    this.lastEventAt = now
  }

  /** Starts a stream at startMs. keepBefore: keep what is buffered before startMs (a quality switch), else start clean. */
  private async streamFrom(startMs: number, keepBefore = false): Promise<void> {
    const generation = ++this.generation
    if (!keepBefore) this.streamStart = startMs / 1000
    this.stream?.close()
    this.stream = null
    this.queue = []
    this.ended = false
    const buffer = this.buffer!
    this.resetting = true
    try {
      // Stop any half-appended piece of the old stream (abort also resets the parser, which may be
      // partway through a fragment) and drop what is buffered from where the new one starts, so
      // their pieces can't mix. abort() queues an updateend of its own, so wait until the buffer
      // really is idle rather than for the next event.
      const idle = async () => { while (buffer.updating) await new Promise(resolve => buffer.addEventListener('updateend', resolve, { once: true })) }
      if (this.source.readyState === 'open') buffer.abort()
      await idle()
      const from = keepBefore ? startMs / 1000 : 0
      const to = this.source.duration || Infinity
      if (buffer.buffered.length && buffer.buffered.end(buffer.buffered.length - 1) > from && to > from) { buffer.remove(from, to); await idle() }
      if (generation !== this.generation || this.stopped) return
    } catch (error) {
      if (generation === this.generation) this.handlers.onStatus(`Couldn't jump there: ${(error as Error).message}`)
      return
    } finally {
      if (generation === this.generation) this.resetting = false
    }
    // The computer's stream starts at 0; put it at startMs, or where the computer says it really starts.
    this.pendingOffset = startMs / 1000
    this.granted = CREDIT_STEP * 2
    this.streamOpenedAt = this.lastEventAt = performance.now()
    // The first moments of a stream are the computer starting ffmpeg, not the connection.
    this.measureFrom = this.streamOpenedAt + 2000
    if (!keepBefore) this.handlers.onStatus('Loading…')
    const stream = openMedia({ kind: 'play', videoId: this.info.id, startMs, quality: this.requested }, {
      initialCredit: this.granted,
      onStart: start => {
        if (generation !== this.generation) return
        this.pendingOffset = start.startMs / 1000
        this.sending = start.quality
        this.handlers.onQuality(start.quality)
      },
      onBytes: bytes => {
        if (generation !== this.generation) return
        this.account(bytes.byteLength, this.granted - (stream.received() - bytes.byteLength))
        this.bytesWindow.push([performance.now(), bytes.byteLength])
        this.queue.push(bytes)
        this.pump()
      },
      onEnd: () => { if (generation === this.generation) { this.ended = true; this.pump() } },
      onError: message => { if (generation === this.generation && !this.stopped) this.handlers.onStatus(`Stopped: ${message}`) },
      onStatus: status => { if (status === 'downloading') this.handlers.onStatus(`${capitalised(computer())} is downloading this video from the cloud…`) },
    })
    this.stream = stream
  }

  /** Appends what has arrived, a few pieces at a time. */
  private pump(): void {
    const buffer = this.buffer
    if (!buffer || buffer.updating || this.stopped || this.resetting) return
    if (!this.queue.length) {
      if (this.ended && this.source.readyState === 'open') { try { this.source.endOfStream() } catch { /* already ended */ } }
      return
    }
    let size = 0, count = 0
    while (count < this.queue.length && size < 512 * 1024) size += this.queue[count++].byteLength
    const pieces = this.queue.splice(0, count)
    const joined = new Uint8Array(size)
    let offset = 0
    for (const piece of pieces) { joined.set(new Uint8Array(piece), offset); offset += piece.byteLength }
    try {
      if (this.pendingOffset !== null) { buffer.timestampOffset = this.pendingOffset; this.pendingOffset = null }
      buffer.appendBuffer(joined)
      this.handlers.onStatus('')
    } catch (error) {
      if ((error as DOMException).name === 'QuotaExceededError') {
        // Full: forget what was watched more than half a minute ago, then try again.
        this.queue.unshift(joined.buffer)
        const before = this.video.currentTime - 30
        if (before > 1) buffer.remove(0, before)
        else setTimeout(() => this.pump(), 1000)
      } else this.handlers.onStatus(`Playback failed: ${(error as Error).message}`)
    }
    this.topUp()
  }

  /** Lets the computer send more once less than AHEAD_SECONDS is buffered and its last grant is mostly used. */
  private topUp = () => {
    if (!this.stream || this.ended) return
    const outstanding = this.granted - this.stream.received()
    if (outstanding < CREDIT_STEP && this.bufferedAhead() < AHEAD_SECONDS) {
      this.account(0, outstanding)
      this.granted += CREDIT_STEP
      this.stream.grant(CREDIT_STEP)
    }
  }
}

async function renderPlayer(target: Extract<Screen, { name: 'player' }>): Promise<void> {
  let detail = details.get(target.instructionalId)
  if (!detail) {
    try { detail = await rpc('instructional', { id: target.instructionalId }); details.set(detail.id, detail) } catch (error) { show(header('Rolla', () => history.back()), h('p', { class: 'error' }, (error as Error).message)); return }
  }
  const index = detail.videos.findIndex(video => video.id === target.videoId)
  const info = detail.videos[index]
  if (!info) { history.back(); return }
  const next = detail.videos[index + 1]
  const startMs = target.startMs ?? resumePosition(info) ?? 0

  const video = h('video', { class: 'video', controls: true, playsInline: true, autoplay: true })
  video.setAttribute('playsinline', '')
  const statusLine = h('p', { class: 'player-status' })
  const stats = h('p', { class: 'stats' })
  const chapterList = h('ol', { class: 'chapters player-chapters' }, ...info.chapters.map(chapter =>
    h('li', { 'data-start': String(chapter.startMs) }, h('button', { onclick: () => { video.currentTime = chapter.startMs / 1000; void video.play() } },
      h('span', { class: 'time' }, clock(chapter.startMs / 1000)), h('span', {}, chapter.title)))))
  const speeds = [0.75, 1, 1.25, 1.5, 1.75, 2]
  const speed = h('select', { class: 'speed', 'aria-label': 'Speed', onchange: () => { video.playbackRate = Number(speed.value) } }, ...speeds.map(value => h('option', { value: String(value), selected: value === 1 }, `${value}×`)))
  const nextButton = next ? h('button', { class: 'primary next', hidden: true, onclick: () => go({ name: 'player', instructionalId: detail!.id, videoId: next.id, startMs: 0 }, true) }, `Next: ${next.title}`) : null

  // Quality: Auto, or one the person picks. Until the computer says what it can make of this video,
  // ask for the choice as it is: the computer sends the closest it can.
  let choice = savedChoice()
  let autoLevel = savedAutoLevel()
  let options: PlaybackOptions | null = null
  const offered = (): ConvertedQuality[] => (options?.qualities.length ? options.qualities : USUAL_QUALITIES)
  const wanted = (): PlaybackQuality => {
    if (choice === 'auto') return options ? closestQuality(offered(), autoLevel) : autoLevel
    if (!options || (choice === 'original' && options.original)) return choice
    return closestQuality(offered(), choice === 'original' ? '1080p' : choice)
  }
  const quality = h('select', { class: 'speed quality', 'aria-label': 'Quality', onchange: () => {
    choice = quality.value as QualityChoice
    localStorage.setItem(QUALITY_KEY, choice)
    lastSwitch = performance.now()
    if (wanted() !== current.requested) current.switchTo(wanted(), 'soon')
    fillQualities()
  } })
  const fillQualities = () => {
    const sending = current.sending
    const items: Array<[QualityChoice, string]> = [
      ['auto', choice === 'auto' && sending ? `Auto (${qualityLabel(sending)})` : 'Auto'],
      ...[...offered()].reverse().map((value): [QualityChoice, string] => [value, value]),
      ...(options?.original ? [['original', 'Original'] as [QualityChoice, string]] : []),
    ]
    if (!items.some(([value]) => value === choice)) items.push([choice, qualityLabel(choice)])
    quality.replaceChildren(...items.map(([value, label]) => h('option', { value, selected: value === choice }, label)))
  }
  let lastSwitch = performance.now()
  /** Auto moves one step down, or up; the next video starts where it settled. */
  const autoStep = (step: -1 | 1, when: 'now' | 'soon' | 'later') => {
    const levels = offered()
    const at = levels.indexOf(current.sending as ConvertedQuality)
    const target = levels[(at < 0 ? levels.indexOf(closestQuality(levels, autoLevel)) : at) + step]
    if (!target) return
    autoLevel = target
    localStorage.setItem(AUTO_LEVEL_KEY, target)
    lastSwitch = performance.now()
    current.switchTo(target, when)
  }

  show(
    header(detail.title, () => history.back()),
    h('div', { class: 'player' }, video),
    h('main', { class: 'page player-page' },
      h('h2', { class: 'video-title' }, info.title),
      h('div', { class: 'controls' },
        h('button', { onclick: () => { video.currentTime = Math.max(0, video.currentTime - 10) } }, '−10 s'),
        h('button', { onclick: () => { video.currentTime = video.currentTime + 10 } }, '+10 s'),
        speed,
        quality,
      ),
      statusLine,
      nextButton,
      info.chapters.length ? chapterList : null,
      stats,
    ),
  )

  const current: StreamPlayer = new StreamPlayer(video, info, wanted(), {
    onStatus: text => { statusLine.textContent = text },
    onQuality: () => fillQualities(),
    onStall: () => {
      if (choice === 'auto') autoStep(-1, 'now')
      else if (choice !== offered()[0]) statusLine.textContent = `The connection can't keep up with ${qualityLabel(choice)}. Try Auto or a lower quality.`
    },
  })
  player = current
  fillQualities()
  void rpc('playback', { videoId: info.id }).then(result => { options = result; fillQualities() }).catch(() => undefined)
  await current.start(startMs)
  void video.play().catch(() => undefined)

  // What was watched goes back to the computer, so Rolla there shows it too.
  let rangeStart: number | null = null
  let last = video.currentTime
  const flush = () => {
    if (rangeStart !== null && last - rangeStart > 1) void rpc('record', { videoId: info.id, startMs: Math.round(rangeStart * 1000), endMs: Math.round(last * 1000) }).catch(() => undefined)
    rangeStart = null
  }
  let lastSaved = 0
  video.addEventListener('timeupdate', () => {
    const time = video.currentTime
    if (!video.paused && !video.seeking) {
      if (rangeStart === null || Math.abs(time - last) > 2) { flush(); rangeStart = time }
      last = time
      if (time - rangeStart > 30) { flush(); rangeStart = time }
    }
    if (Math.abs(time - lastSaved) > 5) { lastSaved = time; saveResume(info.id, time * 1000) }
    // Highlight the chapter that is playing.
    let active: Element | null = null
    for (const item of chapterList.children) if (Number((item as HTMLElement).dataset.start) / 1000 <= time + 0.5) active = item
    for (const item of chapterList.children) item.classList.toggle('active', item === active)
  })
  video.addEventListener('pause', flush)
  video.addEventListener('seeking', flush)
  video.addEventListener('ended', () => { flush(); saveResume(info.id, 0); if (nextButton) nextButton.hidden = false })
  video.addEventListener('playing', () => { if (nextButton) nextButton.hidden = true })
  window.addEventListener('pagehide', flush, { once: true })

  const tick = setInterval(() => {
    if (player !== current) { clearInterval(tick); flush(); return }
    current.sample()
    // Auto: step down before the video runs out if the connection is slower than this quality
    // needs; step up, where the buffered video ends, once the buffer is full and the connection has
    // plenty to spare. Never more often than every 10 s down or 30 s up.
    const sending = current.sending
    const throughput = current.throughputKbps
    if (choice === 'auto' && sending && sending !== 'original' && !video.paused && throughput !== null) {
      const levels = offered()
      const at = levels.indexOf(sending)
      const since = performance.now() - lastSwitch
      const ahead = current.bufferedAhead()
      if (at > 0 && since > 10_000 && ahead < 8 && throughput < needKbps(sending)) autoStep(-1, 'soon')
      else if (at >= 0 && at < levels.length - 1 && since > 30_000 && ahead > 45 && throughput > 1.8 * needKbps(levels[at + 1])) autoStep(1, 'later')
    }
    const made = sending ? `${qualityLabel(sending)}${sending !== 'original' && options?.encoders[sending] ? ` by ${options.encoders[sending]}` : ''}` : ''
    stats.textContent = [routeLabel(), made, `${current.rate().toFixed(1)} Mbit/s`, throughput !== null ? `can do ${(throughput / 1000).toFixed(1)}` : '', `${Math.round(current.bufferedAhead())} s buffered`, route ? `${route.local ?? '?'}→${route.remote ?? '?'} ${route.protocol ?? ''}` : ''].filter(Boolean).join(' · ')
  }, 1000)
}

// ---------- Start ----------

if ('serviceWorker' in navigator) void navigator.serviceWorker.getRegistrations().then(list => list.forEach(registration => void registration.unregister()))
history.replaceState(screen, '')
render(screen)
if (secret) {
  void roomForSecret(secret).then(room => connectSignaling(room))
  // Coming back to the app after the phone slept: reconnect if the connection is gone.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (socket?.readyState !== WebSocket.OPEN) socket?.close()
    if (connection && ['failed', 'closed', 'disconnected'].includes(connection.connectionState)) void startPeer()
  })
}
