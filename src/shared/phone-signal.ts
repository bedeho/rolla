// What a computer, a phone and the phone server (phone/src/worker.ts) say to each other to find each
// other, apart from the offers and answers the server only passes on (phone-link.ts).
//
// Rooms. A computer waits in a room of its own for the phones that have a key to it. Under a code, for
// pairing or an invite, it waits in a room named after the code. And every computer and phone signed in
// to one Rolla account meets in the account's room, whose name only the server knows: it finds it from
// the session.
//
// A page cannot put a header on a WebSocket, and an address ends up in logs, so the session goes as one
// of the protocols the WebSocket offers.

export const SIGNAL_PROTOCOL = 'rolla'
const SESSION_PREFIX = 'session.'
/** In place of a room's name in the address: the room of the session's account. */
export const ACCOUNT_ROOM = 'account'

/** The protocols a WebSocket offers to say whose it is. session: the Rolla account's, or null while signed out. */
export const sessionProtocols = (session: string | null): string[] => [SIGNAL_PROTOCOL, ...(session ? [`${SESSION_PREFIX}${session}`] : [])]

/** The session among the protocols a WebSocket offered, as the request's header lists them. */
export function sessionIn(offered: string | null): string | null {
  const session = offered?.split(',').map(protocol => protocol.trim()).find(protocol => protocol.startsWith(SESSION_PREFIX))
  return session?.slice(SESSION_PREFIX.length) || null
}

/**
 * Why a computer isn't there. It says itself when it goes to sleep, when Rolla is closed and when phone
 * viewing is turned off. offline: it went without a word, so it may be off or without internet.
 */
export type AwayReason = 'asleep' | 'closed' | 'off' | 'offline'
export const AWAY_REASONS: readonly AwayReason[] = ['asleep', 'closed', 'off', 'offline']
/** since: ms since 1970, by the server's clock. */
export interface Away { reason: AwayReason; since: number }

/**
 * Whether the computer is in its room. needsAccount: it is, but its owner has to sign up in Rolla first.
 * away: why it isn't, and since when. Not there when the server never saw it in this room, or the code
 * the room is for has ended.
 */
export interface HostNotice { type: 'host'; online: boolean; needsAccount?: boolean; away?: Away }

/** One computer signed in to the account, by the room it waits in for its phones. */
export interface AccountComputer { room: string; online: boolean; away?: Away }
/** What the server tells someone in the account's room. signed-out: the session no longer works. account-changed: a phone signed out or deleted the account. */
export type AccountNotice = { type: 'computers'; computers: AccountComputer[] } | { type: 'signed-out' } | { type: 'account-changed' }

/** What a computer tells its room. away null: it is back. done: the code this room is for has ended. */
export type HostMessage = { away: Exclude<AwayReason, 'offline'> | null } | { done: true }

const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/** Why a computer is away, as it came over the network, or null. */
export function readAway(value: unknown): Away | null {
  const away = value as Partial<Away> | null | undefined
  return away && AWAY_REASONS.includes(away.reason as AwayReason) && time(away.since) ? { reason: away.reason as AwayReason, since: away.since } : null
}

/** A host notice as it came over the network. An older server's has no `away`. */
export function readHostNotice(value: unknown): HostNotice | null {
  const notice = value as Partial<HostNotice> | null | undefined
  if (notice?.type !== 'host') return null
  const away = readAway(notice.away)
  return { type: 'host', online: notice.online === true, ...(notice.needsAccount === true ? { needsAccount: true } : {}), ...(away ? { away } : {}) }
}

/** The account's computers as they came over the network. */
export function readComputers(value: unknown): AccountComputer[] {
  return (Array.isArray(value) ? value as Array<Partial<AccountComputer> | null> : []).flatMap(item => {
    if (typeof item?.room !== 'string' || !isRoom(item.room)) return []
    const away = readAway(item.away)
    return [{ room: item.room, online: item.online === true, ...(away ? { away } : {}) }]
  })
}

/** A room's name, as it goes in the address. */
export const isRoom = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value)
