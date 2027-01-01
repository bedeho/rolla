// The hidden page that connects phones to this computer (src/main/phone-viewer.ts opens it).
//
// It stays in this computer's signaling room, answers each phone that proves it holds its key, and
// then serves the phone over WebRTC data channels: library requests on the "rpc" channel, and videos
// and covers on a channel each (protocol in phone-link.ts). While Rolla shows a pairing code it also
// waits in that code's room, where a phone can do nothing but pair (src/shared/phone-pairing.ts).
import type { PhoneConnection, PhoneHostApi, PhoneHostConfig, PhoneHostPairing, PhoneHostReport } from "../../shared/types";
import {
  connectionRoute, iceGatheringDone, MEDIA_CHUNK_BYTES, parseMediaLabel, PHONE_ICE_SERVERS, RPC_CHANNEL,
  sdpFingerprints, signalUrl, signDescription, verifyDescription, type MediaRequest, type PhoneEvent, type PhoneRpcRequest, type ServerNotice, type SignalMessage, type StreamStart,
} from "./phone-link";
import { diagnoseFailure, sdpCandidates } from "../../shared/phone-outcome";
import { commitmentTo, isKey, isPhoneKind, matchingNumber, newKey, roomForCode, roomForSecret, type PhoneKind } from "../../shared/phone-pairing";
import { hostProtocols } from "../../shared/phone-signal";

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
  host.onRemoved((device) => {
    // Closing here fires no event of its own.
    for (const phone of [...phones.values()]) if (phone.info.device === device) { phone.connection.close(); phones.delete(phone.id); }
    report();
  });
  connectSignaling(config, room, 0);
  let pairing: PairingRoom | null = null;
  const pair = (next: PhoneHostPairing | null) => { pairing?.leave(); pairing = next && new PairingRoom(config, next); };
  host.onPairing(pair);
  void host.pairing().then((current) => { if (current && !pairing) pair(current); });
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
  const socket = new WebSocket(signalUrl(config.phoneUrl, room, "host"), hostProtocols(config.session));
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
    let message: { from?: string; data?: SignalMessage; notice?: ServerNotice };
    try { message = JSON.parse(String(event.data)) as typeof message; } catch { return; }
    if (message.notice?.type === "needs-account") { signaling = "needs-account"; report(); return; }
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

/** Why a remote method failed, without what Electron puts around it. */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));

type Offer = Extract<SignalMessage, { type: "offer" }>;

async function answer(config: PhoneHostConfig, from: string, offer: Offer): Promise<SignalMessage> {
  // A phone with a key of its own says which it is. One without was paired by an older Rolla's link.
  const device = offer.device ?? null;
  const key = device ? await host.deviceKey(device) : config.sharedLink ? config.secret : null;
  if (!key || !(await verifyDescription(key, "phone", offer.sdp, offer.proof))) {
    return { type: "refused", reason: "This phone isn't paired with this computer. Click Phone in Rolla on the computer to pair it." };
  }
  phones.get(from)?.connection.close();
  const connection = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS });
  const phone: Phone = { id: from, connection, info: { id: from, device, state: "new", route: "unknown", rttMs: null, cause: null } };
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
    if (channel.label === RPC_CHANNEL) serveRpc(channel, device);
    else {
      const request = parseMediaLabel(channel.label);
      if (request) void serveMedia(channel, request);
      else channel.close();
    }
  };
  const sdp = await describe(connection, offer);
  report();
  return { type: "answer", sdp, proof: await signDescription(key, "host", sdp), platform: config.platform };
}

/** Takes the phone's offer and makes this side's answer, with its network addresses in it. */
async function describe(connection: RTCPeerConnection, offer: Offer): Promise<string> {
  await connection.setRemoteDescription({ type: "offer", sdp: offer.sdp });
  await connection.setLocalDescription(await connection.createAnswer());
  await iceGatheringDone(connection);
  return connection.localDescription!.sdp;
}

// ---------- Pairing ----------

/** Connections one code may start: enough for a few tries, too few to be worth guessing with. */
const PAIRING_TRIES = 10;

/** The room of the code on show. A connection made here can only pair. */
class PairingRoom {
  private socket: WebSocket | null = null;
  private left = false;
  private tries = 0;

  constructor(private readonly config: PhoneHostConfig, private readonly pairing: PhoneHostPairing) {
    void roomForCode(pairing.code).then((room) => this.enter(room, 0));
  }

  /** The code ended. Connections made with it stay a moment, so a paired phone gets its key. */
  leave(): void {
    this.left = true;
    this.socket?.close();
  }

  private enter(room: string, attempt: number): void {
    if (this.left) return;
    const socket = new WebSocket(signalUrl(this.config.phoneUrl, room, "host"), hostProtocols(this.config.session));
    this.socket = socket;
    let ping: ReturnType<typeof setInterval> | undefined;
    socket.onopen = () => { attempt = 0; ping = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send("ping"), PING_MS); };
    socket.onmessage = (event) => {
      let message: { from?: string; data?: SignalMessage };
      try { message = JSON.parse(String(event.data)) as typeof message; } catch { return; }
      const { from, data } = message;
      if (!from || data?.type !== "offer") return;
      void this.answer(data).then(
        (reply) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ to: from, data: reply })),
        (error: unknown) => { lastError = `A phone couldn't be paired: ${reasonOf(error)}`; report(); },
      );
    };
    socket.onclose = () => {
      clearInterval(ping);
      if (!this.left) setTimeout(() => this.enter(room, attempt + 1), Math.min(30_000, 1000 * 2 ** attempt));
    };
  }

  private async answer(offer: Offer): Promise<SignalMessage> {
    if (++this.tries > PAIRING_TRIES) return { type: "refused", reason: "This code was tried too often. Get a new one in Rolla on your computer." };
    // A phone that scanned the code signs with its token. One that typed it has nothing to sign with, and is confirmed by the person.
    const scanned = offer.proof !== null;
    if (scanned && !(await verifyDescription(this.pairing.token, "phone", offer.sdp, offer.proof))) return { type: "refused", reason: "That code no longer works. Scan the one Rolla shows now." };
    const connection = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS });
    let waiting = false;
    const gone = () => { if (waiting) { waiting = false; void host.pairLeft(); } };
    connection.onconnectionstatechange = () => { if (["failed", "closed", "disconnected"].includes(connection.connectionState)) gone(); };
    connection.ondatachannel = ({ channel }) => {
      if (channel.label !== RPC_CHANNEL) { channel.close(); return; }
      // The phone closes it once it has its key, or gives up.
      channel.addEventListener("close", () => { gone(); connection.close(); });
      servePairing(channel, connection, scanned, (value) => { waiting = value; });
    };
    // Long enough for the person to compare the numbers; a paired phone leaves by itself.
    setTimeout(() => connection.close(), 11 * 60_000);
    const sdp = await describe(connection, offer);
    return { type: "answer", sdp, proof: scanned ? await signDescription(this.pairing.token, "host", sdp) : null, platform: this.config.platform };
  }
}

/** The requests of PairingRpc (phone-link.ts), each allowed once and in order. */
function servePairing(channel: RTCDataChannel, connection: RTCPeerConnection, scanned: boolean, setWaiting: (waiting: boolean) => void): void {
  let phone: { name: string; kind: PhoneKind; commitment: string; nonce: string } | null = null;
  let done = false;
  const handle = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    const name = typeof params.name === "string" ? params.name : "";
    if (done) throw new Error("Pairing already ended. Start again.");
    if (method === "scanned" && scanned && isPhoneKind(params.kind)) {
      done = true;
      return host.pair({ name, kind: params.kind, number: null });
    }
    if (method === "start" && !scanned && !phone && isPhoneKind(params.kind) && isKey(params.commitment)) {
      phone = { name, kind: params.kind, commitment: params.commitment, nonce: newKey() };
      return { nonce: phone.nonce };
    }
    if (method === "reveal" && phone && isKey(params.nonce)) {
      done = true;
      if ((await commitmentTo(params.nonce)) !== phone.commitment) throw new Error("The phone changed its half of the number. Start again.");
      const number = await matchingNumber(
        { phone: sdpFingerprints(connection.remoteDescription!.sdp), computer: sdpFingerprints(connection.localDescription!.sdp) },
        { phone: params.nonce, computer: phone.nonce },
      );
      setWaiting(true);
      try { return await host.pair({ name: phone.name, kind: phone.kind, number }); } finally { setWaiting(false); }
    }
    throw new Error("Only pairing is possible here.");
  };
  channel.onmessage = (event) => {
    let request: { id?: unknown; method?: unknown; params?: unknown };
    try { request = JSON.parse(String(event.data)) as typeof request; } catch { return; }
    const reply = (answer: object) => { if (channel.readyState === "open") channel.send(JSON.stringify({ id: request.id, ...answer })); };
    handle(String(request.method), (request.params ?? {}) as Record<string, unknown>).then((result) => reply({ result }), (error: unknown) => reply({ error: reasonOf(error) }));
  };
}

// ---------- Serving a paired phone ----------

function serveRpc(channel: RTCDataChannel, device: string | null): void {
  rpcChannels.add(channel);
  channel.addEventListener("close", () => rpcChannels.delete(channel));
  channel.onmessage = (event) => {
    let request: PhoneRpcRequest;
    try { request = JSON.parse(String(event.data)) as PhoneRpcRequest; } catch { return; }
    host.rpc(device, request.method, request.params).then(
      (result) => channel.readyState === "open" && channel.send(JSON.stringify({ id: request.id, result })),
      (error: unknown) => channel.readyState === "open" && channel.send(JSON.stringify({ id: request.id, error: reasonOf(error) })),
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
    if (!closed && channel.readyState === "open") channel.send(`error:${reasonOf(error)}`);
  } finally {
    if (stream !== null) void host.close(stream);
    // The phone closes the channel once it has everything; don't hold it open forever if it doesn't.
    setTimeout(() => channel.close(), 60_000);
  }
}

void start();
