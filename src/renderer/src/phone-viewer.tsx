// The Phone button in the top bar and its dialog. Until phone viewing is on, it explains the phone app
// and where to get it. After that it lists the owner's phones and guests, says how each is doing, and adds
// and removes them: a phone by signing in with the same email or with a code, a guest with a code to send.
// It also holds the switch that has Rolla open at login and keep this computer awake. Phones need a Rolla
// account, so without one it asks for that first.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Laptop, RefreshCw, Smartphone, User } from "lucide-react";
import type { PhoneConnection, PhoneDevice, PhoneInvite, PhonePairingStatus, PhoneViewerStatus } from "../../shared/types";
import { WEBSITE_NAME } from "../../shared/app-config";
import { failureSummary } from "../../shared/phone-outcome";
import { type PhoneApps } from "../../shared/phone-apps";
import { formatMatchingNumber, formatPairingCode, MAX_GUESTS } from "../../shared/phone-pairing";
import { dismissToast, notifyError, showToast, usePresence, type PresenceState } from "./feedback";
import { PhoneShot, QrCode, StoreButtons } from "./phone-app";
import { onPairPhone, refreshPhoneApps, usePhoneStatus } from "./phone-status";
import { askPerson } from "./question";
import { signUp } from "./sign-up";
import "./phone-viewer.css";

const ROUTES: Record<PhoneConnection["route"], string> = {
  "local-network": "On this computer’s network",
  direct: "Directly over the internet",
  relay: "Through a relay",
  unknown: "Finding out how it is connected",
};

const clock = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
/** Days from today to a moment's day: -1 for yesterday. */
const daysFromToday = (at: number): number => Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);

/** When a phone was last here, in words. */
function lastSeen(at: number | null): string {
  if (at === null) return "Not connected yet";
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 2) return "Here a moment ago";
  if (minutes < 60) return `Last here ${minutes} minutes ago`;
  const days = daysFromToday(at);
  return days >= 0 ? `Last here today ${clock(at)}` : days === -1 ? "Last here yesterday" : `Last here ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
}

/** How a phone is doing, and the same in more detail for whoever points at it. */
function stateOf(connections: PhoneConnection[], lastSeenAt: number | null): { text: string; tone?: "on"; title?: string } {
  const best = connections.find((phone) => phone.state === "connected" && phone.watching) ?? connections.find((phone) => phone.state === "connected") ?? connections.at(-1);
  if (!best) return { text: lastSeen(lastSeenAt) };
  if (best.state === "connected") return { text: best.watching ? "Watching now" : "Connected", tone: "on", title: `${ROUTES[best.route]}${best.rttMs !== null ? ` · ${best.rttMs} ms` : ""}` };
  if (best.state === "failed" || best.cause) return { text: `Couldn’t connect: ${failureSummary(best.cause ?? "unknown")}` };
  return { text: best.state === "disconnected" ? "Connection lost" : "Connecting…" };
}

/** When an invite ends: "tomorrow at 14:32". */
const inviteEnd = ({ expiresAt }: PhoneInvite): string => `${daysFromToday(expiresAt) > 0 ? "tomorrow" : "today"} at ${clock(expiresAt)}`;

function Point({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }): ReactElement {
  return <li>{icon}<span><strong>{title}</strong>{children}</span></li>;
}

/** What the phone app is and where to get it, shown until phone viewing is turned on. */
function PhoneIntro({ apps, needsAccount, busy, onTurnOn, onClose }: { apps: PhoneApps; needsAccount: boolean; busy: boolean; onTurnOn: () => void; onClose: () => void }): ReactElement {
  return (
    <div className="phone-intro">
      <div className="phone-intro-text">
        <h2 id="phone-title">Your library, on your phone</h2>
        <p>The Rolla app plays the instructionals on this computer, on iPhone and Android, at home or away.</p>
        <ul>
          <Point icon={<Smartphone />} title="Straight from this computer">Videos stream to your phone and are never uploaded.</Point>
          <Point icon={<RefreshCw />} title="One place to carry on">Your place, favourites and chapter stars are shared.</Point>
          <Point icon={<Laptop />} title="While Rolla is open here">Rolla can open by itself and keep this computer awake.</Point>
        </ul>
        {needsAccount ? <p>To connect a phone, sign up here first. It’s free.</p> : (
          <div>
            <p className="phone-intro-get">Get the app</p>
            <StoreButtons apps={apps} />
          </div>
        )}
        <div className="phone-actions">
          <button type="button" className="new" disabled={busy} onClick={onTurnOn}>{needsAccount ? "Sign up" : "Turn on phone viewing"}</button>
          <button type="button" className="key-test" onClick={onClose}>Not now</button>
        </div>
      </div>
      <div className="phone-intro-shots">
        <PhoneShot screen="home" />
        <PhoneShot screen="player" />
      </div>
    </div>
  );
}

/** A number a phone that typed the code shows too, for the person to compare. */
function Compare({ request, busy, onAnswer }: { request: NonNullable<PhonePairingStatus["request"]>; busy: boolean; onAnswer: (accept: boolean) => void }): ReactElement {
  return (
    <div className="phone-confirm" role="alertdialog" aria-labelledby="phone-confirm-title">
      <p id="phone-confirm-title">Does <strong>{request.name}</strong> show this number?</p>
      <output className="phone-number">{formatMatchingNumber(request.number)}</output>
      <p className="phone-note">Let it in only if it is your phone and the numbers are the same. It will be able to watch your whole library.</p>
      <div className="phone-actions">
        <button type="button" className="key-test" disabled={busy} onClick={() => onAnswer(false)}>No, don&apos;t</button>
        <button type="button" className="new" disabled={busy} onClick={() => onAnswer(true)}>Yes, let it in</button>
      </div>
    </div>
  );
}

/** The two ways to add a phone: signing in on it, or the code. */
function AddPhone({ status, busy, onAnswer }: { status: PhoneViewerStatus; busy: boolean; onAnswer: (accept: boolean) => void }): ReactElement {
  const { pairing, apps, email } = status;
  if (pairing?.request) return <Compare request={pairing.request} busy={busy} onAnswer={onAnswer} />;
  return (
    <>
      <ol className="phone-steps">
        <li>
          <h3>Get the app</h3>
          <StoreButtons apps={apps} compact />
        </li>
        <li>
          <h3>Sign in with {email ?? "the email of your Rolla account"}</h3>
          <p>Your library opens by itself.</p>
        </li>
      </ol>
      <div className="phone-or">or scan instead</div>
      <div className="phone-pairing" aria-busy={!pairing}>
        {pairing ? <QrCode text={pairing.link} label="QR code that lets a phone in to this computer" /> : <span className="phone-qr phone-qr-waiting" />}
        <div>
          <p>Tap <strong>Scan a code</strong> in the app, or type this one:</p>
          <output className="phone-code" aria-label={pairing ? `Code ${pairing.code.split("").join(" ")}` : undefined}>{pairing ? formatPairingCode(pairing.code) : "\u00a0"}</output>
        </div>
      </div>
    </>
  );
}

/** Naming a friend to invite. */
function InviteForm({ busy, onMake }: { busy: boolean; onMake: (name: string) => void }): ReactElement {
  const [name, setName] = useState("");
  const submit = (event: FormEvent) => { event.preventDefault(); if (name.trim()) onMake(name); };
  return (
    <form className="phone-invite" onSubmit={submit}>
      <label htmlFor="phone-guest">Their name</label>
      <input id="phone-guest" value={name} maxLength={40} autoComplete="off" autoFocus onChange={(event) => setName(event.target.value)} />
      <button type="submit" className="new" disabled={busy || !name.trim()}>Make the code</button>
    </form>
  );
}

/** The code of an invite, and a message to send it with. */
function InviteCode({ invite, onDone }: { invite: PhoneInvite; onDone: () => void }): ReactElement {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const code = formatPairingCode(invite.code);
  const message = `Come and watch my instructionals. Get the Rolla app from ${WEBSITE_NAME}, tap “Type a code” and enter ${code}. It works once, until ${inviteEnd(invite)}.`;
  return (
    <>
      <output className="phone-invite-code" aria-label={`Code ${invite.code.split("").join(" ")}`}>{code}</output>
      <div className="phone-message">
        <h3>Message</h3>
        <p>{message}</p>
      </div>
      <div className="phone-send">
        <button type="button" className="key-test" onClick={onDone}>Done</button>
        <button type="button" className="new" onClick={() => void navigator.clipboard.writeText(message).then(() => setCopied(true), (error: unknown) => notifyError("Couldn’t copy the message", error))}>{copied ? "Copied" : "Copy message"}</button>
      </div>
    </>
  );
}

/** A phone or guest in the list, with the one thing that can be done about it. */
function PhoneRow({ icon, name, state, action }: { icon: ReactNode; name: string; state: ReactNode; action?: { label: string; about: string; disabled: boolean; onClick: () => void } }): ReactElement {
  return (
    <li>
      {icon}
      <span className="phone-device"><strong>{name}</strong>{state}</span>
      {action && <button type="button" className="phone-plain" disabled={action.disabled} aria-label={action.about} onClick={action.onClick}>{action.label}</button>}
    </li>
  );
}

function AlwaysReachable({ status, busy, onChange }: { status: PhoneViewerStatus; busy: boolean; onChange: (on: boolean) => void }): ReactElement {
  const { alwaysReachable: on, canOpenAtLogin, keepsAwake } = status;
  const text = on
    ? `${canOpenAtLogin ? "Rolla opens when you log in and keeps this computer awake." : "Rolla keeps this computer awake. Open it again after a restart."} On a laptop, leave the lid open and the charger in.`
    : keepsAwake ? "Phones can only connect while Rolla is open. It keeps this computer awake for them." : "Phones can only connect while Rolla is open and this computer is awake.";
  return (
    <section className="phone-reachable">
      <div>
        <h3 id="phone-reachable">Always reachable</h3>
        <p>{text}</p>
      </div>
      <button type="button" className="phone-switch" role="switch" aria-checked={on} aria-labelledby="phone-reachable" disabled={busy} onClick={() => onChange(!on)}><span /></button>
    </section>
  );
}

const SIGNAL_TEXT: Record<Exclude<PhoneViewerStatus["signaling"], "online">, string> = {
  off: "Connecting to the phone server…",
  connecting: "Connecting to the phone server…",
  "needs-account": "Checking your Rolla account…",
  offline: "Can’t reach the phone server.",
};

/** What the dialog shows, apart from the explanation before phone viewing is on. */
type View = { page: "phones" } | { page: "add" } | { page: "invite" } | { page: "code"; invite: PhoneInvite };
const PHONES: View = { page: "phones" };

function PhoneDialog({ presence, status, startAdding, onChange, onClose }: { presence: PresenceState; status: PhoneViewerStatus; startAdding: boolean; onChange: (status: PhoneViewerStatus) => void; onClose: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>(startAdding ? { page: "add" } : PHONES);
  const run = (label: string, action: () => Promise<PhoneViewerStatus>) => {
    setBusy(true);
    return action().then(onChange, (error: unknown) => notifyError(label, error)).finally(() => setBusy(false));
  };
  // The stores the app is in, asked for as it is about to be shown.
  useEffect(refreshPhoneApps, []);
  const waitingForAccount = status.needsAccount && (status.devices.length > 0 || status.sharedLink);
  const intro = status.available && (!status.enabled || (status.needsAccount && !waitingForAccount));
  const ready = status.available && status.enabled && !status.needsAccount;
  const adding = ready && view.page === "add";
  const back = ready && view.page !== "phones";
  const leave = useCallback(() => (back ? setView(PHONES) : onClose()), [back, onClose]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") leave(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave]);
  // A code works only while someone is looking at it: made as it shows, again when it runs out, and ended as they leave.
  const code = status.pairing?.code;
  useEffect(() => {
    if (!adding || code) return;
    let live = true;
    window.rolla.phone.startPairing().then((next) => { if (live) onChange(next); }, (error: unknown) => notifyError("Couldn’t show a code", error));
    return () => { live = false; };
  }, [adding, code, onChange]);
  useEffect(() => {
    if (!adding) return;
    return () => { void window.rolla.phone.stopPairing().catch(() => undefined); };
  }, [adding]);
  // A phone came in, with the code or by signing in: back to the list, where it is.
  const own = status.devices.filter((device) => !device.guest);
  const newest = own[0]?.id;
  const before = useRef(newest);
  useEffect(() => {
    if (before.current === newest) return;
    const added = own.length > 0 && newest !== undefined && own[0].pairedAt > Date.now() - 60_000;
    before.current = newest;
    if (added) setView((current) => (current.page === "add" ? PHONES : current));
  });
  const turnOn = async () => {
    if (status.needsAccount && !(await signUp({ phone: true }))) return;
    if (!own.length) setView({ page: "add" });
    await run("Couldn’t turn on phone viewing", () => window.rolla.phone.setEnabled(true));
  };
  const makeInvite = (name: string) => {
    setBusy(true);
    window.rolla.phone.invite(name).then((invite) => setView({ page: "code", invite }), (error: unknown) => notifyError("Couldn’t make a code", error)).finally(() => setBusy(false));
  };
  const remove = async ({ id, name, guest }: PhoneDevice) => {
    const detail = guest ? "Their phone disconnects now. To let them back in, send a new code." : "It disconnects now. To use it again, sign in on it or scan a new code.";
    if (await askPerson({ title: `Remove ${name}?`, detail, confirm: "Remove", danger: true })) void run("Couldn’t remove it", () => window.rolla.phone.removeDevice(id));
  };
  const open = status.phones.filter((phone) => phone.state !== "closed");
  const guests = status.devices.filter((device) => device.guest);
  const places = guests.length + status.invites.length;
  const row = (device: PhoneDevice) => {
    const state = status.needsAccount ? { text: "Waiting for you to sign up", tone: "waiting", title: undefined } : stateOf(open.filter((phone) => phone.device === device.id), device.lastSeenAt);
    return (
      <PhoneRow key={device.id} icon={device.guest ? <User aria-hidden="true" /> : <Smartphone aria-hidden="true" />} name={device.name}
        state={<small className={state.tone} title={state.title}>{state.text}</small>}
        action={{ label: "Remove", about: `Remove ${device.name}`, disabled: busy, onClick: () => void remove(device) }} />
    );
  };
  const older = status.sharedLink && (
    <PhoneRow icon={<Smartphone aria-hidden="true" />} name="Phones paired with an older Rolla"
      state={<small className={status.needsAccount ? "waiting" : open.some((phone) => phone.device === null && phone.state === "connected") ? "on" : undefined}>{status.needsAccount ? "Waiting for you to sign up" : open.some((phone) => phone.device === null && phone.state === "connected") ? "Connected" : "They share one old code"}</small>}
      action={{ label: "Remove", about: "Remove the phones paired with an older Rolla", disabled: busy, onClick: () => void askPerson({
        title: "Remove the phones paired with an older Rolla?", detail: "Every phone and guest is removed with them, and can come back with a new code.", confirm: "Remove all", danger: true,
      }).then((yes) => { if (yes) void run("Couldn’t remove the phones", () => window.rolla.phone.resetPairing()); }) }} />
  );
  const title = (text: string, lead?: ReactNode) => (
    <div className="phone-head">
      <h2 id="phone-title">{text}</h2>
      {lead && <p>{lead}</p>}
    </div>
  );
  const page = (): ReactNode => {
    if (!status.available) return <>{title("Watch on your phone")}<p>This copy of Rolla has no phone server set up, so phone viewing isn&apos;t available.</p></>;
    if (status.needsAccount) return (
      <>
        {title("Sign up to keep using your phone", "Rolla on your phone now needs a free account. You won’t have to add it again.")}
        <ul className="phone-list" aria-label="Your phones">{status.devices.map(row)}{older}</ul>
        <button type="button" className="new phone-sign-up" onClick={() => void signUp({ phone: true })}>Sign up</button>
      </>
    );
    if (view.page === "add") return <>{title("Add a phone")}<AddPhone status={status} busy={busy} onAnswer={(accept) => void run("Couldn’t answer the phone", () => window.rolla.phone.confirmPairing(accept))} /></>;
    if (view.page === "invite") return <>{title("Invite a friend", "They can watch everything in your library and change nothing.")}<InviteForm busy={busy} onMake={makeInvite} /></>;
    if (view.page === "code") return <>{title(`Send this to ${view.invite.name}`, `It works once, until ${inviteEnd(view.invite)}.`)}<InviteCode invite={view.invite} onDone={() => setView(PHONES)} /></>;
    return (
      <>
        {title("Phones and guests")}
        {status.signaling !== "online" && <p className={`phone-signal phone-signal-${status.signaling}`} role="status">{(status.signaling === "offline" && status.error) || SIGNAL_TEXT[status.signaling]}</p>}
        <AlwaysReachable status={status} busy={busy} onChange={(on) => void run(on ? "Phones can’t always reach this computer yet" : "Couldn’t change that", () => window.rolla.phone.setAlwaysReachable(on))} />
        <section>
          <div className="phone-section"><h3>Your phones</h3><button type="button" className="key-test" onClick={() => setView({ page: "add" })}>Add a phone</button></div>
          {own.length > 0 || older ? <ul className="phone-list" aria-label="Your phones">{own.map(row)}{older}</ul> : <p className="phone-note">No phones yet.</p>}
        </section>
        <section>
          <div className="phone-section">
            <h3>Guests{places > 0 && <span> {places} of {MAX_GUESTS}</span>}</h3>
            <button type="button" className="key-test" disabled={places >= MAX_GUESTS} title={places >= MAX_GUESTS ? "Remove a guest to invite another" : undefined} onClick={() => setView({ page: "invite" })}>Invite a friend</button>
          </div>
          {places > 0 ? (
            <ul className="phone-list" aria-label="Guests">
              {guests.map(row)}
              {status.invites.map((invite) => (
                <PhoneRow key={invite.id} icon={<User aria-hidden="true" />} name={invite.name}
                  state={<button type="button" className="phone-invite-state" title="Show the code again" onClick={() => setView({ page: "code", invite })}>Code sent, works until {inviteEnd(invite).replace(" at ", " ")}</button>}
                  action={{ label: "Cancel", about: `Cancel ${invite.name}’s code`, disabled: busy, onClick: () => void run("Couldn’t cancel the code", () => window.rolla.phone.cancelInvite(invite.id)) }} />
              ))}
            </ul>
          ) : <p className="phone-note">A friend can watch your library on their own phone.</p>}
        </section>
        <div className="phone-off"><button type="button" className="phone-plain" disabled={busy} onClick={() => void run("Couldn’t turn off phone viewing", () => window.rolla.phone.setEnabled(false))}>Turn off phone viewing</button></div>
      </>
    );
  };
  return createPortal(
    <div className="modal-backdrop phone-backdrop" data-presence={presence} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`modal phone-modal${intro ? " phone-intro-modal" : ready && (view.page === "invite" || view.page === "code") ? " phone-small-modal" : ""}`} role="dialog" aria-modal="true" aria-labelledby="phone-title">
        <button type="button" className="close" aria-label={back ? "Back to your phones" : "Close"} onClick={leave}>×</button>
        {intro ? <PhoneIntro apps={status.apps} needsAccount={status.needsAccount} busy={busy} onClose={onClose} onTurnOn={() => void turnOn()} /> : page()}
      </div>
    </div>,
    document.body,
  );
}

/** Says when a phone signed in with the account's email, until the person has seen it, in case it wasn't them. */
function useNewPhoneNotices(status: PhoneViewerStatus | null, onChange: (status: PhoneViewerStatus) => void): void {
  const shown = useRef(new Map<string, number>());
  useEffect(() => {
    if (!status) return;
    const unseen = new Map(status.devices.filter((device) => device.unseen).map((device) => [device.id, device.name]));
    for (const [id, toast] of shown.current) if (!unseen.has(id)) { dismissToast(toast); shown.current.delete(id); }
    for (const [id, name] of unseen) {
      if (shown.current.has(id)) continue;
      shown.current.set(id, showToast("phone", `${name} signed in`, {
        detail: "It used your email and can watch your library.",
        actions: [{ label: "Not you? Remove it", onAction: () => { window.rolla.phone.removeDevice(id).then(onChange, (error: unknown) => notifyError(`Couldn’t remove ${name}`, error)); } }],
        onClose: () => { window.rolla.phone.noticed(id).then(onChange, () => undefined); },
      }));
    }
  }, [status, onChange]);
}

/** The Phone button in the top bar; it shows a dot while a phone is connected, or can't be until its owner signs up. */
export function PhoneButton(): ReactElement | null {
  const [status, setStatus] = usePhoneStatus();
  const [open, setOpen] = useState<"phones" | "add" | null>(null);
  const dialog = usePresence(open !== null);
  const close = useCallback(() => setOpen(null), []);
  const needsAccount = status?.needsAccount === true;
  useNewPhoneNotices(status, setStatus);
  // Get started has explained the app already: its button goes straight to adding a phone.
  useEffect(() => onPairPhone(() => {
    const pair = async () => {
      if (needsAccount && !(await signUp({ phone: true }))) return;
      setStatus(await window.rolla.phone.setEnabled(true));
      setOpen("add");
    };
    pair().catch((error: unknown) => notifyError("Couldn’t turn on phone viewing", error));
  }), [setStatus, needsAccount]);
  if (!status?.available) return null;
  const connected = status.phones.some((phone) => phone.state === "connected");
  const waiting = needsAccount && status.enabled && (status.devices.length > 0 || status.sharedLink);
  const title = connected ? "Phones and guests: one is connected" : waiting ? "Sign up to keep using your phone" : status.enabled && !needsAccount ? "Phones and guests" : "Watch on your phone";
  return (
    <>
      <button type="button" className="nav phone-button" title={title} onClick={() => setOpen(status.devices.length || status.invites.length ? "phones" : "add")}>
        <Smartphone /> <span className="community-label">Phone</span>
        {(connected || waiting) && <span className={`phone-dot${waiting ? " waiting" : ""}`} aria-hidden="true" />}
      </button>
      {dialog.mounted && <PhoneDialog presence={dialog.state} status={status} startAdding={open === "add"} onChange={setStatus} onClose={close} />}
    </>
  );
}
