// Rolla's phone server: runs the signaling rooms that introduce a phone to the computer running Rolla
// (the host), tells phones whether that computer is there, and counts how the connections turn out. The
// page behind the QR code (public/) comes from wrangler's assets.
//
// A computer stays connected to a room of its own while phone viewing is on, named after a hash of a
// secret on it, to one for each device that has its own, and to one for each code it has given out, named
// after the code (src/shared/phone-pairing.ts).
// A phone joins, and the room passes the two sides' WebRTC offer and answer between them. It never sees
// video, the library or a key. In a computer's own room and a device's both sides sign their descriptions
// and check each other's signature.
//
// The room of an account (/signal/account) is where a phone finds its owner's computers after signing in
// with the same email address. Both sides say who they are with their session, which this asks the
// credits server about. Nothing but that vouches for the phone, so this server is trusted there.
//
// Whether a computer is there (src/shared/phone-signal.ts): it says so itself when it goes to sleep or
// Rolla is closed. One that goes quiet without a word counts as gone after HOST_SILENT_SECONDS. The room
// remembers why and since when, for ROOM_MEMORY_DAYS or until its code ends. A computer that is done with
// a room, as when a device was removed, says that too, later if it can't at the time. Who may speak for a
// computer: presence.ts.
//
// Alerts (away-alerts.ts, apns.ts): a phone can ask a room, with POST /alerts/<room>, to be alerted when its
// computer goes away and when it is back, also while Rolla is closed on the phone. The room then keeps what
// Apple calls the app on that phone, for ALERT_DAYS after it last asked. GET /status says whether this
// server can send alerts, and GET /alerts/check, with the STATS_TOKEN secret, whether Apple takes them.
//
// Counting (src/shared/phone-outcome.ts): a phone reports through its room how its connection turned
// out, and can say once that a relay would help it. The count keeps only the day, the outcome, the
// cause of a failure, the kind of computer and of phone, and Wi-Fi or mobile data: no addresses,
// rooms or anything else that could tell one person from another. GET /stats, with the STATS_TOKEN
// secret, shows the totals.
//
// Connecting phones needs a Rolla account (REQUIRE_ACCOUNT). A computer without a good session is let in
// only to wait: it is sent nothing of a phone's, and phones are told that it needs an account.
//
// GET /status tells anyone what there is: where to read about a relay, and the apps' store pages.
// GET /status/<room> tells whoever knows a room's name whether its computer is there.
//
// Errors go to Sentry when SENTRY_DSN is set (src/shared/worker-sentry.ts), with each room's name
// taken out of the path first.
import * as Sentry from '@sentry/cloudflare'
import { DurableObject } from 'cloudflare:workers'
import { isOutcomeReport, type OutcomeReport } from '../../src/shared/phone-outcome'
import { ACCOUNT_ROOM, isRoom, readAlertRequest, ROOM_ENDED, sessionIn, SIGNAL_PROTOCOL, type AccountComputer, type AccountNotice, type AlertRequest, type AwayReason, type HostNotice } from '../../src/shared/phone-signal'
import { workerSentryOptions } from '../../src/shared/worker-sentry'
import { sendAlert, signature, SIGNATURE_MS, type ApnsAlert, type ApnsKey, type ApnsPhone, type ApnsResult } from './apns'
import { ALERTS, nextAlert, standingOf, type Told } from './away-alerts'
import { isHeard, isImpostor, isLive, noticeOf, type Remembered } from './presence'

interface Env {
  ROOMS: DurableObjectNamespace<SignalRoomObject>
  STATS: DurableObjectNamespace<ConnectionStatsObject>
  ALERTS: DurableObjectNamespace<AlertSenderObject>
  /** The credits server (server/), which holds the accounts. */
  CREDITS?: Fetcher
  /** "true": a computer needs a Rolla account to connect phones. "false": anyone's may, for a server without accounts. */
  REQUIRE_ACCOUNT: string
  MAX_PHONES_PER_ROOM: string
  MAX_COMPUTERS_PER_ACCOUNT: string
  MAX_MESSAGE_BYTES: string
  /** How long a computer may be silent before it counts as gone. */
  HOST_SILENT_SECONDS: string
  /** How long a room remembers when its computer was last there. */
  ROOM_MEMORY_DAYS: string
  /** How long a computer has to be away before phones are alerted. */
  ALERT_AFTER_SECONDS: string
  /** How often a room looks for a computer gone silent when only alerts depend on it. */
  ALERT_CHECK_SECONDS: string
  /** How long after a phone last asked for alerts it gets them. */
  ALERT_DAYS: string
  /** Apple's push service, and its sandbox. */
  APNS_URL: string
  APNS_SANDBOX_URL: string
  /** The iPhone app's bundle id. */
  IOS_APP_ID: string
  /** The key that alerts are sent with, its id and the Apple team it belongs to: secrets, set by each deploy. Without them there are no alerts. */
  APNS_KEY_P8?: string
  APNS_KEY_ID?: string
  APNS_TEAM_ID?: string
  /** Pages the phones are told of (GET /status). Empty: there is none yet. */
  RELAY_PAGE: string
  IOS_APP_PAGE: string
  ANDROID_APP_PAGE: string
  /** A secret (`wrangler secret put STATS_TOKEN`). Without it, /stats is not served. */
  STATS_TOKEN?: string
  /** Where error reports go: a Sentry project's DSN, set by each deploy. Unset or empty: none are sent. */
  SENTRY_DSN?: string
}

/** A room's name could let someone join it, so reports say only that a room was asked for. */
const hideRoom = (path: string) => path.replace(/\/(signal|status|alerts)\/[^/?#\s]+/g, '/$1/:room')
const sentryOptions = (env: Env) => workerSentryOptions({ worker: 'phone', dsn: env.SENTRY_DSN, hidePath: hideRoom })

/** How long the credits server gets to say whose a session is. */
const ACCOUNT_CHECK_MS = 5000
const DAY_MS = 24 * 3_600_000
/** Outcome reports one phone connection may send: one per connection attempt, with room for retries. */
const REPORTS_PER_SOCKET = 4
/** Carries what the credits server calls the session of a phone or computer to the account's room. */
const SESSION_HEADER = 'Rolla-Session'
/** Close codes. Replaced: a newer connection of the same computer took its place, which it must not try to win back. */
const REPLACED = 4000, SILENT = 4001, SIGNED_OUT = 4401

function positive(value: string, name: string): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${name} must be a positive whole number.`)
  return number
}

/** waiting: a computer without an account. */
type Role = 'host' | 'waiting' | 'phone'
type Attachment =
  /** computer: which one it is in an account's room, by the name of its own room; '' elsewhere. account: what the credits server calls its account, or ''. until: when the code the room is for ends. over: it said the room is done with, or went silent. session: what the credits server calls its session, in an account's room. */
  | { role: 'host' | 'waiting'; computer: string; account: string; joined: number; until: number | null; over?: boolean; session: string | null }
  /** session: the same of the phone's. */
  | { role: 'phone'; id: string; reports: number; interested?: boolean; session: string | null }
type HostAttachment = Extract<Attachment, { computer: string }>

const AWAY = 'away:'
/** Before what Apple calls the app on a phone that asked for alerts. */
const ALERT = 'alert:'
/** What the phones that asked were last alerted of. */
const TOLD = 'told'
/** until: when it gets no more, unless it asks again. */
interface AlertPhone { until: number; sandbox?: boolean }

/** Sends to a connection, unless it is just closing: then nobody is left to hear it. */
function tell(socket: WebSocket, message: object): void {
  try { socket.send(JSON.stringify(message)) } catch { /* It is closing. */ }
}

class SignalRoomObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Keep-alive pings are answered without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    // Settled by the Worker below: a computer that asked to be the host may be one that waits.
    const params = new URL(request.url).searchParams
    const role = params.get('role') as Role
    const pair = new WebSocketPair()
    const [client, server] = [pair[0], pair[1]]
    const session = request.headers.get(SESSION_HEADER)
    if (role === 'host' || role === 'waiting') {
      const computer = params.get('computer') ?? ''
      const host: HostAttachment = { role, computer, account: params.get('account') ?? '', joined: Date.now(), until: Number(params.get('until')) || null, session }
      await this.dropSilent()
      if (params.get('done') === 'true') {
        if (isImpostor(host, this.liveHosts()) || !isHeard(host, this.liveHosts())) return new Response('Another computer is in this room', { status: 409 })
        // It only came to say so. Closing with this code tells it that it was heard.
        this.ctx.acceptWebSocket(server, [role])
        server.serializeAttachment({ ...host, over: true } satisfies Attachment)
        await this.end(host)
        server.close(ROOM_ENDED, 'The room has ended')
        return this.welcome(request, client)
      }
      if (role === 'host') {
        if (isImpostor(host, this.liveHosts())) return new Response('Another computer is in this room', { status: 409 })
        // One connection per computer: a reconnecting one replaces its old connection.
        for (const socket of this.computers()) if (this.hostOf(socket).computer === computer) socket.close(REPLACED, 'Replaced by a newer connection')
      }
      if (computer && this.live().length >= positive(this.env.MAX_COMPUTERS_PER_ACCOUNT, 'MAX_COMPUTERS_PER_ACCOUNT')) return new Response('Too many computers in this room', { status: 429 })
      if (isHeard(host, this.liveHosts())) await this.ctx.storage.delete(AWAY + computer)
      this.ctx.acceptWebSocket(server, [role])
      server.serializeAttachment(host)
      if (role === 'waiting') tell(server, { notice: { type: 'needs-account' } })
      await this.toPhones()
    } else {
      if (this.ctx.getWebSockets('phone').length >= positive(this.env.MAX_PHONES_PER_ROOM, 'MAX_PHONES_PER_ROOM')) return new Response('Too many phones in this room', { status: 429 })
      await this.dropSilent()
      const id = crypto.randomUUID()
      this.ctx.acceptWebSocket(server, ['phone', `phone:${id}`])
      server.serializeAttachment({ role: 'phone', id, reports: 0, session } satisfies Attachment)
      tell(server, { notice: await this.notice(session !== null) })
    }
    await this.schedule()
    return this.welcome(request, client)
  }

  private welcome(request: Request, client: WebSocket): Response {
    // A browser that offers protocols hangs up unless one of them is taken.
    const headers = request.headers.has('Sec-WebSocket-Protocol') ? { 'Sec-WebSocket-Protocol': SIGNAL_PROTOCOL } : undefined
    return new Response(null, { status: 101, webSocket: client, headers })
  }

  /** The computer is done with the room. An account's room just forgets a computer that is no longer the account's. */
  private async end(host: HostAttachment): Promise<void> {
    if (host.computer) await this.ctx.storage.delete(AWAY + host.computer)
    else {
      await this.ctx.storage.put<Remembered>(AWAY, { ended: true, until: this.forgetAt(host, Date.now()) })
      // A device that was removed hears no more of the computer.
      await this.ctx.storage.delete([TOLD, ...(await this.ctx.storage.list({ prefix: ALERT })).keys()])
    }
    await this.toPhones()
    await this.schedule()
  }

  /** Whether the computer of this room is there, for a phone that is not. */
  async look(): Promise<HostNotice> {
    await this.dropSilent()
    await this.schedule()
    return noticeOf(this.liveHosts(), await this.remembered(), Date.now())
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > positive(this.env.MAX_MESSAGE_BYTES, 'MAX_MESSAGE_BYTES')) return
    let parsed: { to?: unknown; data?: unknown; report?: unknown; interest?: unknown; away?: unknown; done?: unknown; ended?: unknown; computer?: unknown; changed?: unknown }
    try { parsed = JSON.parse(message) as typeof parsed } catch { return }
    const from = socket.deserializeAttachment() as Attachment | null
    if (!from) return
    if (from.role === 'phone') { await this.fromPhone(socket, from, parsed); return }
    if (from.over || !isHeard(from, this.liveHosts())) return
    if (parsed.done === true) {
      socket.serializeAttachment({ ...from, over: true } satisfies Attachment)
      await this.end(from)
      return
    }
    if (from.computer && Array.isArray(parsed.ended)) { await this.hangUpOn(parsed.ended, socket); return }
    if (parsed.away !== undefined) {
      if (parsed.away === null) await this.ctx.storage.delete(AWAY + from.computer)
      else if (parsed.away === 'asleep' || parsed.away === 'closed' || parsed.away === 'off') await this.remember(from, parsed.away, Date.now())
      else return
      await this.toPhones()
      await this.schedule()
      return
    }
    if (from.role === 'host' && typeof parsed.data === 'object' && parsed.data !== null && typeof parsed.to === 'string') {
      for (const phone of this.ctx.getWebSockets(`phone:${parsed.to}`)) tell(phone, { data: parsed.data, ...(from.computer ? { computer: from.computer } : {}) })
    }
  }

  /** A computer removed phones, and their sessions have ended: in the account's room, they leave it, and the other computers look again at the phones they know. */
  private async hangUpOn(sessions: unknown[], by: WebSocket): Promise<void> {
    const ended = (socket: WebSocket) => { const { session } = socket.deserializeAttachment() as Attachment; return session !== null && sessions.includes(session) }
    // A session is good for either role, so a changed app may be here as a computer too, which then never was one.
    const pretenders = this.ctx.getWebSockets('host').filter(ended)
    for (const socket of pretenders) socket.serializeAttachment({ ...this.hostOf(socket), over: true } satisfies Attachment)
    for (const socket of [...this.ctx.getWebSockets('phone').filter(ended), ...pretenders]) {
      tell(socket, { notice: { type: 'signed-out' } satisfies AccountNotice })
      socket.close(SIGNED_OUT, 'Signed out')
    }
    for (const host of this.ctx.getWebSockets('host')) if (host !== by && !pretenders.includes(host)) tell(host, { notice: { type: 'account-changed' } satisfies AccountNotice })
    for (const socket of pretenders) await this.end(this.hostOf(socket))
  }

  private async fromPhone(socket: WebSocket, from: Extract<Attachment, { role: 'phone' }>, parsed: { data?: unknown; report?: unknown; interest?: unknown; computer?: unknown; changed?: unknown }): Promise<void> {
    if (parsed.report !== undefined) {
      if (!isOutcomeReport(parsed.report) || from.reports >= REPORTS_PER_SOCKET) return
      socket.serializeAttachment({ ...from, reports: from.reports + 1 } satisfies Attachment)
      await this.env.STATS.get(this.env.STATS.idFromName('all')).record(parsed.report)
      return
    }
    if (parsed.interest !== undefined) {
      if (parsed.interest !== 'relay' || from.interested) return
      socket.serializeAttachment({ ...from, interested: true } satisfies Attachment)
      await this.env.STATS.get(this.env.STATS.idFromName('all')).recordInterest()
      return
    }
    const hosts = this.ctx.getWebSockets('host')
    if (from.session && parsed.changed === true) {
      for (const host of hosts) tell(host, { notice: { type: 'account-changed' } satisfies AccountNotice })
      return
    }
    if (typeof parsed.data !== 'object' || parsed.data === null) return
    for (const host of hosts) {
      const { computer } = this.hostOf(host)
      // In an account's room the phone says which computer it means.
      if (computer && parsed.computer !== computer) continue
      tell(host, { from: from.id, data: parsed.data, ...(from.session ? { session: from.session } : {}) })
    }
  }

  async webSocketClose(socket: WebSocket): Promise<void> { await this.left(socket, Date.now()) }
  async webSocketError(socket: WebSocket): Promise<void> { await this.left(socket, Date.now()) }

  private async left(socket: WebSocket, at: number): Promise<void> {
    const from = socket.deserializeAttachment() as Attachment | null
    if (!from) return
    if (from.role === 'phone') {
      for (const host of this.ctx.getWebSockets('host')) tell(host, { notice: { type: 'phone-left', id: from.id } })
      await this.schedule()
      return
    }
    const who = this.hostOf(socket)
    const others = this.live(socket).map(other => this.hostOf(other)).filter(other => other.computer === who.computer)
    // Replaced by a newer connection of the same computer, or never heard: nothing has changed for the phones.
    if (who.over || others.some(other => other.role === 'host' || who.role === 'waiting')) return
    // What the computer said of its leaving holds. Without a word, all there is to say is that it is gone,
    // or that it is back without an account.
    if (!others.length && !(await this.ctx.storage.get(AWAY + who.computer))) await this.remember(who, 'offline', at)
    await this.toPhones(socket)
    await this.schedule(socket)
  }

  // ---------- The computers, and whether they are there ----------

  private computers(): WebSocket[] { return [...this.ctx.getWebSockets('host'), ...this.ctx.getWebSockets('waiting')] }
  /** A connection can outlast an update of this server: one made before these were kept has only its role. */
  private hostOf(socket: WebSocket): HostAttachment {
    return { computer: '', account: '', joined: 0, until: null, session: null, ...(socket.deserializeAttachment() as Partial<HostAttachment> & Pick<HostAttachment, 'role'>) }
  }
  /** The computers connected to the room, other than one that is leaving. */
  private live(leaving?: WebSocket): WebSocket[] {
    return this.computers().filter(socket => socket !== leaving && socket.readyState === WebSocket.OPEN && !this.hostOf(socket).over)
  }
  private liveHosts(leaving?: WebSocket): HostAttachment[] { return this.live(leaving).map(socket => this.hostOf(socket)) }

  /** When the room may forget what it knows of a computer. */
  private forgetAt(host: HostAttachment, since: number): number { return host.until ?? since + positive(this.env.ROOM_MEMORY_DAYS, 'ROOM_MEMORY_DAYS') * DAY_MS }
  private async remember(host: HostAttachment, reason: AwayReason, since: number): Promise<void> {
    await this.ctx.storage.put<Remembered>(AWAY + host.computer, { reason, since, until: this.forgetAt(host, since) })
  }
  /** What is known of each computer that left, by its room. */
  private async remembered(): Promise<Map<string, Remembered>> {
    const saved = await this.ctx.storage.list<Remembered>({ prefix: AWAY })
    // Kept of a connection that hostOf() had no time for, before it filled that in: no alarm can be set by it, and it would never be forgotten.
    for (const [key, { until }] of saved) if (!Number.isFinite(until)) { saved.delete(key); await this.ctx.storage.delete(key) }
    return new Map([...saved].map(([key, value]) => [key.slice(AWAY.length), value]))
  }

  /** Lets go of a computer that stopped answering: one that lost its power or its network never says so. */
  private async dropSilent(): Promise<void> {
    const silentMs = positive(this.env.HOST_SILENT_SECONDS, 'HOST_SILENT_SECONDS') * 1000
    for (const socket of this.live()) {
      const host = this.hostOf(socket)
      const heard = Math.max(host.joined, this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0)
      if (isLive(heard, Date.now(), silentMs)) continue
      await this.left(socket, heard)
      socket.serializeAttachment({ ...host, over: true } satisfies Attachment)
      socket.close(SILENT, 'Nothing was heard for too long')
    }
  }

  /** Alerts phones if it is time to, and wakes the room to look for a computer gone silent, only while a phone would want to know, or to forget what it need not remember. */
  private async schedule(leaving?: WebSocket): Promise<void> {
    const silentMs = positive(this.env.HOST_SILENT_SECONDS, 'HOST_SILENT_SECONDS') * 1000
    const away = [...(await this.remembered()).values()]
    const alerts = await this.alertPhones(leaving)
    const times = [...away.map(item => item.until), ...alerts.times]
    if (this.live(leaving).length && this.ctx.getWebSockets('phone').length) times.push(Date.now() + silentMs / 2)
    else if (this.live(leaving).length && alerts.wanted) times.push(Date.now() + positive(this.env.ALERT_CHECK_SECONDS, 'ALERT_CHECK_SECONDS') * 1000)
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times))
    else await this.ctx.storage.deleteAlarm()
  }

  async alarm(): Promise<void> {
    await this.dropSilent()
    for (const [computer, { until }] of await this.remembered()) if (until <= Date.now()) await this.ctx.storage.delete(AWAY + computer)
    await this.schedule()
  }

  // ---------- Alerts on phones, also while Rolla is closed there ----------

  /** A phone wants alerts of this room's computer, or no more. False: no computer was ever here, or it is done with the room. */
  async wantAlerts({ token, on }: AlertRequest): Promise<boolean> {
    const key = ALERT + token
    if (!on) {
      await this.ctx.storage.delete(key)
      await this.schedule()
      return true
    }
    await this.dropSilent()
    const notice = noticeOf(this.liveHosts(), await this.remembered(), Date.now())
    if (notice.ended || !(notice.online || notice.away || notice.needsAccount)) return false
    const phones = await this.ctx.storage.list<AlertPhone>({ prefix: ALERT })
    if (!phones.has(key) && phones.size >= positive(this.env.MAX_PHONES_PER_ROOM, 'MAX_PHONES_PER_ROOM')) return false
    await this.ctx.storage.put<AlertPhone>(key, { ...phones.get(key), until: Date.now() + positive(this.env.ALERT_DAYS, 'ALERT_DAYS') * DAY_MS })
    // The phone shows how the computer stands as it asks: it is alerted of what comes after.
    if (!(await this.ctx.storage.get(TOLD))) await this.ctx.storage.put<Told>(TOLD, { there: notice.online, changedAt: null })
    await this.schedule()
    return true
  }

  /** Alerts the phones that asked if the computer has been away, or back, for long enough. times: when to look again. */
  private async alertPhones(leaving?: WebSocket): Promise<{ wanted: boolean; times: number[] }> {
    const now = Date.now()
    const phones = await this.ctx.storage.list<AlertPhone>({ prefix: ALERT })
    for (const [key, { until }] of phones) if (until <= now) { phones.delete(key); await this.ctx.storage.delete(key) }
    if (!phones.size) { await this.ctx.storage.delete(TOLD); return { wanted: false, times: [] } }
    const times = [...phones.values()].map(phone => phone.until)
    const standing = standingOf(noticeOf(this.liveHosts(leaving), await this.remembered(), now))
    if (!standing) return { wanted: false, times }
    const before = await this.ctx.storage.get<Told>(TOLD) ?? { there: true, changedAt: null }
    const { told, tell, at } = nextAlert(before, standing === 'there', now, positive(this.env.ALERT_AFTER_SECONDS, 'ALERT_AFTER_SECONDS') * 1000)
    if (told.there !== before.there || told.changedAt !== before.changedAt) await this.ctx.storage.put<Told>(TOLD, told)
    if (tell) this.ctx.waitUntil(this.sendAlerts(phones, { ...ALERTS[standing], thread: `computer-${this.ctx.id.toString().slice(0, 12)}`, sound: standing !== 'there' }))
    return { wanted: true, times: at === null ? times : [...times, at] }
  }

  private async sendAlerts(phones: ReadonlyMap<string, AlertPhone>, alert: ApnsAlert): Promise<void> {
    const keys = [...phones.keys()]
    const results = await this.env.ALERTS.get(this.env.ALERTS.idFromName('all')).send(keys.map(key => ({ token: key.slice(ALERT.length), sandbox: phones.get(key)!.sandbox })), alert)
    for (const [index, result] of results.entries()) {
      const key = keys[index]
      const phone = await this.ctx.storage.get<AlertPhone>(key)
      if (!phone) continue
      if ('gone' in result) await this.ctx.storage.delete(key)
      else if ('sent' in result && phone.sandbox !== result.sandbox) await this.ctx.storage.put<AlertPhone>(key, { ...phone, sandbox: result.sandbox })
    }
  }

  /** What this room's phones are told of its computer, or of the account's computers. */
  private async notice(ofAccount: boolean, leaving?: WebSocket): Promise<HostNotice | AccountNotice> {
    const live = this.liveHosts(leaving)
    const away = await this.remembered()
    if (!ofAccount) return noticeOf(live, away, Date.now())
    const rooms = new Set([...live.map(host => host.computer), ...away.keys()])
    const computers = [...rooms].map((room): AccountComputer => {
      const { online, away: why } = noticeOf(live.filter(host => host.computer === room), new Map([...away].filter(([computer]) => computer === room).map(([, value]) => ['', value])), Date.now())
      return { room, online, ...(why ? { away: why } : {}) }
    })
    return { type: 'computers', computers }
  }

  private async toPhones(leaving?: WebSocket): Promise<void> {
    const phones = this.ctx.getWebSockets('phone')
    if (!phones.length) return
    const ofAccount = (phones[0].deserializeAttachment() as Extract<Attachment, { role: 'phone' }>).session !== null
    const message = { notice: await this.notice(ofAccount, leaving) }
    for (const phone of phones) tell(phone, message)
  }
}

/** Before an account's name among the rooms'. No room asked for by name has a colon in it. */
const ACCOUNT_PREFIX = 'account:'

/** One row of the count: how many connections on a day turned out one way, between one kind of phone and of computer. client and network are '' where the phone didn't say. */
interface CountRow { day: string; outcome: string; cause: string; host: string; client: string; network: string; count: number }
interface Summary {
  since: string; connections: number
  byOutcome: Record<string, number>; failuresByCause: Record<string, number>; byHost: Record<string, number>; byClient: Record<string, number>; byNetwork: Record<string, number>
  /** Phones that asked to be told of a relay. */
  relayWanted: number
  rows: CountRow[]
}

/** The count of connection outcomes: one instance for everything, named "all". */
class ConnectionStatsObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const { sql } = ctx.storage
    // cause is '' for connections that worked, so it can be part of the key.
    sql.exec(`CREATE TABLE IF NOT EXISTS connections (
      day TEXT NOT NULL, outcome TEXT NOT NULL, cause TEXT NOT NULL, host TEXT NOT NULL, client TEXT NOT NULL, network TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (day, outcome, cause, host, client, network))`)
    sql.exec('CREATE TABLE IF NOT EXISTS relay_interest (day TEXT NOT NULL PRIMARY KEY, count INTEGER NOT NULL)')
    // The count from before phones said which kind they were: moved over, once.
    if (sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'outcomes'").toArray().length) {
      ctx.storage.transactionSync(() => {
        sql.exec("INSERT OR IGNORE INTO connections SELECT day, outcome, cause, host, '', '', count FROM outcomes")
        sql.exec('DROP TABLE outcomes')
      })
    }
  }

  record(report: OutcomeReport): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO connections (day, outcome, cause, host, client, network, count) VALUES (?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT (day, outcome, cause, host, client, network) DO UPDATE SET count = count + 1`,
      today(), report.outcome, report.cause ?? '', report.host, report.client ?? '', report.network ?? '',
    )
  }

  recordInterest(): void {
    this.ctx.storage.sql.exec('INSERT INTO relay_interest (day, count) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET count = count + 1', today())
  }

  /** Totals over the last `days` days, and each day's rows. */
  summary(days: number): Summary {
    const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10)
    const { sql } = this.ctx.storage
    const rows = sql.exec<Record<string, SqlStorageValue>>('SELECT day, outcome, cause, host, client, network, count FROM connections WHERE day >= ? ORDER BY day, outcome, cause, host, client, network', since)
      .toArray().map(row => ({ day: String(row.day), outcome: String(row.outcome), cause: String(row.cause), host: String(row.host), client: String(row.client), network: String(row.network), count: Number(row.count) }))
    const totals = (key: (row: CountRow) => string, of = rows) => {
      const sums: Record<string, number> = {}
      for (const row of of) sums[key(row) || 'unknown'] = (sums[key(row) || 'unknown'] ?? 0) + row.count
      return sums
    }
    return {
      since, connections: rows.reduce((sum, row) => sum + row.count, 0),
      byOutcome: totals(row => row.outcome), failuresByCause: totals(row => row.cause, rows.filter(row => row.outcome === 'failed')),
      byHost: totals(row => row.host), byClient: totals(row => row.client), byNetwork: totals(row => row.network),
      relayWanted: Number(sql.exec<Record<string, SqlStorageValue>>('SELECT COALESCE(SUM(count), 0) AS count FROM relay_interest WHERE day >= ?', since).one().count),
      rows,
    }
  }
}

/** The key that alerts are sent with, or null: then this server sends none. */
const apnsKey = (env: Env): ApnsKey | null => (env.APNS_KEY_P8 && env.APNS_KEY_ID && env.APNS_TEAM_ID ? { key: env.APNS_KEY_P8, keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID } : null)

/** Sends every room's alerts: one instance, named "all", since Apple wants a sender to keep to one signature for a while. It keeps nothing of the phones. */
class AlertSenderObject extends DurableObject<Env> {
  async send(phones: ApnsPhone[], alert: ApnsAlert): Promise<ApnsResult[]> {
    const key = apnsKey(this.env)
    if (!key) return phones.map(() => ({ failed: 'This server has no key for alerts.' }))
    const signed = await this.signature(key)
    const { APNS_URL: production, APNS_SANDBOX_URL: sandbox, IOS_APP_ID: app } = this.env
    const results = await Promise.all(phones.map(phone => sendAlert(phone, alert, { signed, servers: { production, sandbox }, app })))
    for (const result of results) if ('failed' in result) console.error('[alerts] Apple did not take an alert:', result.failed)
    return results
  }

  private async signature(key: ApnsKey): Promise<string> {
    const now = Date.now()
    const kept = await this.ctx.storage.get<{ signed: string; at: number; keyId: string }>('signature')
    if (kept && kept.keyId === key.keyId && now - kept.at < SIGNATURE_MS) return kept.signed
    const signed = await signature(key, now)
    await this.ctx.storage.put('signature', { signed, at: now, keyId: key.keyId })
    return signed
  }

  /** Whether alerts would arrive: Apple is sent one for a phone that doesn't exist. Only with a good key does it say that the phone is the problem. */
  async check(): Promise<{ works: boolean; detail: string }> {
    const [result] = await this.send([{ token: '0'.repeat(64) }], { title: 'Rolla', body: 'Check', thread: 'check', sound: false })
    return 'gone' in result ? { works: true, detail: 'Apple takes alerts from this server.' } : { works: false, detail: 'failed' in result ? result.failed : 'Apple took an alert for a phone that does not exist.' }
  }
}

const today = () => new Date().toISOString().slice(0, 10)

/** Whether a request carries the stats token, compared in constant time. */
function hasStatsToken(request: Request, token: string | undefined): boolean {
  if (!token) return false
  const given = new TextEncoder().encode(request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '')
  const wanted = new TextEncoder().encode(token)
  return given.byteLength === wanted.byteLength && crypto.subtle.timingSafeEqual(given, wanted)
}

/** A phone asks for a room's alerts, or for none any more. It sends plain text, which a page may send elsewhere without asking first. */
async function alerts(request: Request, room: string, env: Env): Promise<Response> {
  const answer = (status: number) => new Response(null, { status, headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } })
  if (request.method !== 'POST') return answer(405)
  let wanted: AlertRequest | null = null
  try { const text = await request.text(); if (text.length <= 1024) wanted = readAlertRequest(JSON.parse(text)) } catch { /* not a request */ }
  if (!wanted) return answer(400)
  if (wanted.on && !apnsKey(env)) return answer(503)
  return answer(await env.ROOMS.get(env.ROOMS.idFromName(room)).wantAlerts(wanted) ? 204 : 404)
}

/** account, session: what the credits server calls them, which says nothing of whose they are. unknown: it couldn't be asked. */
type Owner = { state: 'known'; account: string; session: string } | { state: 'refused' } | { state: 'unknown' }

/** Asks the credits server whose session this is. path: /session, for a computer that connects phones, or /phone-session, for a phone. */
async function ownerOf(session: string | null, path: '/session' | '/phone-session', env: Env): Promise<Owner> {
  if (!session) return { state: 'refused' }
  try {
    if (!env.CREDITS) throw new Error('REQUIRE_ACCOUNT is "true", but there is no CREDITS binding.')
    // Sent to the bound Worker, whatever the host name says.
    const answer = await env.CREDITS.fetch(`https://credits${path}`, { headers: { Authorization: `Bearer ${session}` }, signal: AbortSignal.timeout(ACCOUNT_CHECK_MS) })
    if (answer.status === 401 || answer.status === 403) return { state: 'refused' }
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`)
    const owner = await answer.json() as { account?: unknown; session?: unknown }
    if (typeof owner.account !== 'string' || typeof owner.session !== 'string') throw new Error('The answer names no account.')
    return { state: 'known', account: owner.account, session: owner.session }
  } catch (error) {
    console.error('[account] A session could not be checked:', error instanceof Error ? error.message : error)
    return { state: 'unknown' }
  }
}

/** Tells whoever asked for an account's room that their session no longer works. A page can't read why a WebSocket was refused, so it is let in to hear it. */
function signedOut(): Response {
  const { 0: client, 1: server } = new WebSocketPair()
  server.accept()
  server.send(JSON.stringify({ notice: { type: 'signed-out' } satisfies AccountNotice }))
  server.close(SIGNED_OUT, 'Signed out')
  return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': SIGNAL_PROTOCOL } })
}

export const SignalRoom = Sentry.instrumentDurableObjectWithSentry(sentryOptions, SignalRoomObject)
export const AlertSender = Sentry.instrumentDurableObjectWithSentry(sentryOptions, AlertSenderObject)
export const ConnectionStats = Sentry.instrumentDurableObjectWithSentry(sentryOptions, ConnectionStatsObject)

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/stats') {
      if (!env.STATS_TOKEN) return new Response('Not found', { status: 404 })
      if (!hasStatsToken(request, env.STATS_TOKEN)) return new Response('Unauthorized', { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } })
      const days = Math.min(365, Math.max(1, Math.floor(Number(url.searchParams.get('days') ?? 30)) || 30))
      return Response.json(await env.STATS.get(env.STATS.idFromName('all')).summary(days), { headers: { 'Cache-Control': 'no-store' } })
    }
    if (url.pathname === '/status') {
      // For the phone app, whose pages are not on this address, as well as the page here. Nothing in it is private.
      const status = { relay: env.RELAY_PAGE || null, alerts: { ios: apnsKey(env) !== null }, app: { ios: env.IOS_APP_PAGE || null, android: env.ANDROID_APP_PAGE || null } }
      return Response.json(status, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' } })
    }
    const [, page, room, rest] = url.pathname.split('/')
    if (page === 'status' && isRoom(room) && rest === undefined) {
      return Response.json(await env.ROOMS.get(env.ROOMS.idFromName(room)).look(), { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } })
    }
    if (page === 'alerts' && room === 'check' && rest === undefined) {
      if (!env.STATS_TOKEN) return new Response('Not found', { status: 404 })
      if (!hasStatsToken(request, env.STATS_TOKEN)) return new Response('Unauthorized', { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } })
      return Response.json(await env.ALERTS.get(env.ALERTS.idFromName('all')).check(), { headers: { 'Cache-Control': 'no-store' } })
    }
    if (page === 'alerts' && isRoom(room) && rest === undefined) return alerts(request, room, env)
    const needed = env.REQUIRE_ACCOUNT === 'true'
    if (page !== 'signal' || rest !== undefined || !(isRoom(room) || (room === ACCOUNT_ROOM && needed))) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    const role = url.searchParams.get('role')
    if (role !== 'host' && role !== 'phone') return new Response('Unknown role', { status: 400 })
    const offered = request.headers.get('Sec-WebSocket-Protocol')
    // The room gets what was settled here, and never the session.
    const headers = new Headers(request.headers)
    headers.delete(SESSION_HEADER)
    if (offered) headers.set('Sec-WebSocket-Protocol', SIGNAL_PROTOCOL)
    const settled = new URLSearchParams({ role })
    let name = room
    if (room === ACCOUNT_ROOM) {
      const computer = url.searchParams.get('computer')
      if (role === 'host' && !isRoom(computer)) return new Response('Which computer?', { status: 400 })
      const owner = await ownerOf(sessionIn(offered), role === 'host' ? '/session' : '/phone-session', env)
      if (owner.state === 'refused') return signedOut()
      // Without the credits server there is no telling whose room it is: the phone or computer tries again.
      if (owner.state === 'unknown') return new Response('The account could not be checked', { status: 503 })
      name = ACCOUNT_PREFIX + owner.account
      headers.set(SESSION_HEADER, owner.session)
      if (role === 'host') settled.set('computer', computer!)
    } else if (role === 'host') {
      // An outage of the credits server should not take people's phones away: then the computer is let in.
      const owner = needed ? await ownerOf(sessionIn(offered), '/session', env) : null
      if (owner?.state === 'refused') settled.set('role', 'waiting')
      if (owner?.state === 'known') settled.set('account', owner.account)
      if (url.searchParams.get('done') === 'true') settled.set('done', 'true')
      const until = Number(url.searchParams.get('until'))
      if (Number.isSafeInteger(until) && until > Date.now()) settled.set('until', String(Math.min(until, Date.now() + positive(env.ROOM_MEMORY_DAYS, 'ROOM_MEMORY_DAYS') * DAY_MS)))
    }
    url.search = settled.toString()
    return env.ROOMS.get(env.ROOMS.idFromName(name)).fetch(new Request(url, { method: request.method, headers }))
  },
} satisfies ExportedHandler<Env>

export default Sentry.withSentry(sentryOptions, worker)
