// Rolla's phone server: runs the signaling rooms that introduce a phone to the computer running Rolla
// (the host), and counts how those connections turn out. The page behind the QR code (public/) comes
// from wrangler's assets.
//
// A room is named after a hash of a secret on that computer, or of a code while it pairs a phone
// (src/shared/phone-pairing.ts). The host stays connected to its room while phone viewing is on. A
// phone joins, and the room passes the two sides' WebRTC offer and answer between them. It never sees
// video, the library or a key: both sides sign their descriptions and check each other's signature.
//
// Counting (src/shared/phone-outcome.ts): a phone reports through its room how its connection turned
// out, and can say once that a relay would help it. The count keeps only the day, the outcome, the
// cause of a failure, the kind of computer and of phone, and Wi-Fi or mobile data: no addresses,
// rooms or anything else that could tell one person from another. GET /stats, with the STATS_TOKEN
// secret, shows the totals.
//
// GET /status tells anyone what there is: where to read about a relay, and the apps' store pages.
//
// Errors go to Sentry when SENTRY_DSN is set (src/shared/worker-sentry.ts), with each room's name
// taken out of the path first.
import * as Sentry from '@sentry/cloudflare'
import { DurableObject } from 'cloudflare:workers'
import { isOutcomeReport, type OutcomeReport } from '../../src/shared/phone-outcome'
import { workerSentryOptions } from '../../src/shared/worker-sentry'

interface Env {
  ROOMS: DurableObjectNamespace<SignalRoomObject>
  STATS: DurableObjectNamespace<ConnectionStatsObject>
  MAX_PHONES_PER_ROOM: string
  MAX_MESSAGE_BYTES: string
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
const hideRoom = (path: string) => path.replace(/\/signal\/[^/?#\s]+/g, '/signal/:room')
const sentryOptions = (env: Env) => workerSentryOptions({ worker: 'phone', dsn: env.SENTRY_DSN, hidePath: hideRoom })

const ROOM_PATTERN = /^\/signal\/([A-Za-z0-9_-]{32})$/
/** Outcome reports one phone connection may send: one per connection attempt, with room for retries. */
const REPORTS_PER_SOCKET = 4

function positive(value: string, name: string): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${name} must be a positive whole number.`)
  return number
}

type Attachment = { role: 'host' } | { role: 'phone'; id: string; reports: number; interested?: boolean }

class SignalRoomObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Keep-alive pings are answered without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    const role = new URL(request.url).searchParams.get('role')
    if (role !== 'host' && role !== 'phone') return new Response('Unknown role', { status: 400 })
    const pair = new WebSocketPair()
    const [client, server] = [pair[0], pair[1]]
    if (role === 'host') {
      // One host per room: a reconnecting host replaces its old connection.
      for (const socket of this.ctx.getWebSockets('host')) socket.close(4000, 'Replaced by a newer connection')
      this.ctx.acceptWebSocket(server, ['host'])
      server.serializeAttachment({ role: 'host' } satisfies Attachment)
      this.toPhones({ type: 'host', online: true })
    } else {
      if (this.ctx.getWebSockets('phone').length >= positive(this.env.MAX_PHONES_PER_ROOM, 'MAX_PHONES_PER_ROOM')) return new Response('Too many phones in this room', { status: 429 })
      const id = crypto.randomUUID()
      this.ctx.acceptWebSocket(server, ['phone', `phone:${id}`])
      server.serializeAttachment({ role: 'phone', id, reports: 0 } satisfies Attachment)
      server.send(JSON.stringify({ notice: { type: 'host', online: this.ctx.getWebSockets('host').length > 0 } }))
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > positive(this.env.MAX_MESSAGE_BYTES, 'MAX_MESSAGE_BYTES')) return
    let parsed: { to?: unknown; data?: unknown; report?: unknown; interest?: unknown }
    try { parsed = JSON.parse(message) as typeof parsed } catch { return }
    const from = socket.deserializeAttachment() as Attachment | null
    if (!from) return
    if (from.role === 'phone' && parsed.report !== undefined) {
      if (!isOutcomeReport(parsed.report) || from.reports >= REPORTS_PER_SOCKET) return
      socket.serializeAttachment({ ...from, reports: from.reports + 1 } satisfies Attachment)
      await this.env.STATS.get(this.env.STATS.idFromName('all')).record(parsed.report)
      return
    }
    if (from.role === 'phone' && parsed.interest !== undefined) {
      if (parsed.interest !== 'relay' || from.interested) return
      socket.serializeAttachment({ ...from, interested: true } satisfies Attachment)
      await this.env.STATS.get(this.env.STATS.idFromName('all')).recordInterest()
      return
    }
    if (typeof parsed.data !== 'object' || parsed.data === null) return
    if (from.role === 'phone') {
      for (const host of this.ctx.getWebSockets('host')) host.send(JSON.stringify({ from: from.id, data: parsed.data }))
    } else if (typeof parsed.to === 'string') {
      for (const phone of this.ctx.getWebSockets(`phone:${parsed.to}`)) phone.send(JSON.stringify({ data: parsed.data }))
    }
  }

  webSocketClose(socket: WebSocket): void { this.left(socket) }
  webSocketError(socket: WebSocket): void { this.left(socket) }

  private left(socket: WebSocket): void {
    const who = socket.deserializeAttachment() as Attachment | null
    if (who?.role === 'host') {
      if (!this.ctx.getWebSockets('host').some(other => other !== socket && other.readyState === WebSocket.OPEN)) this.toPhones({ type: 'host', online: false })
    } else if (who?.role === 'phone') {
      for (const host of this.ctx.getWebSockets('host')) host.send(JSON.stringify({ notice: { type: 'phone-left', id: who.id } }))
    }
  }

  private toPhones(notice: unknown): void {
    for (const phone of this.ctx.getWebSockets('phone')) phone.send(JSON.stringify({ notice }))
  }
}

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

const today = () => new Date().toISOString().slice(0, 10)

/** Whether a request carries the stats token, compared in constant time. */
function hasStatsToken(request: Request, token: string | undefined): boolean {
  if (!token) return false
  const given = new TextEncoder().encode(request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '')
  const wanted = new TextEncoder().encode(token)
  return given.byteLength === wanted.byteLength && crypto.subtle.timingSafeEqual(given, wanted)
}

export const SignalRoom = Sentry.instrumentDurableObjectWithSentry(sentryOptions, SignalRoomObject)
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
      const status = { relay: env.RELAY_PAGE || null, app: { ios: env.IOS_APP_PAGE || null, android: env.ANDROID_APP_PAGE || null } }
      return Response.json(status, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' } })
    }
    const room = ROOM_PATTERN.exec(url.pathname)?.[1]
    if (!room) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  },
} satisfies ExportedHandler<Env>

export default Sentry.withSentry(sentryOptions, worker)
