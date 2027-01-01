// What a room of the phone server tells phones about its computer, from who is connected to it and what
// it remembers. Apart from worker.ts, which only runs on Cloudflare, so that it can be tested.
import type { Away, HostNotice } from '../../src/shared/phone-signal'

/** Why a computer that left is away. until: when to forget it. */
export interface Remembered extends Away { until: number }

/** Whether a computer last heard from then still counts as there. */
export const isLive = (heardAt: number, now: number, silentMs: number): boolean => now - heardAt <= silentMs

/**
 * live: the computers connected to the room; waiting is one whose owner has no account. remembered: what
 * is known of the room's computer since it said goodbye, or left without.
 */
export function noticeOf(live: ReadonlyArray<{ role: 'host' | 'waiting' }>, remembered: ReadonlyMap<string, Remembered>, now: number): HostNotice {
  const why = remembered.get('')
  // It said that it was going to sleep or closing: its connection may outlast that by a while.
  const away = why && why.until > now ? { reason: why.reason, since: why.since } : undefined
  const online = !away && live.some(host => host.role === 'host')
  return {
    type: 'host', online,
    ...(!online && !away && live.some(host => host.role === 'waiting') ? { needsAccount: true } : {}),
    ...(away ? { away } : {}),
  }
}
