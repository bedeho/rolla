// What a room of the phone server tells phones about its computer, from who is connected to it and what
// it remembers. Apart from worker.ts, which only runs on Cloudflare, so that it can be tested.
import type { Away, HostNotice } from '../../src/shared/phone-signal'

/** Why a computer that left is away, or that it is done with the room. until: when to forget it. */
export type Remembered = (Away | { ended: true }) & { until: number }

/** Whether a computer last heard from then still counts as there. */
export const isLive = (heardAt: number, now: number, silentMs: number): boolean => now - heardAt <= silentMs

/**
 * live: the computers connected to the room; waiting is one whose owner has no account. remembered: what
 * is known of the room's computer since it said goodbye, or left without.
 */
export function noticeOf(live: ReadonlyArray<{ role: 'host' | 'waiting' }>, remembered: ReadonlyMap<string, Remembered>, now: number): HostNotice {
  const saved = remembered.get('')
  const why = saved && saved.until > now ? saved : undefined
  if (why && 'ended' in why) return { type: 'host', online: false, ended: true }
  // It said that it was going to sleep or closing: its connection may outlast that by a while.
  const away = why && { reason: why.reason, since: why.since }
  const online = !away && live.some(host => host.role === 'host')
  return {
    type: 'host', online,
    ...(!online && !away && live.some(host => host.role === 'waiting') ? { needsAccount: true } : {}),
    ...(away ? { away } : {}),
  }
}

/** One connection of a computer, as its room knows it. account: what the credits server calls its account, or '' where it couldn't be asked or there are no accounts. */
export interface HostConnection { role: 'host' | 'waiting'; computer: string; account: string }

/**
 * Whether someone who comes as the room's computer is turned away. A room's name is known to everyone who
 * was let into it once, so a computer that is there isn't put out by one with another account, or by one
 * whose account isn't known: after the credits server was out of reach, a computer may have to wait until
 * its own earlier connection is given up.
 */
export const isImpostor = (host: HostConnection, live: readonly HostConnection[]): boolean =>
  live.some(other => other.role === 'host' && other.computer === host.computer && other.account !== host.account)

/** Whether what a connection says of its computer counts: one without an account speaks for it only while none with one is there. */
export const isHeard = (host: HostConnection, live: readonly HostConnection[]): boolean =>
  host.role === 'host' || !live.some(other => other.role === 'host' && other.computer === host.computer)
