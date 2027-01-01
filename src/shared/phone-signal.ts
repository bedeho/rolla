// What a computer, a phone and the phone server (phone/src/worker.ts) say to each other to find each
// other, apart from the offers and answers the server only passes on (phone-link.ts).
//
// Rooms. A computer waits in a room of its own for phones that signed in. Each device that came with a code
// gets another, so that it never learns where the others meet the computer, and removing it leaves nothing
// of that to find. Under a code it waits in a room named after the code. And every
// computer and phone signed in to one Rolla account meets in the account's room, whose name only the
// server knows: it finds it from the session.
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
 * away: why it isn't, and since when; not there when the server never saw it in this room. ended: what the
 * room was for is over, the code or the device's access, and the computer won't come back to it.
 */
export interface HostNotice { type: 'host'; online: boolean; needsAccount?: boolean; away?: Away; ended?: true }

/** One computer signed in to the account, by the room it waits in for its phones. */
export interface AccountComputer { room: string; online: boolean; away?: Away }
/** What the server tells someone in the account's room. signed-out: the session no longer works. account-changed: a phone signed out, was removed on another computer, or deleted the account. */
export type AccountNotice = { type: 'computers'; computers: AccountComputer[] } | { type: 'signed-out' } | { type: 'account-changed' }

/**
 * The server's close code for a computer that came into a room (done=true in the address) only to say that
 * what it was for is over, as it couldn't when that happened. It tells the computer that it was heard.
 */
export const ROOM_ENDED = 4002

/** What a computer tells its room. away null: it is back. done: what this room is for is over. ended, in the account's room: the sessions of phones that were removed, which the server hangs up on. */
export type HostMessage = { away: Exclude<AwayReason, 'offline'> | null } | { done: true } | { ended: string[] }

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
  return { type: 'host', online: notice.online === true, ...(notice.needsAccount === true ? { needsAccount: true } : {}), ...(away ? { away } : {}), ...(notice.ended === true ? { ended: true } : {}) }
}

/** The account's computers as they came over the network. */
export function readComputers(value: unknown): AccountComputer[] {
  return (Array.isArray(value) ? value as Array<Partial<AccountComputer> | null> : []).flatMap(item => {
    if (typeof item?.room !== 'string' || !isRoom(item.room)) return []
    const away = readAway(item.away)
    return [{ room: item.room, online: item.online === true, ...(away ? { away } : {}) }]
  })
}

/**
 * Asks for alerts on this phone when a room's computer goes away and when it is back, or for none any more
 * (POST /alerts/<room>). token: what Apple calls Rolla on this phone.
 */
export interface AlertRequest { token: string; on: boolean }
export function readAlertRequest(value: unknown): AlertRequest | null {
  const request = value as Partial<AlertRequest> | null | undefined
  return typeof request?.token === 'string' && /^[0-9a-f]{32,256}$/i.test(request.token) && typeof request.on === 'boolean' ? { token: request.token.toLowerCase(), on: request.on } : null
}

/** A room's name, as it goes in the address. */
export const isRoom = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value)
