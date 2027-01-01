// The phone's half of being let into a library (src/shared/phone-pairing.ts says how it works): with a
// code, or by being signed in to the computer's account.
// Either way it is a connection to the computer that serves nothing but that.
import {
  iceGatheringDone, mediaLabel, PHONE_ICE_SERVERS, RPC_CHANNEL, sdpFingerprints, signalUrl, signDescription, verifyDescription,
  type PairingRpc, type PhoneRpcReply, type SignalMessage,
} from '../../src/renderer/src/phone-link'
import { diagnoseFailure, failureAdvice, sdpCandidates, type HostPlatform, type OutcomeReport } from '../../src/shared/phone-outcome'
import { commitmentTo, isKey, isPairingResult, libraryId, matchingNumber, newKey, PAIRING_MINUTES, readCodeOffer, roomForCode, type CodeOffer, type PairingResult, type PhonePairing } from '../../src/shared/phone-pairing'
import { readHostNotice, type AwayReason } from '../../src/shared/phone-signal'
import { allowed } from './consent'
import type { Platform } from './platform'
import { libraryOf, type SavedLibrary } from './saved'

export interface Code { server: string; code: string; /** From a scanned code; null for a typed one. */ token: string | null }

const CODE_ENDED = 'This code no longer works. Each works once, for a limited time. Get a new one from Rolla on the computer.'
const AWAY: Record<AwayReason, string> = {
  asleep: 'The computer with this library is asleep. Try again once it is awake.',
  closed: 'Rolla is closed on the computer with this library. Try again once it is open.',
  off: 'Phone viewing is turned off on the computer with this library.',
  offline: 'The computer with this library can’t be reached. Try again once it is on.',
}
const TOO_LONG = 'The computer took too long to answer. Try again.'
const NO_SERVER = 'Couldn’t reach Rolla’s server. Try again.'
const NO_INTERNET = 'This phone has no internet. Check Wi-Fi or mobile data.'
const MISMATCH = 'Couldn’t connect. Update Rolla on both, then try again.'

/** How offers and answers get to the computer and back. */
interface Signalling {
  /** Resolves once the computer is there. */
  there: Promise<void>
  /** key: what both sides sign with, or null when there is nothing to. */
  key: string | null
  /** The phone's key from before, which shows the computer which of the phones it knows this is. */
  known?: PhonePairing | null
  send(offer: SignalMessage): void
  report?(outcome: OutcomeReport): void
}
interface Reached {
  ask<M extends keyof PairingRpc>(method: M, params: PairingRpc[M]['params'], ms?: number): Promise<PairingRpc[M]['result']>
  cover(instructionalId: string): Promise<Blob | null>
  ends: { phone: string; computer: string }
  platform: HostPlatform | null
  closed: boolean
}

/** Connects to a computer that has no key for this phone yet. */
class Introduction {
  private readonly peer = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS })
  private readonly channel = this.peer.createDataChannel(RPC_CHANNEL)
  private stopWith: (error: Error) => void = () => undefined
  /** Whatever ends it early rejects this, and with it whichever step is under way. */
  private readonly ended = new Promise<never>((_, reject) => { this.stopWith = reject })
  private hostKind: HostPlatform | null = null
  private readonly gotAnswer: (message: Extract<SignalMessage, { type: 'answer' }>) => void
  private readonly answer: Promise<Extract<SignalMessage, { type: 'answer' }>>
  closed = false

  constructor(private readonly platform: Platform) {
    this.ended.catch(() => undefined)
    let got: typeof this.gotAnswer = () => undefined
    this.answer = new Promise(resolve => { got = resolve })
    this.gotAnswer = got
  }

  stop(error: Error): void { this.stopWith(error) }
  close(): void { this.closed = true; this.channel.onclose = null; this.peer.close(); this.stopWith(new Error('Stopped.')) }

  step<T>(work: Promise<T>, ms: number, late: string): Promise<T> {
    const timer = setTimeout(() => this.stop(new Error(late)), ms)
    return Promise.race([work, this.ended]).finally(() => clearTimeout(timer))
  }

  heard(data: SignalMessage | undefined): void {
    if (data?.type === 'refused') this.stop(new Error(data.reason))
    if (data?.type === 'answer') this.gotAnswer(data)
  }

  async reach({ there, key, known, send, report }: Signalling): Promise<Reached> {
    const { peer, channel } = this
    void this.answer.then(async message => {
      if (key !== null && !(await verifyDescription(key, 'host', message.sdp, message.proof))) { this.stop(new Error('Something that isn’t your computer answered. Get a new code and try again.')); return }
      this.hostKind = message.platform ?? null
      await peer.setRemoteDescription({ type: 'answer', sdp: message.sdp })
    }).catch((error: Error) => this.stop(error))
    const open = new Promise<void>(resolve => { channel.onopen = () => resolve() })
    peer.onconnectionstatechange = () => {
      if (peer.connectionState !== 'failed') return
      const cause = diagnoseFailure(sdpCandidates(peer.localDescription?.sdp ?? ''), sdpCandidates(peer.remoteDescription?.sdp ?? ''))
      void this.platform.network().catch(() => 'unknown' as const).then(network => {
        if (allowed('count')) report?.({ outcome: 'failed', cause, host: this.hostKind ?? 'other', client: this.platform.kind, network })
        this.stop(new Error(failureAdvice(cause, 'the computer', this.hostKind)))
      })
    }
    await peer.setLocalDescription(await peer.createOffer())
    await this.step(Promise.all([iceGatheringDone(peer), there]), 20_000, NO_SERVER)
    const sdp = peer.localDescription!.sdp
    const signer = key ?? known?.key ?? null
    send({ type: 'offer', sdp, proof: signer === null ? null : await signDescription(signer, 'phone', sdp), ...(known?.device ? { device: known.device } : {}) })
    await this.step(open, 45_000, TOO_LONG)
    const requests = this.requests()
    const isClosed = () => this.closed
    return {
      ask: (method, params, ms = 20_000) => this.step(requests(method, params), ms, TOO_LONG),
      cover: id => this.cover(id),
      ends: { phone: sdpFingerprints(peer.localDescription!.sdp), computer: sdpFingerprints(peer.remoteDescription!.sdp) },
      platform: this.hostKind,
      get closed() { return isClosed() },
    }
  }

  private requests() {
    const { channel } = this
    const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
    let next = 1
    channel.onclose = () => { this.closed = true; this.stop(new Error('The connection to the computer closed. Try again.')) }
    channel.onmessage = event => {
      let reply: PhoneRpcReply
      try { reply = JSON.parse(String(event.data)) as PhoneRpcReply } catch { return }
      const request = waiting.get(reply.id)
      waiting.delete(reply.id)
      if ('error' in reply) request?.reject(new Error(reply.error))
      else request?.resolve(reply.result)
    }
    return <M extends keyof PairingRpc>(method: M, params: PairingRpc[M]['params']) => new Promise<PairingRpc[M]['result']>((resolve, reject) => {
      const id = next++
      waiting.set(id, { resolve: resolve as (value: unknown) => void, reject })
      channel.send(JSON.stringify({ id, method, params }))
    })
  }

  /** The cover of an instructional in the library a code opens, or null. */
  private cover(instructionalId: string): Promise<Blob | null> {
    return new Promise(resolve => {
      const channel = this.peer.createDataChannel(mediaLabel({ kind: 'cover', instructionalId }))
      channel.binaryType = 'arraybuffer'
      const parts: ArrayBuffer[] = []
      channel.onopen = () => channel.send(`credit:${8 * 1024 * 1024}`)
      channel.onmessage = event => {
        if (typeof event.data !== 'string') parts.push(event.data as ArrayBuffer)
        else if (event.data === 'end') { resolve(new Blob(parts, { type: 'image/jpeg' })); channel.close() }
        else if (event.data.startsWith('error:')) { resolve(null); channel.close() }
      }
      channel.onclose = () => resolve(null)
    })
  }
}

/** A code that works, and the connection to its computer, which stays until it is used or closed. */
export interface OpenedCode {
  offer: CodeOffer
  /** Whether the connection is gone, as after the phone slept: open the code again. */
  readonly closed: boolean
  cover(instructionalId: string): Promise<Blob | null>
  /** Uses the code. onNumber: the number to compare, for a typed code from Rolla 0.3.19 or older. */
  take(onNumber: (number: string) => void): Promise<SavedLibrary>
  close(): void
}

/** Looks up a code: what it opens. Aborting the signal gives up. Fails with a message for the person. */
export async function openCode(platform: Platform, { server, code, token }: Code, signal: AbortSignal): Promise<OpenedCode> {
  const introduction = new Introduction(platform)
  const socket = new WebSocket(signalUrl(server, await roomForCode(code), 'phone'))
  const close = () => { socket.onclose = null; socket.close(); introduction.close() }
  signal.addEventListener('abort', close, { once: true })
  try {
    let missing: ReturnType<typeof setTimeout> | undefined
    const there = new Promise<void>(resolve => {
      socket.onmessage = event => {
        let message: { notice?: unknown; data?: SignalMessage }
        try { message = JSON.parse(String(event.data)) as typeof message } catch { return }
        const notice = readHostNotice(message.notice)
        if (notice) {
          clearTimeout(missing)
          // The computer joins the code's room as it shows the code: give it a moment.
          if (notice.online) resolve()
          else missing = setTimeout(() => introduction.stop(new Error(notice.away ? AWAY[notice.away.reason] : CODE_ENDED)), notice.away || notice.ended ? 0 : 4000)
        }
        introduction.heard(message.data)
      }
    })
    socket.onclose = () => introduction.stop(new Error(navigator.onLine ? NO_SERVER : NO_INTERNET))
    const reached = await introduction.reach({
      there, key: token,
      send: offer => socket.send(JSON.stringify({ data: offer })),
      report: outcome => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ report: outcome })) },
    })
    // The code's room has done its part.
    socket.onclose = null
    socket.close()
    // Rolla 0.3.19 and older don't know the question.
    const offer = await reached.ask('look', {}).then(readCodeOffer, (error: Error) => { if (reached.closed) throw error; return { kind: 'pair' as const } })
    if (!offer) throw new Error(MISMATCH)
    return { offer, get closed() { return reached.closed }, cover: reached.cover, take: onNumber => take(platform, reached, { server, offer, token }, onNumber), close }
  } catch (error) { close(); throw error }
}

async function take(platform: Platform, { ask, ends, platform: hostKind }: Reached, { server, offer, token }: { server: string; offer: CodeOffer; token: string | null }, onNumber: (number: string) => void): Promise<SavedLibrary> {
  const me = { name: platform.deviceName, kind: platform.kind }
  let result: unknown
  if (offer.kind === 'device') result = await ask('accept', { kind: platform.kind })
  else if (token !== null) result = await ask('scanned', me)
  else {
    const nonce = newKey()
    const { nonce: theirs } = await ask('start', { ...me, commitment: await commitmentTo(nonce) })
    if (!isKey(theirs)) throw new Error(MISMATCH)
    const number = await matchingNumber(ends, { phone: nonce, computer: theirs })
    const answer = ask('reveal', { nonce }, PAIRING_MINUTES * 60_000)
    onNumber(number)
    result = await answer
  }
  return libraryOf(server, await checked(result), hostKind)
}

/** What a computer let the phone in with. Rolla 0.3.19 and older don't say what the library is known by: it goes by the one room they have. */
async function checked(result: unknown): Promise<PairingResult & { library: string }> {
  if (!isPairingResult(result)) throw new Error(MISMATCH)
  return { ...result, library: result.library ?? await libraryId(result.room) }
}

/** Has one of the account's computers let this phone in. known: how the phone reaches it already, having come with a code. send: passes an offer on to it, in the account's room. */
export function introduceTo(platform: Platform, server: string, known: PhonePairing | null, send: (offer: SignalMessage) => void): { library: Promise<SavedLibrary>; heard(data: SignalMessage): void; stop(): void } {
  const introduction = new Introduction(platform)
  const library = (async () => {
    try {
      const reached = await introduction.reach({ there: Promise.resolve(), key: null, known, send })
      const result = await reached.ask('signedIn', { name: platform.deviceName, kind: platform.kind })
      return libraryOf(server, await checked(result), reached.platform, true)
    } finally { introduction.close() }
  })()
  return { library, heard: data => introduction.heard(data), stop: () => introduction.close() }
}
