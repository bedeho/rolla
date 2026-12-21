// Rolla's phone viewer server: serves the phone page (public/, from wrangler's assets), runs the
// signaling rooms that introduce a phone to the computer running Rolla (the host), and counts how
// those connections turn out.
//
// A room is named after a hash of a pairing secret (src/renderer/src/phone-link.ts). The host stays
// connected to its room while phone viewing is on. A phone joins, and the room passes the two
// sides' WebRTC offer and answer between them. It never sees video, the library or the secret:
// both sides sign their descriptions with the secret and check each other's signature.
//
// Counting (src/shared/phone-outcome.ts): a phone reports through its room how its connection turned
// out. The count keeps only the day, the outcome, the cause of a failure and the kind of computer:
// no addresses, rooms or anything else that could tell one person from another. GET /stats, with
// the STATS_TOKEN secret, shows the totals.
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

type Attachment = { role: 'host' } | { role: 'phone'; id: string; reports: number }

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
    let parsed: { to?: unknown; data?: unknown; report?: unknown }
    try { parsed = JSON.parse(message) as typeof parsed } catch { return }
    const from = socket.deserializeAttachment() as Attachment | null
    if (!from) return
    if (from.role === 'phone' && parsed.report !== undefined) {
      if (!isOutcomeReport(parsed.report) || from.reports >= REPORTS_PER_SOCKET) return
      socket.serializeAttachment({ ...from, reports: from.reports + 1 } satisfies Attachment)
      await this.env.STATS.get(this.env.STATS.idFromName('all')).record(parsed.report)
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

/** One row of the count: how many connections on a day turned out one way, to one kind of computer. */
interface CountRow { day: string; outcome: string; cause: string; host: string; count: number }

/** The count of connection outcomes: one instance for everything, named "all". */
class ConnectionStatsObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // cause is '' for connections that worked, so it can be part of the key.
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS outcomes (
      day TEXT NOT NULL, outcome TEXT NOT NULL, cause TEXT NOT NULL, host TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (day, outcome, cause, host))`)
  }

  record(report: OutcomeReport): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO outcomes (day, outcome, cause, host, count) VALUES (?, ?, ?, ?, 1)
       ON CONFLICT (day, outcome, cause, host) DO UPDATE SET count = count + 1`,
      new Date().toISOString().slice(0, 10), report.outcome, report.cause ?? '', report.host,
    )
  }

  /** Totals over the last `days` days, and each day's rows. */
  summary(days: number): { since: string; connections: number; byOutcome: Record<string, number>; failuresByCause: Record<string, number>; byHost: Record<string, number>; rows: CountRow[] } {
    const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10)
    const rows = this.ctx.storage.sql.exec<Record<string, SqlStorageValue>>('SELECT day, outcome, cause, host, count FROM outcomes WHERE day >= ? ORDER BY day, outcome, cause, host', since)
      .toArray().map(row => ({ day: String(row.day), outcome: String(row.outcome), cause: String(row.cause), host: String(row.host), count: Number(row.count) }))
    const add = (totals: Record<string, number>, key: string, count: number) => { totals[key] = (totals[key] ?? 0) + count }
    const byOutcome: Record<string, number> = {}
    const failuresByCause: Record<string, number> = {}
    const byHost: Record<string, number> = {}
    for (const row of rows) {
      add(byOutcome, row.outcome, row.count)
      add(byHost, row.host, row.count)
      if (row.outcome === 'failed') add(failuresByCause, row.cause, row.count)
    }
    return { since, connections: rows.reduce((sum, row) => sum + row.count, 0), byOutcome, failuresByCause, byHost, rows }
  }
}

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
    const room = ROOM_PATTERN.exec(url.pathname)?.[1]
    if (!room) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  },
} satisfies ExportedHandler<Env>

export default Sentry.withSentry(sentryOptions, worker)
