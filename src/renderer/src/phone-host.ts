// The hidden page that connects phones to this computer (src/main/phone-viewer.ts opens it).
//
// It stays in this computer's signaling rooms, one for the owner's phones and one for each guest, answers
// each phone that proves it holds its key, and then serves the phone over WebRTC data channels: library
// requests on the "rpc" channel, and videos and covers on a channel each (protocol in phone-link.ts).
// What a phone may have, Rolla's main process decides at every request.
//
// It also waits wherever a new phone may come from: the room of the account, for phones signed in to it,
// and the room of each code given out, on the screen or in an invite. There a phone can do nothing but
// be let in (src/shared/phone-pairing.ts).
import type { PhoneAsker, PhoneConnection, PhoneHostApi, PhoneHostCode, PhoneHostConfig, PhoneHostReport } from "../../shared/types";
import {
  connectionRoute, iceGatheringDone, MEDIA_CHUNK_BYTES, parseMediaLabel, PHONE_ICE_SERVERS, RPC_CHANNEL,
  sdpFingerprints, signalUrl, signDescription, verifyDescription, type MediaRequest, type PhoneEvent, type PhoneRpcRequest, type ServerNotice, type SignalMessage, type StreamStart,
} from "./phone-link";
import { diagnoseFailure, sdpCandidates } from "../../shared/phone-outcome";
import { commitmentTo, isKey, isPhoneKind, matchingNumber, newKey, roomForCode, type CodeOffer, type PhoneKind } from "../../shared/phone-pairing";
import { ACCOUNT_ROOM, ROOM_ENDED, sessionProtocols, type AccountNotice, type HostMessage } from "../../shared/phone-signal";

declare global { interface Window { rollaHost: PhoneHostApi } }
const host = window.rollaHost;

/** Keep at most this much waiting in a data channel's send buffer. */
const MAX_BUFFERED = 1024 * 1024;
const PING_MS = 25_000;
/** How long the server gets to answer after the computer slept, before the connection to it is made again. */
const PONG_MS = 5000;
/** How long a phone counts as watching once it has been sent a whole video, which it may still be playing. */
const PLAYED_OUT_MS = 90_000;
/** How long a phone that couldn't connect stays listed, with the reason, in Rolla's window. */
const FAILED_SHOWN_MS = 120_000;

/** How long a guest's phone waits for its key until this computer is in its room. */
const ENTER_MS = 4000;

interface Phone { id: string; connection: RTCPeerConnection; info: PhoneConnection; guest: boolean; playing: number }
const phones = new Map<string, Phone>();
/** Every phone's open rpc channel, and whether it is a guest's, to tell them when the shared watch state changes. */
const rpcChannels = new Map<RTCDataChannel, { guest: boolean }>();
let signaling: PhoneHostReport["signaling"] = "connecting";
let lastError: string | null = null;

function report(): void {
  void host.report({ signaling, phones: [...phones.values()].map((phone) => phone.info), error: lastError });
}

// ---------- Rooms ----------

/** Why the computer is about to be out of reach, which every room is told, also one that is entered meanwhile. */
let away: "asleep" | "closed" | "off" | null = null;
const rooms = new Set<Room>();

type FromServer = { from?: string; session?: string; data?: SignalMessage; notice?: ServerNotice | AccountNotice };
interface RoomEvents { message(message: FromServer, reply: (to: string, data: SignalMessage) => void): void; open?(): void; closed?(event: CloseEvent): void }

/** A place on the phone server where this computer waits for phones. It comes back by itself when the connection is lost. */
class Room {
  private socket: WebSocket | null = null;
  private left = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waitingForPong: ReturnType<typeof setTimeout> | undefined;
  private isEntered: () => void = () => undefined;
  /** Once this computer was in the room for the first time. */
  readonly entered = new Promise<void>((resolve) => { this.isEntered = resolve; });

  /** query: what else the server is told of this computer as it enters. */
  constructor(private readonly config: PhoneHostConfig, private readonly name: string, private readonly query: Record<string, string>, private readonly events: RoomEvents) {
    rooms.add(this);
    this.enter();
  }

  tell(message: HostMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** Leaves for good. done: what the room was for has ended, so that it forgets this computer. */
  leave(done: boolean): void {
    if (done) this.tell({ done: true });
    this.left = true;
    rooms.delete(this);
    clearTimeout(this.timer);
    this.socket?.close();
  }

  /** The computer woke up: the connection may be gone without the browser having noticed. */
  check(): void {
    const { socket } = this;
    if (socket?.readyState !== WebSocket.OPEN) { clearTimeout(this.timer); this.enter(); return; }
    socket.send("ping");
    clearTimeout(this.waitingForPong);
    this.waitingForPong = setTimeout(() => { if (this.socket === socket) { this.detach(socket); this.enter(); } }, PONG_MS);
  }

  /** Whether everything sent has gone out, also of a room that is being left. */
  get flushed(): boolean { return !this.socket || this.socket.readyState === WebSocket.CLOSED || this.socket.bufferedAmount === 0; }

  /** Lets go of a dead connection, whose close event may come minutes later. */
  private detach(socket: WebSocket): void {
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  }

  private enter(): void {
    if (this.left) return;
    if (this.socket) this.detach(this.socket);
    const address = new URL(signalUrl(this.config.phoneUrl, this.name, "host"));
    for (const [key, value] of Object.entries(this.query)) address.searchParams.set(key, value);
    const socket = new WebSocket(address, sessionProtocols(this.config.session));
    this.socket = socket;
    let ping: ReturnType<typeof setInterval> | undefined;
    socket.onopen = () => {
      this.attempt = 0;
      this.isEntered();
      if (away) this.tell({ away });
      ping = setInterval(() => (socket.readyState === WebSocket.OPEN ? socket.send("ping") : clearInterval(ping)), PING_MS);
      this.events.open?.();
    };
    socket.onmessage = (event) => {
      if (event.data === "pong") { clearTimeout(this.waitingForPong); return; }
      let message: FromServer;
      try { message = JSON.parse(String(event.data)) as FromServer; } catch { return; }
      this.events.message(message, (to, data) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ to, data })); });
    };
    socket.onclose = (event) => {
      clearInterval(ping);
      clearTimeout(this.waitingForPong);
      if (this.left) return;
      this.events.closed?.(event);
      // A newer connection from this computer replaced this one: leave it be.
      if (event.code === 4000) return;
      this.timer = setTimeout(() => this.enter(), Math.min(30_000, 1000 * 2 ** this.attempt++));
    };
  }
}

async function start(): Promise<void> {
  const config = await host.config();
  if (!config) return;
  // The shared watch state changed, in Rolla's window or on a phone: every phone reloads what it shows of
  // it. A guest's is told only of what is in the library.
  host.onChanged((change) => {
    const event: PhoneEvent = { event: "changed", what: change.what, ...(change.instructionalId ? { instructionalId: change.instructionalId } : {}) };
    const message = JSON.stringify(event);
    const forGuests = change.what === "library" || change.what === "labels";
    for (const [channel, { guest }] of rpcChannels) if (channel.readyState === "open" && (!guest || forGuests)) channel.send(message);
  });
  host.onRemoved((device) => {
    // Closing here fires no event of its own.
    for (const phone of [...phones.values()]) if (phone.info.device === device) { phone.connection.close(); phones.delete(phone.id); }
    report();
  });
  ownRoom(config);
  follow(host.onGuestRooms, host.guestRooms, (next) => {
    for (const [name, room] of guests) if (!next.includes(name)) { guests.delete(name); room.leave(true); }
    for (const name of next) if (!guests.has(name)) guests.set(name, waitForPhones(config, name));
  });
  const ending = new Set<string>();
  follow(host.onEndedRooms, host.endedRooms, (names) => {
    for (const name of names) if (!ending.has(name)) { ending.add(name); endRoom(config, name); }
  });
  const account = config.session ? accountRoom(config) : null;
  let codes: CodeRoom[] = [];
  const setCodes = (next: PhoneHostCode[]) => {
    const kept = codes.filter((item) => next.some((code) => code.code === item.code));
    for (const item of codes) if (!kept.includes(item)) item.leave();
    codes = [...kept, ...next.filter((code) => !kept.some((item) => item.code === code.code)).map((code) => new CodeRoom(config, code))];
  };
  follow(host.onCodes, host.codes, setCodes);
  host.onAway((reason) => {
    const told = [...rooms];
    if (reason === "signed-out") account?.leave(true);
    else if (reason === "forgotten") for (const item of told) item.leave(true);
    else {
      away = reason;
      for (const item of told) item.tell({ away });
      if (reason === null) for (const item of told) item.check();
    }
    void whenFlushed(told).then(() => host.awayTold());
  });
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

/** Keeps up with something Rolla tells of: as it is now, and then each change. */
function follow<T>(onChange: (listener: (value: T) => void) => void, now: () => Promise<T>, take: (value: T) => void): void {
  let told = false;
  onChange((value) => { told = true; take(value); });
  void now().then((value) => { if (!told) take(value); });
}

/** Once what the rooms were told has left this computer, or a moment later if the network takes nothing. */
async function whenFlushed(told: readonly Room[]): Promise<void> {
  for (let tries = 0; tries < 20 && !told.every((room) => room.flushed); tries++) await new Promise((resolve) => setTimeout(resolve, 25));
}

/** The rooms of the guests, by name. */
const guests = new Map<string, Room>();

/** A room where phones this computer knows find it. */
function waitForPhones(config: PhoneHostConfig, name: string, events: Partial<RoomEvents> = {}): Room {
  return new Room(config, name, {}, {
    ...events,
    message: (message, reply) => {
      const { from, data } = message;
      events.message?.(message, reply);
      if (!from || data?.type !== "offer") return;
      void answer(config, from, data).then(
        (answered) => reply(from, answered),
        (error: unknown) => { lastError = `A phone couldn't connect: ${error instanceof Error ? error.message : String(error)}`; report(); },
      );
    },
  });
}

/**
 * Tells a removed guest's room that it has ended, until the server has heard. Leaving it says so too, but
 * only if this computer was connected to it then.
 */
function endRoom(config: PhoneHostConfig, name: string): void {
  const room = new Room(config, name, { done: "true" }, {
    message: () => undefined,
    closed: (event) => { if (event.code === ROOM_ENDED) { room.leave(false); void host.roomEnded(name); } },
  });
}

/** The room of the owner's phones, which also tells how this computer gets on with the phone server. */
function ownRoom(config: PhoneHostConfig): void {
  waitForPhones(config, config.room, {
    open: () => { signaling = "online"; lastError = null; report(); },
    message: ({ notice }) => { if (notice?.type === "needs-account") { signaling = "needs-account"; report(); } },
    closed: (event) => {
      signaling = "offline";
      if (event.code !== 4000) lastError = navigator.onLine ? "Can't reach the phone server. Trying again…" : "This computer is offline. Trying again…";
      report();
    },
  });
}

/** The room of the account, where phones signed in to it come to be let in. */
function accountRoom(config: PhoneHostConfig): Room {
  // The server hangs up on phones whose sign-in was ended, as it only asks about it when they come.
  const hangUp = (ended: string[]) => { if (ended.length) room.tell({ ended }); };
  const room = new Room(config, ACCOUNT_ROOM, { computer: config.room }, {
    open: () => void host.endedSessions().then(hangUp),
    message: (message, reply) => {
      const { from, session, data, notice } = message;
      // A phone signed out of the account or deleted it, another computer removed one, or this computer's own session ended.
      if (notice?.type === "account-changed" || notice?.type === "signed-out") { void host.accountTouched(); return; }
      if (!from || !session || data?.type !== "offer") return;
      void letIn(config, data, session).then(
        (answered) => reply(from, answered),
        (error: unknown) => { lastError = `A phone couldn't be let in: ${reasonOf(error)}`; report(); },
      );
    },
  });
  host.onEndedSessions(hangUp);
  return room;
}

/** A phone that is signed in to the account. One that came with a code before says which it is, and proves it with its key. */
async function letIn(config: PhoneHostConfig, offer: Offer, session: string): Promise<SignalMessage> {
  const device = offer.device ?? null;
  const access = device === null ? null : await host.access(device);
  const proved = access !== null && (await verifyDescription(access.key, "phone", offer.sdp, offer.proof));
  return introduce(config, offer, null, (channel) => serveOnce(channel, async (method, params) => {
    if (method !== "signedIn" || !isPhoneKind(params.kind)) throw new Error("Only signing in is possible here.");
    return host.signedIn({ name: nameIn(params), kind: params.kind, session, device, proved });
  }));
}

/** Why a remote method failed, without what Electron puts around it. */
const reasonOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));

type Offer = Extract<SignalMessage, { type: "offer" }>;

async function answer(config: PhoneHostConfig, from: string, offer: Offer): Promise<SignalMessage> {
  // A phone with a key of its own says which it is. One without was paired by an older Rolla's link.
  const device = offer.device ?? null;
  const access = await host.access(device);
  if (!access || !(await verifyDescription(access.key, "phone", offer.sdp, offer.proof))) {
    return { type: "refused", reason: "This phone isn't paired with this computer. Click Phone in Rolla on the computer to pair it." };
  }
  phones.get(from)?.connection.close();
  const connection = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS });
  const phone: Phone = { id: from, connection, info: { id: from, device, state: "new", route: "unknown", rttMs: null, cause: null, watching: false }, guest: access.guest, playing: 0 };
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
    if (channel.label === RPC_CHANNEL) serveRpc(channel, phone);
    else {
      const request = parseMediaLabel(channel.label);
      if (!request) channel.close();
      else if (request.kind === "play") { playing(phone, 1); void serveMedia(channel, { device }, request).then((sent) => (sent ? setTimeout(() => playing(phone, -1), PLAYED_OUT_MS) : playing(phone, -1))); }
      else void serveMedia(channel, { device }, request);
    }
  };
  const sdp = await describe(connection, offer);
  report();
  return { type: "answer", sdp, proof: await signDescription(access.key, "host", sdp), platform: config.platform };
}

/** Counts the videos a phone is being sent, or was just sent the last of. */
function playing(phone: Phone, change: 1 | -1): void {
  phone.playing += change;
  const watching = phone.playing > 0;
  if (watching === phone.info.watching) return;
  phone.info = { ...phone.info, watching };
  report();
}

/** Takes the phone's offer and makes this side's answer, with its network addresses in it. */
async function describe(connection: RTCPeerConnection, offer: Offer): Promise<string> {
  await connection.setRemoteDescription({ type: "offer", sdp: offer.sdp });
  await connection.setLocalDescription(await connection.createAnswer());
  await iceGatheringDone(connection);
  return connection.localDescription!.sdp;
}

// ---------- Letting in a new phone ----------

const nameIn = (params: Record<string, unknown>) => (typeof params.name === "string" ? params.name : "");

/** A connection with a phone that has no key yet. key: what both sides sign with, or null when there is nothing to. serve: gets its request channel. media: gets its others. */
async function introduce(config: PhoneHostConfig, offer: Offer, key: string | null, serve: (channel: RTCDataChannel, connection: RTCPeerConnection) => void, media?: (channel: RTCDataChannel) => void): Promise<SignalMessage> {
  const connection = new RTCPeerConnection({ iceServers: PHONE_ICE_SERVERS });
  connection.ondatachannel = ({ channel }) => {
    if (channel.label !== RPC_CHANNEL) { if (media) media(channel); else channel.close(); return; }
    // The phone closes it once it has its key, or gives up.
    channel.addEventListener("close", () => connection.close());
    serve(channel, connection);
  };
  // Long enough for the person to compare the numbers; a phone that was let in leaves by itself.
  setTimeout(() => connection.close(), 11 * 60_000);
  const sdp = await describe(connection, offer);
  return { type: "answer", sdp, proof: key ? await signDescription(key, "host", sdp) : null, platform: config.platform };
}

/** Answers a phone's requests, one reply to each. */
function serveRequests(channel: RTCDataChannel, handle: (method: string, params: Record<string, unknown>) => Promise<unknown>): void {
  channel.onmessage = (event) => {
    let request: { id?: unknown; method?: unknown; params?: unknown };
    try { request = JSON.parse(String(event.data)) as typeof request; } catch { return; }
    const reply = (answer: object) => { if (channel.readyState === "open") channel.send(JSON.stringify({ id: request.id, ...answer })); };
    handle(String(request.method), (request.params ?? {}) as Record<string, unknown>).then((result) => reply({ result }), (error: unknown) => reply({ error: reasonOf(error) }));
  };
}

/** The same for a request that can be made once. */
function serveOnce(channel: RTCDataChannel, handle: (method: string, params: Record<string, unknown>) => Promise<unknown>): void {
  let done = false;
  serveRequests(channel, async (method, params) => {
    if (done) throw new Error("This already happened. Start again.");
    done = true;
    return handle(method, params);
  });
}

/** Connections one code may start: enough for a few tries, too few to be worth guessing with. */
const CODE_TRIES = 20;

/** The room of a code given out: the one on show, to pair with, or an invite's. A connection made here can only let a phone in. */
class CodeRoom {
  private room: Room | null = null;
  private left = false;
  private tries = 0;

  constructor(private readonly config: PhoneHostConfig, private readonly given: PhoneHostCode) {
    void roomForCode(given.code).then((name) => {
      if (this.left) return;
      this.room = new Room(config, name, { until: String(given.expiresAt) }, {
        message: ({ from, data }, reply) => {
          if (!from || data?.type !== "offer") return;
          void this.answer(data).then(
            (answered) => reply(from, answered),
            (error: unknown) => { lastError = `A phone couldn't be let in: ${reasonOf(error)}`; report(); },
          );
        },
      });
    });
  }

  get code(): string { return this.given.code; }

  /** The code ended. Connections made with it stay a moment, so a phone that was let in gets its key. */
  leave(): void {
    this.left = true;
    this.room?.leave(true);
  }

  private async answer(offer: Offer): Promise<SignalMessage> {
    const { given, config } = this;
    if (++this.tries > CODE_TRIES) return { type: "refused", reason: "This code was tried too often. Ask for a new one." };
    if (given.kind === "invite") {
      const invitation = await host.offer();
      return introduce(config, offer, null, (channel) => serveInvite(channel, given.code, invitation), (channel) => {
        const request = parseMediaLabel(channel.label);
        if (request?.kind === "cover") void serveMedia(channel, { invite: given.code }, request);
        else channel.close();
      });
    }
    // A phone that scanned the code signs with its token. One that typed it has nothing to sign with, and is confirmed by the person.
    const scanned = offer.proof !== null;
    if (scanned && !(await verifyDescription(given.token, "phone", offer.sdp, offer.proof))) return { type: "refused", reason: "That code no longer works. Scan the one Rolla shows now." };
    return introduce(config, offer, scanned ? given.token : null, (channel, connection) => {
      let waiting = false;
      const gone = () => { if (waiting) { waiting = false; void host.pairLeft(); } };
      connection.onconnectionstatechange = () => { if (["failed", "closed", "disconnected"].includes(connection.connectionState)) gone(); };
      channel.addEventListener("close", gone);
      servePairing(channel, connection, scanned, (value) => { waiting = value; });
    });
  }
}

/** An invite: what it is to, and then the key for whoever takes it. */
function serveInvite(channel: RTCDataChannel, code: string, offer: CodeOffer): void {
  serveRequests(channel, async (method, params) => {
    if (method === "look") return offer;
    if (method === "accept" && isPhoneKind(params.kind)) {
      const result = await host.accept({ code, kind: params.kind });
      // The phone goes to its room next: this computer should be there by then.
      await Promise.race([guests.get(result.room)?.entered, new Promise((resolve) => setTimeout(resolve, ENTER_MS))]);
      return result;
    }
    // An app from before invites asks to pair.
    throw new Error(method === "start" ? "Update the Rolla app to use this invite." : "Only this invite can be used here.");
  });
}

/** The requests of PairingRpc (phone-link.ts) for a phone beside the computer, each allowed once and in order. */
function servePairing(channel: RTCDataChannel, connection: RTCPeerConnection, scanned: boolean, setWaiting: (waiting: boolean) => void): void {
  let phone: { name: string; kind: PhoneKind; commitment: string; nonce: string } | null = null;
  let done = false;
  serveRequests(channel, async (method, params) => {
    const name = nameIn(params);
    if (method === "look") return { kind: "pair" } satisfies CodeOffer;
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
  });
}

// ---------- Serving a paired phone ----------

function serveRpc(channel: RTCDataChannel, { info: { device }, guest }: Phone): void {
  rpcChannels.set(channel, { guest });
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
 * Resolves to whether all of it was sent.
 */
async function serveMedia(channel: RTCDataChannel, asker: PhoneAsker, request: MediaRequest): Promise<boolean> {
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
      const opened = await host.open(asker, request);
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
    if (closed || channel.readyState !== "open") return false;
    channel.send("end");
    return true;
  } catch (error) {
    if (!closed && channel.readyState === "open") channel.send(`error:${reasonOf(error)}`);
    return false;
  } finally {
    if (stream !== null) void host.close(stream);
    // The phone closes the channel once it has everything; don't hold it open forever if it doesn't.
    setTimeout(() => channel.close(), 60_000);
  }
}

void start();
