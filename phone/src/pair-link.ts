// The phone's half of pairing with a computer (src/shared/phone-pairing.ts says how it works).
import { iceGatheringDone, PHONE_ICE_SERVERS, RPC_CHANNEL, sdpFingerprints, signalUrl, signDescription, verifyDescription, type PairingRpc, type PhoneRpcReply, type SignalMessage } from '../../src/renderer/src/phone-link'
import { diagnoseFailure, failureAdvice, sdpCandidates, type HostPlatform, type OutcomeReport } from '../../src/shared/phone-outcome'
import { commitmentTo, isKey, isPairingResult, matchingNumber, newKey, PAIRING_MINUTES, roomForCode, type PhonePairing } from '../../src/shared/phone-pairing'
import { allowed } from './consent'
import type { Platform } from './platform'

export interface Paired { pairing: PhonePairing; hostName: string; platform: HostPlatform | null }

const NO_SUCH_CODE = "No computer is showing that code. Check it, and that Rolla's Phone window is still open on your computer."

/** Pairs with the computer showing a code. onNumber: the number to compare, for a typed code (no token). Aborting the signal gives up. */
export async function pairWith(platform: Platform, target: { server: string; code: string; token: string | null }, onNumber: (number: string) => void, signal: AbortSignal): Promise<Paired> {
  const { server, code, token } = target
  const peer = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS })
  const channel = peer.createDataChannel(RPC_CHANNEL)
  const socket = new WebSocket(signalUrl(server, await roomForCode(code), 'phone'))
  let stop: (error: Error) => void = () => undefined
  // Whatever ends pairing early rejects this, and with it whichever step is under way.
  const ended = new Promise<never>((_, reject) => { stop = reject })
  ended.catch(() => undefined)
  const step = <T>(work: Promise<T>, ms: number, late: string): Promise<T> => {
    const timer = setTimeout(() => stop(new Error(late)), ms)
    return Promise.race([work, ended]).finally(() => clearTimeout(timer))
  }
  signal.addEventListener('abort', () => stop(new Error('Stopped.')), { once: true })
  let hostKind: HostPlatform | null = null
  try {
    let missing: ReturnType<typeof setTimeout> | undefined
    const hostThere = new Promise<void>(resolve => {
      const answered = new Promise<Extract<SignalMessage, { type: 'answer' }>>(answer => {
        socket.onmessage = event => {
          let message: { notice?: { type: string; online?: boolean }; data?: SignalMessage }
          try { message = JSON.parse(String(event.data)) as typeof message } catch { return }
          if (message.notice?.type === 'host') {
            clearTimeout(missing)
            // The computer joins the code's room as it shows the code: give it a moment.
            if (message.notice.online) resolve()
            else missing = setTimeout(() => stop(new Error(NO_SUCH_CODE)), 5000)
          }
          if (message.data?.type === 'refused') stop(new Error(message.data.reason))
          if (message.data?.type === 'answer') answer(message.data)
        }
      })
      void answered.then(async message => {
        if (token !== null && !(await verifyDescription(token, 'host', message.sdp, message.proof))) { stop(new Error("Something that isn't your computer answered. Get a new code and try again.")); return }
        hostKind = message.platform ?? null
        await peer.setRemoteDescription({ type: 'answer', sdp: message.sdp })
      })
    })
    socket.onclose = () => { if (channel.readyState !== 'open') stop(new Error(navigator.onLine ? "Couldn't reach Rolla's phone server. Try again." : "You're offline. Connect to Wi-Fi or mobile data first.")) }
    const open = new Promise<void>(resolve => { channel.onopen = () => resolve() })
    peer.onconnectionstatechange = () => {
      if (peer.connectionState !== 'failed') return
      const cause = diagnoseFailure(sdpCandidates(peer.localDescription?.sdp ?? ''), sdpCandidates(peer.remoteDescription?.sdp ?? ''))
      void platform.network().catch(() => 'unknown' as const).then(network => {
        const outcome: OutcomeReport = { outcome: 'failed', cause, host: hostKind ?? 'other', client: platform.kind, network }
        if (allowed('count') && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ report: outcome }))
        stop(new Error(failureAdvice(cause, 'your computer', hostKind)))
      })
    }
    await peer.setLocalDescription(await peer.createOffer())
    await step(Promise.all([iceGatheringDone(peer), hostThere]), 20_000, "Couldn't reach Rolla's phone server. Try again.")
    const sdp = peer.localDescription!.sdp
    socket.send(JSON.stringify({ data: { type: 'offer', sdp, proof: token === null ? null : await signDescription(token, 'phone', sdp) } satisfies SignalMessage }))
    await step(open, 45_000, 'Your computer took too long to answer. Try again.')

    const ask = requests(channel, () => stop(new Error('The connection to your computer closed. Try again.')))
    const me = { name: platform.deviceName, kind: platform.kind }
    let result: unknown
    if (token !== null) result = await step(ask('scanned', me), 20_000, 'Your computer took too long to answer. Try again.')
    else {
      const nonce = newKey()
      const { nonce: theirs } = await step(ask('start', { ...me, commitment: await commitmentTo(nonce) }), 20_000, 'Your computer took too long to answer. Try again.')
      if (!isKey(theirs)) throw new Error("Couldn't pair. Update Rolla on both, then try again.")
      const number = await matchingNumber(
        { phone: sdpFingerprints(peer.localDescription!.sdp), computer: sdpFingerprints(peer.remoteDescription!.sdp) },
        { phone: nonce, computer: theirs },
      )
      const answer = ask('reveal', { nonce })
      onNumber(number)
      result = await step(answer, PAIRING_MINUTES * 60_000, 'The code ran out. Get a new one in Rolla on your computer.')
    }
    if (!isPairingResult(result)) throw new Error("Couldn't pair. Update Rolla on both, then try again.")
    return { pairing: { server, room: result.room, device: result.device, key: result.key }, hostName: result.hostName, platform: hostKind }
  } finally {
    socket.onclose = null
    socket.close()
    channel.onclose = null
    peer.close()
  }
}

/** Requests over the pairing connection. */
function requests(channel: RTCDataChannel, closed: () => void) {
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  let next = 1
  channel.onclose = closed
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
