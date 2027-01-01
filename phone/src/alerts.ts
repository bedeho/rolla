// Alerts on this phone when a computer of the person's own goes away and when it is back, also while Rolla
// is closed: the phone server sends them (worker.ts), as only it knows then. Off until the person turns them on.
//
// The phone asks for them in the room of each of its own computers, and again now and then, as the server
// forgets a phone that stops asking. What it asked for is kept, so that a room can also be told to stop
// after its library is gone, or once there is internet again.
import { allow, allowed } from './consent'
import type { Platform } from './platform'
import { isOwn, type SavedLibrary } from './saved'

/** on, off: as the person chose. blocked: they want them, and the phone's own settings don't let Rolla show any. */
export type AlertsState = 'on' | 'off' | 'blocked'

/** One room that was asked, at the server it is on. */
interface Asked { server: string; room: string; token: string; at: number }
const KEY = 'rolla-alerts-asked'
/** How long until a room is asked again. */
export const ASK_AGAIN_MS = 12 * 3600_000
const TIMEOUT_MS = 8000

let platform: Platform
let libraries: () => readonly SavedLibrary[] = () => []
let tell: () => void = () => undefined
let permission: 'ask' | 'allowed' | 'blocked' = 'ask'
/** Whether each server sends alerts to this kind of phone, once it has said. */
const servers = new Map<string, boolean>()

function readAsked(): Asked[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Array<Partial<Asked> | null>
    return saved.filter((item): item is Asked => typeof item?.server === 'string' && typeof item.room === 'string' && typeof item.token === 'string' && typeof item.at === 'number')
  } catch { return [] }
}
const keepAsked = (asked: readonly Asked[]): void => localStorage.setItem(KEY, JSON.stringify(asked))

/** The person's own computers whose server sends alerts. */
const reachable = () => libraries().flatMap(library => (isOwn(library) && library.pairing && servers.get(library.pairing.server) ? [library.pairing] : []))

/** Null: there are none to be had, for this library or any. */
export function alertsState(library?: SavedLibrary | null): AlertsState | null {
  if (!platform?.alerts || !(library ? reachable().some(pairing => pairing.room === library.pairing?.room) : reachable().length)) return null
  return !allowed('alerts') ? 'off' : permission === 'blocked' ? 'blocked' : 'on'
}

/** changed: what alertsState says may be different. */
export function setUpAlerts(on: Platform, own: () => readonly SavedLibrary[], changed: () => void): void {
  platform = on
  libraries = own
  tell = changed
  if (!platform.alerts) return
  platform.onReturn(() => void syncAlerts())
  void syncAlerts()
}

/** Asks the person, if the phone hasn't yet, and turns alerts on. False: the phone doesn't let Rolla show any, which only its settings can change. */
export async function turnAlertsOn(): Promise<boolean> {
  if (!platform.alerts) return false
  permission = await platform.alerts.permission()
  if (permission === 'ask') permission = (await platform.alerts.ask()) ? 'allowed' : 'blocked'
  allow('alerts', true)
  tell()
  void syncAlerts()
  return permission === 'allowed'
}
export function turnAlertsOff(): void {
  allow('alerts', false)
  // At once, also without internet: the phone takes none any more.
  void platform.alerts?.stop().catch(() => undefined)
  tell()
  void syncAlerts()
}
export const openAlertSettings = (): void => platform.alerts?.settings()

async function serverSends(server: string): Promise<void> {
  if (servers.has(server)) return
  try {
    const answer = await (await fetch(`${server}/status`, { signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit' })).json() as { alerts?: Record<string, unknown> }
    // A server from before alerts says nothing of them.
    servers.set(server, answer.alerts?.[platform.kind] === true)
  } catch { /* asked again next time */ }
}

/** Whether the server took it. One that no longer knows the room has nothing to stop. */
async function post({ server, room }: { server: string; room: string }, token: string, on: boolean): Promise<boolean> {
  try {
    const { status } = await fetch(`${server}/alerts/${room}`, { method: 'POST', body: JSON.stringify({ token, on }), signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit' })
    return status === 204 || (!on && status === 404)
  } catch { return false }
}

let syncing: Promise<void> | null = null
let next: Promise<void> | null = null
/** Has the phone server alert this phone of exactly the computers it should. One at a time: asked for meanwhile, it is done once more. */
export function syncAlerts(): Promise<void> {
  if (!platform?.alerts) return Promise.resolve()
  if (syncing) return next ??= syncing.then(() => { next = null; return syncAlerts() })
  syncing = sync().catch((error: unknown) => console.warn('[alerts]', error)).finally(() => { syncing = null })
  return syncing
}

async function sync(): Promise<void> {
  const { alerts } = platform
  if (!alerts) return
  const before = [permission, alertsState()].join()
  permission = await alerts.permission()
  await Promise.all([...new Set(libraries().flatMap(library => (isOwn(library) && library.pairing ? [library.pairing.server] : [])))].map(serverSends))
  if (before !== [permission, alertsState()].join()) tell()

  const wanted = allowed('alerts') && permission === 'allowed' ? reachable() : []
  let asked = readAsked()
  const same = (a: { server: string; room: string }, b: { server: string; room: string }) => a.server === b.server && a.room === b.room
  for (const old of asked.filter(item => !wanted.some(pairing => same(pairing, item)))) {
    if (await post(old, old.token, false)) keepAsked(asked = asked.filter(item => item !== old))
  }
  if (!wanted.length) return
  const token = await alerts.address()
  for (const { server, room } of wanted) {
    const last = asked.find(item => same(item, { server, room }))
    if (last && last.token === token && Date.now() - last.at < ASK_AGAIN_MS && Date.now() >= last.at) continue
    if (await post({ server, room }, token, true)) keepAsked(asked = [...asked.filter(item => item !== last), { server, room, token, at: Date.now() }])
  }
}
