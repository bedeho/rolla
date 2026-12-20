// Rolla's phone viewer server: serves the phone page (public/, from wrangler's assets) and runs the
// signaling rooms that introduce a phone to its Mac.
//
// A room is named after a hash of a pairing secret (src/renderer/src/phone-link.ts). The Mac stays
// connected to its room while phone viewing is on. A phone joins, and the room passes the two
// sides' WebRTC offer and answer between them. It never sees video, the library or the secret:
// both sides sign their descriptions with the secret and check each other's signature.
import { DurableObject } from 'cloudflare:workers'

interface Env {
  ROOMS: DurableObjectNamespace<SignalRoom>
  MAX_PHONES_PER_ROOM: string
  MAX_MESSAGE_BYTES: string
}

const ROOM_PATTERN = /^\/signal\/([A-Za-z0-9_-]{32})$/

function positive(value: string, name: string): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${name} must be a positive whole number.`)
  return number
}

type Attachment = { role: 'mac' } | { role: 'phone'; id: string }

export class SignalRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Keep-alive pings are answered without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    const role = new URL(request.url).searchParams.get('role')
    if (role !== 'mac' && role !== 'phone') return new Response('Unknown role', { status: 400 })
    const pair = new WebSocketPair()
    const [client, server] = [pair[0], pair[1]]
    if (role === 'mac') {
      // One Mac per room: a reconnecting Mac replaces its old connection.
      for (const socket of this.ctx.getWebSockets('mac')) socket.close(4000, 'Replaced by a newer connection')
      this.ctx.acceptWebSocket(server, ['mac'])
      server.serializeAttachment({ role: 'mac' } satisfies Attachment)
      this.toPhones({ type: 'mac', online: true })
    } else {
      if (this.ctx.getWebSockets('phone').length >= positive(this.env.MAX_PHONES_PER_ROOM, 'MAX_PHONES_PER_ROOM')) return new Response('Too many phones in this room', { status: 429 })
      const id = crypto.randomUUID()
      this.ctx.acceptWebSocket(server, ['phone', `phone:${id}`])
      server.serializeAttachment({ role: 'phone', id } satisfies Attachment)
      server.send(JSON.stringify({ notice: { type: 'mac', online: this.ctx.getWebSockets('mac').length > 0 } }))
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string' || message.length > positive(this.env.MAX_MESSAGE_BYTES, 'MAX_MESSAGE_BYTES')) return
    let parsed: { to?: unknown; data?: unknown }
    try { parsed = JSON.parse(message) as typeof parsed } catch { return }
    const from = socket.deserializeAttachment() as Attachment | null
    if (!from || typeof parsed.data !== 'object' || parsed.data === null) return
    if (from.role === 'phone') {
      for (const mac of this.ctx.getWebSockets('mac')) mac.send(JSON.stringify({ from: from.id, data: parsed.data }))
    } else if (typeof parsed.to === 'string') {
      for (const phone of this.ctx.getWebSockets(`phone:${parsed.to}`)) phone.send(JSON.stringify({ data: parsed.data }))
    }
  }

  webSocketClose(socket: WebSocket): void { this.left(socket) }
  webSocketError(socket: WebSocket): void { this.left(socket) }

  private left(socket: WebSocket): void {
    const who = socket.deserializeAttachment() as Attachment | null
    if (who?.role === 'mac') {
      if (!this.ctx.getWebSockets('mac').some(other => other !== socket && other.readyState === WebSocket.OPEN)) this.toPhones({ type: 'mac', online: false })
    } else if (who?.role === 'phone') {
      for (const mac of this.ctx.getWebSockets('mac')) mac.send(JSON.stringify({ notice: { type: 'phone-left', id: who.id } }))
    }
  }

  private toPhones(notice: unknown): void {
    for (const phone of this.ctx.getWebSockets('phone')) phone.send(JSON.stringify({ notice }))
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const room = ROOM_PATTERN.exec(new URL(request.url).pathname)?.[1]
    if (!room) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  },
} satisfies ExportedHandler<Env>
