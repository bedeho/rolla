// The room on the phone server where a phone meets the computers signed in to the same Rolla account. It
// says which of them are there, and why the others aren't, and a computer that doesn't know the phone yet
// lets it in there (src/shared/phone-pairing.ts). One that does, because the phone came with a code before
// it was signed in, hears there that they belong together.
import { signalUrl, type SignalMessage } from '../../src/renderer/src/phone-link'
import { ACCOUNT_ROOM, readComputers, sessionProtocols, type AccountComputer } from '../../src/shared/phone-signal'
import type { PhonePairing } from '../../src/shared/phone-pairing'
import { introduceTo } from './pair-link'
import type { Platform } from './platform'
import type { SavedLibrary } from './saved'

/** The server's close code for a session that no longer works. */
const SIGNED_OUT = 4401
/** How long after a computer couldn't let the phone in before it is asked again. */
const ASK_AGAIN_MS = 15_000

export interface AccountRoomEvents {
  /** Whether this computer knows the phone as signed in to the account. */
  knows(room: string): boolean
  /** How the phone reaches this computer, if it came with a code. */
  pairing(room: string): PhonePairing | null
  /** A computer let the phone in. */
  letIn(library: SavedLibrary): void
  /** What is known of the computers changed. */
  changed(): void
  /** The session no longer works. */
  signedOut(): void
}

export class AccountRoom {
  /** The account's computers, or null until the server has said. */
  computers: AccountComputer[] | null = null
  /** Why a computer couldn't let the phone in, last time. */
  problem = ''
  private socket: WebSocket | null = null
  private left = false
  private attempt = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly introductions = new Map<string, ReturnType<typeof introduceTo>>()

  constructor(private readonly platform: Platform, private readonly server: string, private readonly session: string, private readonly events: AccountRoomEvents) { this.enter() }

  private enter(): void {
    if (this.left) return
    const socket = new WebSocket(signalUrl(this.server, ACCOUNT_ROOM, 'phone'), sessionProtocols(this.session))
    this.socket = socket
    let ping: ReturnType<typeof setInterval> | undefined
    socket.onopen = () => { this.attempt = 0; ping = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send('ping') }, 25_000) }
    socket.onmessage = event => {
      if (event.data === 'pong') return
      let message: { notice?: { type?: unknown; computers?: unknown }; computer?: unknown; data?: SignalMessage }
      try { message = JSON.parse(String(event.data)) as typeof message } catch { return }
      if (message.notice?.type === 'computers') {
        this.computers = readComputers(message.notice.computers)
        this.meet()
        this.events.changed()
      }
      if (message.notice?.type === 'signed-out') { this.leave(); this.events.signedOut(); return }
      if (typeof message.computer === 'string' && message.data) this.introductions.get(message.computer)?.heard(message.data)
    }
    socket.onclose = event => {
      clearInterval(ping)
      if (this.left) return
      if (event.code === SIGNED_OUT) { this.leave(); this.events.signedOut(); return }
      // What it last said may no longer be so.
      this.computers = null
      this.events.changed()
      this.timer = setTimeout(() => this.enter(), Math.min(20_000, 1000 * 2 ** this.attempt++))
    }
  }

  /** Asks each computer that doesn't know this phone, and is there, to let it in. */
  meet(): void {
    for (const { room, online } of this.computers ?? []) {
      if (!online || this.introductions.has(room) || this.events.knows(room)) continue
      const introduction = introduceTo(this.platform, this.server, this.events.pairing(room), offer => { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ computer: room, data: offer })) })
      this.introductions.set(room, introduction)
      // Another may have been started in its place: what became of this one no longer matters.
      const over = () => this.left || this.introductions.get(room) !== introduction
      introduction.library.then(library => {
        if (over()) return
        this.introductions.delete(room)
        this.problem = ''
        this.events.letIn(library)
      }, (error: Error) => {
        if (over()) return
        this.problem = error.message
        this.events.changed()
        setTimeout(() => { if (!over()) { this.introductions.delete(room); this.meet() } }, ASK_AGAIN_MS)
      })
    }
  }

  /** Asks again now, after a failure. */
  tryAgain(): void {
    this.problem = ''
    for (const introduction of this.introductions.values()) introduction.stop()
    this.introductions.clear()
    this.wake()
    this.meet()
  }

  /** Back in Rolla after the phone slept: a connection that broke off is made again now rather than in a while. */
  wake(): void {
    if (this.left || this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) return
    clearTimeout(this.timer)
    this.attempt = 0
    this.enter()
  }

  /** Tells the account's computers that this phone signed out, or deleted the account, so that they look again. */
  tellChanged(): void { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ changed: true })) }

  leave(): void {
    this.left = true
    clearTimeout(this.timer)
    for (const introduction of this.introductions.values()) introduction.stop()
    this.introductions.clear()
    this.socket?.close()
  }
}
