// Sends alerts to iPhones through Apple's push service (APNs), for worker.ts. Apart from it so that it can
// be tested.
//
// Apple wants HTTP/2. A deployed Worker's fetch is said to speak it to servers that do, but Cloudflare
// doesn't document that, and `wrangler dev` can't: GET /alerts/check says whether it works (README.md).
import type { Alert } from './away-alerts'

/** What signs for Rolla: a key made in the Apple Developer account. */
export interface ApnsKey {
  /** The .p8 file's text. */
  key: string
  keyId: string
  teamId: string
}
/** Where Apple takes them. Builds from a Mac with Xcode have addresses of the sandbox; those from the App Store don't. */
export interface ApnsServers { production: string; sandbox: string }

/** One phone. sandbox: which of Apple's servers knows it, once that is known. */
export interface ApnsPhone { token: string; sandbox?: boolean }
/** gone: Rolla isn't on that phone any more, or the address never was one. failed: why Apple didn't take it. */
export type ApnsResult = { sent: true; sandbox: boolean } | { gone: true } | { failed: string }

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const encoded = (value: object): string => base64url(new TextEncoder().encode(JSON.stringify(value)))

/** Apple takes a signature for an hour, and turns down a sender who makes new ones more often than every 20 minutes. */
export const SIGNATURE_MS = 40 * 60_000

/** What proves to Apple who is sending. */
export async function signature({ key, keyId, teamId }: ApnsKey, now: number): Promise<string> {
  const der = Uint8Array.from(atob(key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), char => char.charCodeAt(0))
  const signer = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const text = `${encoded({ alg: 'ES256', kid: keyId })}.${encoded({ iss: teamId, iat: Math.floor(now / 1000) })}`
  const signed = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, new TextEncoder().encode(text))
  return `${text}.${base64url(new Uint8Array(signed))}`
}

export interface ApnsAlert extends Alert {
  /** Alerts of the same thread replace each other on the phone: what was true before is of no use. */
  thread: string
  sound: boolean
}
/** An alert that couldn't be delivered for this long, as to a phone that is off, is dropped. */
const KEPT_S = 12 * 3600
const TIMEOUT_MS = 10_000

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Sends an alert to one phone. app: the app's bundle id. */
export async function sendAlert(phone: ApnsPhone, alert: ApnsAlert, { signed, servers, app, send = fetch, retryMs = 2000 }: { signed: string; servers: ApnsServers; app: string; send?: typeof fetch; retryMs?: number }): Promise<ApnsResult> {
  const post = async (sandbox: boolean): Promise<{ status: number; reason: string }> => {
    try {
      const answer = await send(`${sandbox ? servers.sandbox : servers.production}/3/device/${phone.token}`, {
        method: 'POST',
        headers: {
          authorization: `bearer ${signed}`, 'apns-topic': app, 'apns-push-type': 'alert', 'apns-priority': '10',
          'apns-expiration': String(Math.floor(Date.now() / 1000) + KEPT_S), 'apns-collapse-id': alert.thread,
        },
        body: JSON.stringify({ aps: { alert: { title: alert.title, body: alert.body }, 'thread-id': alert.thread, ...(alert.sound ? { sound: 'default' } : {}) } }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const text = await answer.text()
      let reason: unknown
      try { reason = (JSON.parse(text || '{}') as { reason?: unknown }).reason } catch { /* not from Apple */ }
      return { status: answer.status, reason: typeof reason === 'string' ? reason : '' }
    } catch (error) { return { status: 0, reason: error instanceof Error ? error.message : String(error) } }
  }
  const tryPost = async (sandbox: boolean) => {
    const first = await post(sandbox)
    if (first.status !== 0 && first.status !== 429 && first.status < 500) return first
    await wait(retryMs)
    return post(sandbox)
  }
  // An address of one of the two is no address at the other.
  const order = phone.sandbox === undefined ? [false, true] : [phone.sandbox, !phone.sandbox]
  for (const sandbox of order) {
    const { status, reason } = await tryPost(sandbox)
    if (status === 200) return { sent: true, sandbox }
    if (status === 410) return { gone: true }
    if (status !== 400 || reason !== 'BadDeviceToken') return { failed: `${status || 'no answer'}${reason ? ` ${reason}` : ''}` }
  }
  return { gone: true }
}
