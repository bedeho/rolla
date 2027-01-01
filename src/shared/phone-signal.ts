// How a computer says whose it is when it joins a room of the phone server (phone/src/worker.ts), and
// what the server tells phones about it.
//
// A page cannot put a header on a WebSocket, and an address ends up in logs, so the session goes as one
// of the protocols the WebSocket offers.

export const SIGNAL_PROTOCOL = 'rolla'
const SESSION_PREFIX = 'session.'

/** The protocols a computer's WebSocket offers. session: its Rolla account's, or null while signed out. */
export const hostProtocols = (session: string | null): string[] => [SIGNAL_PROTOCOL, ...(session ? [`${SESSION_PREFIX}${session}`] : [])]

/** The session among the protocols a WebSocket offered, as the request's header lists them. */
export function sessionIn(offered: string | null): string | null {
  const session = offered?.split(',').map(protocol => protocol.trim()).find(protocol => protocol.startsWith(SESSION_PREFIX))
  return session?.slice(SESSION_PREFIX.length) || null
}

/** needsAccount: the computer is there, but its owner has to sign up in Rolla first. */
export interface HostNotice { type: 'host'; online: boolean; needsAccount?: boolean }
