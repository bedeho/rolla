// The hidden page that connects phones to this computer (src/main/phone-viewer.ts opens it).
//
// It stays in the signaling room for this computer's pairing secret, answers each phone that proves it
// holds the secret, and then serves the phone over WebRTC data channels: library requests on the
// "rpc" channel, and videos and covers on a channel each (protocol in phone-link.ts).
import type { PhoneConnection, PhoneHostApi, PhoneHostConfig, PhoneHostReport } from "../../shared/types";
import {
  connectionRoute, iceGatheringDone, MEDIA_CHUNK_BYTES, parseMediaLabel, PHONE_ICE_SERVERS, roomForSecret, RPC_CHANNEL,
  signalUrl, signDescription, verifyDescription, type MediaRequest, type PhoneEvent, type PhoneRpcRequest, type SignalMessage, type StreamStart,
} from "./phone-link";
import { diagnoseFailure, sdpCandidates } from "../../shared/phone-outcome";

declare global { interface Window { rollaHost: PhoneHostApi } }
const host = window.rollaHost;

/** Keep at most this much waiting in a data channel's send buffer. */
const MAX_BUFFERED = 1024 * 1024;
const PING_MS = 25_000;
/** How long a phone that couldn't connect stays listed, with the reason, in Rolla's window. */
const FAILED_SHOWN_MS = 120_000;

interface Phone { id: string; connection: RTCPeerConnection; info: PhoneConnection }
const phones = new Map<string, Phone>();
/** Every phone's open rpc channel, to tell them when the shared watch state changes. */
const rpcChannels = new Set<RTCDataChannel>();
let signaling: PhoneHostReport["signaling"] = "connecting";
let lastError: string | null = null;

function report(): void {
  void host.report({ signaling, phones: [...phones.values()].map((phone) => phone.info), error: lastError });
}

async function start(): Promise<void> {
  const config = await host.config();
  if (!config) return;
  const room = await roomForSecret(config.secret);
  // The shared watch state changed, in Rolla's window or on a phone: every phone reloads what it shows of it.
  host.onChanged((change) => {
    const event: PhoneEvent = { event: "changed", what: change.what, ...(change.instructionalId ? { instructionalId: change.instructionalId } : {}) };
    const message = JSON.stringify(event);
    for (const channel of rpcChannels) if (channel.readyState === "open") channel.send(message);
  });
  connectSignaling(config, room, 0);
  // Keep each phone's route and round-trip time current for Rolla's window.
  setInterval(() => {
    for (const phone of phones.values()) {
      if (phone.connection.connectionState !== "connected") continue;
      void connectionRoute(phone.connection).then(({ route, rttMs }) => {
        phone.info = { ...phone.info, route, rttMs };
        report();
      });
    }
  }, 5000);
}

function connectSignaling(config: PhoneHostConfig, room: string, attempt: number): void {
  const socket = new WebSocket(signalUrl(config.phoneUrl, room, "host"));
  let ping: ReturnType<typeof setInterval> | undefined;
  socket.onopen = () => {
    attempt = 0;
    signaling = "online";
    lastError = null;
    report();
    ping = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send("ping"), PING_MS);
  };
  socket.onmessage = (event) => {
    if (event.data === "pong") return;
    let message: { from?: string; data?: SignalMessage; notice?: { type: string; id?: string } };
    try { message = JSON.parse(String(event.data)) as typeof message; } catch { return; }
    if (message.from && message.data?.type === "offer") {
      const from = message.from;
      void answer(config, from, message.data).then(
        (reply) => socket.send(JSON.stringify({ to: from, data: reply })),
        (error: unknown) => { lastError = `A phone couldn't connect: ${error instanceof Error ? error.message : String(error)}`; report(); },
      );
    }
  };
  socket.onclose = (event) => {
    clearInterval(ping);
    signaling = "offline";
    if (event.code !== 4000) lastError = navigator.onLine ? "Can't reach the phone server. Trying again…" : "This computer is offline. Trying again…";
    report();
    // A newer connection from this computer replaced this one: leave it be.
    if (event.code === 4000) return;
    const delay = Math.min(30_000, 1000 * 2 ** attempt);
    setTimeout(() => connectSignaling(config, room, attempt + 1), delay);
  };
}

async function answer(config: PhoneHostConfig, from: string, offer: Extract<SignalMessage, { type: "offer" }>): Promise<SignalMessage> {
  if (!(await verifyDescription(config.secret, "phone", offer.sdp, offer.proof))) {
    return { type: "refused", reason: "This phone isn't paired with this computer. Scan the code in Rolla again." };
  }
  phones.get(from)?.connection.close();
  const connection = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS });
  const phone: Phone = { id: from, connection, info: { id: from, state: "new", route: "unknown", rttMs: null, cause: null } };
  phones.set(from, phone);
  connection.onconnectionstatechange = () => {
    const state = connection.connectionState;
    phone.info = { ...phone.info, state };
    if (state === "connected") void connectionRoute(connection).then(({ route, rttMs }) => { phone.info = { ...phone.info, route, rttMs, cause: null }; report(); });
    if (state === "failed") {
      // Say why, from the addresses each side offered, and keep it listed a while so it can be read.
      phone.info = { ...phone.info, cause: diagnoseFailure(sdpCandidates(offer.sdp), sdpCandidates(connection.localDescription?.sdp ?? "")) };
      setTimeout(() => { if (phones.get(from) === phone) { phones.delete(from); report(); } }, FAILED_SHOWN_MS);
      connection.close();
    }
    if (state === "closed" && phones.get(from) === phone && phone.info.cause === null) phones.delete(from);
    report();
  };
  connection.ondatachannel = ({ channel }) => {
    if (channel.label === RPC_CHANNEL) serveRpc(channel);
    else {
      const request = parseMediaLabel(channel.label);
      if (request) void serveMedia(channel, request);
      else channel.close();
    }
  };
  await connection.setRemoteDescription({ type: "offer", sdp: offer.sdp });
  await connection.setLocalDescription(await connection.createAnswer());
  await iceGatheringDone(connection);
  const sdp = connection.localDescription!.sdp;
  report();
  return { type: "answer", sdp, proof: await signDescription(config.secret, "host", sdp), platform: config.platform };
}

function serveRpc(channel: RTCDataChannel): void {
  rpcChannels.add(channel);
  channel.addEventListener("close", () => rpcChannels.delete(channel));
  channel.onmessage = (event) => {
    let request: PhoneRpcRequest;
    try { request = JSON.parse(String(event.data)) as PhoneRpcRequest; } catch { return; }
    host.rpc(request.method, request.params).then(
      (result) => channel.readyState === "open" && channel.send(JSON.stringify({ id: request.id, result })),
      (error: unknown) => channel.readyState === "open" && channel.send(JSON.stringify({ id: request.id, error: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error) })),
    );
  };
}

/**
 * Sends a video or cover down its channel. The phone grants bytes ("credit:<n>") as it plays, so
 * the conversion here only runs as far ahead as the phone wants; closing the channel stops it.
 */
async function serveMedia(channel: RTCDataChannel, request: MediaRequest): Promise<void> {
  channel.binaryType = "arraybuffer";
  channel.bufferedAmountLowThreshold = MAX_BUFFERED / 2;
  let credit = 0;
  let closed = false;
  let wake: (() => void) | null = null;
  const nudge = () => { const resume = wake; wake = null; resume?.(); };
  const waitFor = (ready: () => boolean) => new Promise<void>((resolve) => {
    const check = () => { if (closed || ready()) resolve(); else wake = check; };
    check();
  });
  channel.onmessage = (event) => {
    const text = typeof event.data === "string" ? event.data : "";
    if (text.startsWith("credit:")) { credit += Math.max(0, Number(text.slice(7)) || 0); nudge(); }
  };
  channel.onbufferedamountlow = nudge;
  channel.onclose = () => { closed = true; nudge(); };
  await waitFor(() => channel.readyState === "open");

  let stream: number | null = null;
  try {
    for (let tries = 0; ; tries++) {
      const opened = await host.open(request);
      if ("id" in opened) {
        stream = opened.id;
        if (opened.startMs !== undefined && opened.quality && channel.readyState === "open") {
          const start: StreamStart = { startMs: opened.startMs, quality: opened.quality };
          channel.send(`start:${JSON.stringify(start)}`);
        }
        break;
      }
      // A file still in the cloud: Rolla asked for it, so wait a little and try again.
      if (opened.retryAfterMs && tries < 24 && !closed) {
        if (channel.readyState === "open") channel.send("status:downloading");
        await new Promise((resolve) => setTimeout(resolve, opened.retryAfterMs));
        continue;
      }
      throw new Error(opened.error);
    }
    while (!closed) {
      const bytes = await host.read(stream);
      if (!bytes) break;
      for (let offset = 0; offset < bytes.byteLength && !closed; offset += MEDIA_CHUNK_BYTES) {
        const slice = bytes.subarray(offset, offset + MEDIA_CHUNK_BYTES);
        await waitFor(() => credit >= slice.byteLength && channel.bufferedAmount < MAX_BUFFERED);
        // Closing, even if its close event hasn't come yet: stop.
        if (closed || channel.readyState !== "open") { closed = true; break; }
        channel.send(slice.slice());
        credit -= slice.byteLength;
      }
    }
    if (!closed && channel.readyState === "open") channel.send("end");
  } catch (error) {
    if (!closed && channel.readyState === "open") channel.send(`error:${error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error)}`);
  } finally {
    if (stream !== null) void host.close(stream);
    // The phone closes the channel once it has everything; don't hold it open forever if it doesn't.
    setTimeout(() => channel.close(), 60_000);
  }
}

void start();
