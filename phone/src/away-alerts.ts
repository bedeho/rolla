// When a room of the phone server alerts phones that its computer went away, or that it is back, and what
// the alerts say. Apart from worker.ts, which only runs on Cloudflare, so that it can be tested.
import type { AwayReason, HostNotice } from '../../src/shared/phone-signal'

/** How a computer stands, as an alert tells it. */
export type Standing = 'there' | 'needs-account' | AwayReason

/** From what phones in the room are told. Null: the computer is done with the room, and there is nothing more to tell. */
export function standingOf(notice: HostNotice): Standing | null {
  if (notice.ended) return null
  if (notice.online) return 'there'
  return notice.needsAccount ? 'needs-account' : notice.away?.reason ?? 'offline'
}

/** there: what the phones were last alerted of, or saw for themselves as they asked for alerts. changedAt: since when it is otherwise. */
export interface Told { there: boolean; changedAt: number | null }

/** A computer on its way to sleep can lose its connection and make it again: it counts as back once it stays. */
const BACK_MS = 10_000

/**
 * What to do now that the computer is there or isn't. tell: alert the phones. at: when to look again, if
 * nothing happens before. One that is back within awayMs, as after an update of Rolla, is never told of.
 */
export function nextAlert(told: Told, there: boolean, now: number, awayMs: number): { told: Told; tell: boolean; at: number | null } {
  if (told.there === there) return { told: { there, changedAt: null }, tell: false, at: null }
  const changedAt = told.changedAt ?? now
  const at = changedAt + (there ? Math.min(BACK_MS, awayMs) : awayMs)
  return now >= at ? { told: { there, changedAt: null }, tell: true, at: null } : { told: { there: told.there, changedAt }, tell: false, at }
}

/** The words on the phone's lock screen. They go through Apple, so they name neither the computer nor the person. */
export interface Alert { title: string; body: string }
export const ALERTS: Readonly<Record<Standing, Alert>> = {
  there: { title: 'Your computer is back', body: 'You can watch on your phone again.' },
  closed: { title: 'Rolla was closed on your computer', body: 'Open it there to watch on your phone.' },
  asleep: { title: 'Your computer went to sleep', body: 'Wake it to watch on your phone.' },
  off: { title: 'Phone viewing was turned off', body: 'Turn it on in Rolla on your computer to watch on your phone.' },
  offline: { title: 'Your computer can’t be reached', body: 'It may be off or without internet.' },
  'needs-account': { title: 'Rolla was signed out on your computer', body: 'Sign in there to watch on your phone.' },
}
