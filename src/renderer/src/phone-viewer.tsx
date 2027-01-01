// The Phone button in the top bar and its dialog. Until phone viewing is on, it explains the phone app
// and where to get it. After that it lists the devices, says how each is doing, and adds, changes and removes
// them. Adding one takes two steps: its name and whether it shares progress, then a code for it that lasts
// a day. A phone that signs in with the same email adds itself.
// It also holds the switch that has Rolla open at login and keep this computer awake. Phones need a Rolla
// account, so without one it asks for that first.
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Laptop, MessageCircleHeart, RefreshCw, Smartphone } from "lucide-react";
import type { DeviceSettings, PendingDevice, PhoneConnection, PhoneDevice, PhoneViewerStatus } from "../../shared/types";
import { WEBSITE_NAME } from "../../shared/app-config";
import { failureSummary } from "../../shared/phone-outcome";
import { type PhoneApps } from "../../shared/phone-apps";
import { formatPairingCode } from "../../shared/phone-pairing";
import { dismissToast, notifyError, showToast, usePresence, type PresenceState } from "./feedback";
import { PhoneShot, QrCode, StoreButtons } from "./phone-app";
import { onPairPhone, refreshPhoneApps, usePhoneStatus } from "./phone-status";
import { askPerson } from "./question";
import { signUp } from "./sign-up";
import { Steps } from "./steps";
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

/** When a code ends: "tomorrow at 14:32". */
const codeEnd = ({ expiresAt }: PendingDevice): string => `${daysFromToday(expiresAt) > 0 ? "tomorrow" : "today"} at ${clock(expiresAt)}`;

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

const ADD_STEPS = [{ id: "name", name: "Name and progress" }, { id: "connect", name: "Connect" }] as const;

const SHARES = "Start a video on one and carry on from the other. Favourites and quiz answers are shared too.";
const KEEPS = "It keeps its own progress and favourites, and has no quizzes. Best for a phone that others use.";

/** A device's name and whether it shares progress, as it is added or changed. locked: why the second can't be changed. */
function DeviceForm({ id, start, busy, submit, locked, aside, onSubmit }: { id: string; start: DeviceSettings; busy: boolean; submit: string; locked?: string; aside?: ReactNode; onSubmit: (settings: DeviceSettings) => void }): ReactElement {
  const [name, setName] = useState(start.name);
  const [shares, setShares] = useState(start.shares);
  return (
    <form id={id} className="phone-form" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onSubmit({ name, shares }); }}>
      <div className="phone-field">
        <label htmlFor={`${id}-name`}>Name of the device</label>
        <input id={`${id}-name`} type="text" placeholder="Gym phone" value={name} maxLength={40} autoComplete="off" spellCheck={false} autoFocus onChange={(event) => setName(event.target.value)} />
      </div>
      <label className="phone-share">
        <input type="checkbox" checked={shares} disabled={locked !== undefined} aria-describedby={`${id}-share`} onChange={(event) => setShares(event.target.checked)} />
        <span><strong>Share progress with this computer</strong><span id={`${id}-share`}>{locked ?? (shares ? SHARES : KEEPS)}</span></span>
      </label>
      <div className={aside ? "phone-form-end" : undefined}>
        {aside}
        <button type="submit" className="new phone-wide" disabled={busy || !name.trim()}>{submit}</button>
      </div>
    </form>
  );
}

/** The code of a device that is to connect, and what to do with it there. */
function ConnectDevice({ device, status, onLater }: { device: PendingDevice; status: PhoneViewerStatus; onLater: () => void }): ReactElement {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const code = formatPairingCode(device.code);
  // Read on the other device, maybe on another day.
  const until = new Date(device.expiresAt).toLocaleString(undefined, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const steps = `Get the Rolla app from ${WEBSITE_NAME}, tap “Type a code” and enter ${code}. The code works once, until ${until}.`;
  return (
    <>
      <section>
        <h3>Get the Rolla app on {device.name}</h3>
        <StoreButtons apps={status.apps} compact />
      </section>
      <section>
        <h3>Scan this code in the app</h3>
        <div className="phone-pairing">
          <QrCode text={device.link} label={`QR code that connects ${device.name} to this computer`} />
          <div>
            <p>Or type it:</p>
            <output className="phone-code" aria-label={`Code ${device.code.split("").join(" ")}`}>{code}</output>
            <p className="phone-note">Works once, until {codeEnd(device)}.</p>
          </div>
        </div>
      </section>
      <div className="phone-send">
        <button type="button" className="key-test" onClick={() => void navigator.clipboard.writeText(steps).then(() => setCopied(true), (error: unknown) => notifyError("Couldn’t copy the steps", error))}>{copied ? "Copied" : "Copy steps"}</button>
        <button type="button" className="key-test" onClick={onLater}>Finish later</button>
      </div>
    </>
  );
}

/** A device in the list, with the one thing that can be done about it. */
function PhoneRow({ name, state, action }: { name: string; state: ReactNode; action?: { label: string; about: string; disabled: boolean; onClick: () => void } }): ReactElement {
  return (
    <li>
      <Smartphone aria-hidden="true" />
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

/** What the dialog shows, apart from the explanation before phone viewing is on. id: of the device it is about; adding one, it has none until it has a name. */
type View = { page: "list" } | { page: "name"; id: string | null } | { page: "connect" | "edit"; id: string };
const LIST: View = { page: "list" };
const ADD: View = { page: "name", id: null };

function PhoneDialog({ presence, status, startAdding, onChange, onFeedback, onClose }: { presence: PresenceState; status: PhoneViewerStatus; startAdding: boolean; onChange: (status: PhoneViewerStatus) => void; onFeedback: () => void; onClose: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>(startAdding ? ADD : LIST);
  /** Does something that changes the devices. Resolves to whether it worked; if not, it is said. */
  const run = (label: string, action: () => Promise<PhoneViewerStatus>): Promise<boolean> => {
    setBusy(true);
    return action().then((next) => { onChange(next); return true; }, (error: unknown) => { notifyError(label, error); return false; }).finally(() => setBusy(false));
  };
  // The stores the app is in, asked for as it is about to be shown.
  useEffect(refreshPhoneApps, []);
  const waitingForAccount = status.needsAccount && (status.devices.length > 0 || status.sharedLink);
  const intro = status.available && (!status.enabled || (status.needsAccount && !waitingForAccount));
  const ready = status.available && status.enabled && !status.needsAccount;
  // The one the page is about: with its code still to be used, or connected. Neither: its code ran out meanwhile, or it was removed.
  const about = view.page === "list" ? null : view.id;
  const pending = status.pending.find((device) => device.id === about);
  const device = status.devices.find((item) => item.id === about);
  const back = ready && view.page !== "list" && (about === null || pending !== undefined || device !== undefined);
  const leave = useCallback(() => (back ? setView(LIST) : onClose()), [back, onClose]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") leave(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave]);
  const turnOn = async () => {
    if (status.needsAccount && !(await signUp({ phone: true }))) return;
    if (!status.devices.length && !status.pending.length) setView(ADD);
    await run("Couldn’t turn on phone viewing", () => window.rolla.phone.setEnabled(true));
  };
  /** Makes a code for a device, or, gone back to from its code, changes what it will be. */
  const add = async (settings: DeviceSettings) => {
    let id = pending?.id;
    const done = await run("Couldn’t add the device", async () => {
      if (id) return window.rolla.phone.editDevice(id, settings);
      ({ id } = await window.rolla.phone.addDevice(settings));
      return window.rolla.phone.status();
    });
    if (done && id) setView({ page: "connect", id });
  };
  const save = async (id: string, settings: DeviceSettings) => {
    if (await run("Couldn’t save that", () => window.rolla.phone.editDevice(id, settings))) setView(LIST);
  };
  const remove = async ({ id, name }: PhoneDevice) => {
    if (!(await askPerson({ title: `Remove ${name}?`, detail: "It disconnects now. To connect it again, make a new code or sign in on it.", confirm: "Remove", danger: true }))) return;
    if (await run("Couldn’t remove it", () => window.rolla.phone.removeDevice(id))) setView(LIST);
  };
  const open = status.phones.filter((phone) => phone.state !== "closed");
  const row = (item: PhoneDevice) => {
    const state = status.needsAccount ? { text: "Waiting for you to sign up", tone: "waiting", title: undefined } : stateOf(open.filter((phone) => phone.device === item.id), item.lastSeenAt);
    return (
      <PhoneRow key={item.id} name={item.name}
        state={<small><span className={state.tone} title={state.title}>{state.text}</span>{!status.needsAccount && ` · ${item.shares ? "Shares progress" : "Keeps its own progress"}`}</small>}
        action={status.needsAccount
          ? { label: "Remove", about: `Remove ${item.name}`, disabled: busy, onClick: () => void remove(item) }
          : { label: "Edit", about: `Edit ${item.name}`, disabled: busy, onClick: () => setView({ page: "edit", id: item.id }) }} />
    );
  };
  const older = status.sharedLink && (
    <PhoneRow name="Phones paired with an older Rolla"
      state={<small><span className={status.needsAccount ? "waiting" : open.some((phone) => phone.device === null && phone.state === "connected") ? "on" : undefined}>{status.needsAccount ? "Waiting for you to sign up" : open.some((phone) => phone.device === null && phone.state === "connected") ? "Connected" : "They share one old code"}</span></small>}
      action={{ label: "Remove", about: "Remove the phones paired with an older Rolla", disabled: busy, onClick: () => void askPerson({
        title: "Remove the phones paired with an older Rolla?", detail: "Every other device is removed with them, and can come back with a new code.", confirm: "Remove all", danger: true,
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
        <ul className="phone-list" aria-label="Devices">{status.devices.map(row)}{older}</ul>
        <button type="button" className="new phone-sign-up" onClick={() => void signUp({ phone: true })}>Sign up</button>
      </>
    );
    if (view.page === "name" && (!about || pending)) return (
      <>
        {title("Add a device", "It can watch your whole library.")}
        <Steps steps={ADD_STEPS} now="name" />
        <DeviceForm id="phone-add" start={pending ?? { name: "", shares: true }} busy={busy} submit="Next" onSubmit={(settings) => void add(settings)} />
      </>
    );
    if (view.page === "connect" && pending) return (
      <>
        {title(`Connect ${pending.name}`)}
        <Steps steps={ADD_STEPS} now="connect" onGo={() => setView({ page: "name", id: pending.id })} />
        <ConnectDevice device={pending} status={status} onLater={() => setView(LIST)} />
      </>
    );
    if ((view.page === "connect" || view.page === "name") && device) return (
      <>
        <Steps steps={ADD_STEPS} now={null} />
        {title(`${device.name} is connected`, device.shares ? "It shares progress with this computer." : "It keeps its own progress.")}
        <section className="phone-wish">
          <div>
            <h3>Want Rolla on tablets or smart TVs?</h3>
            <p>If so, tell us with the Feedback button.</p>
          </div>
          <button type="button" className="key-test" onClick={() => { onClose(); onFeedback(); }}><MessageCircleHeart aria-hidden="true" /> Feedback</button>
        </section>
        <button type="button" className="new phone-wide" onClick={() => setView(LIST)}>Done</button>
      </>
    );
    if (view.page === "edit" && device) return (
      <>
        {title(`Edit ${device.name}`)}
        <DeviceForm key={device.id} id="phone-edit" start={device} busy={busy} submit="Save"
          locked={device.shares && !device.canKeepOwn ? "To change this, update the Rolla app on it and open it there first." : undefined}
          aside={<button type="button" className="phone-plain phone-remove" disabled={busy} onClick={() => void remove(device)}>Remove this device</button>}
          onSubmit={(settings) => void save(device.id, settings)} />
      </>
    );
    return (
      <>
        {title("Devices")}
        {status.signaling !== "online" && <p className={`phone-signal phone-signal-${status.signaling}`} role="status">{(status.signaling === "offline" && status.error) || SIGNAL_TEXT[status.signaling]}</p>}
        <section>
          {status.devices.length > 0 || status.pending.length > 0 || older ? (
            <ul className="phone-list" aria-label="Devices">
              {status.devices.map(row)}
              {status.pending.map((item) => (
                <PhoneRow key={item.id} name={item.name}
                  state={<button type="button" className="phone-code-state" title="Show the code again" onClick={() => setView({ page: "connect", id: item.id })}>Not connected yet, code works until {codeEnd(item).replace(" at ", " ")}</button>}
                  action={{ label: "Cancel", about: `Cancel ${item.name}’s code`, disabled: busy, onClick: () => void run("Couldn’t cancel the code", () => window.rolla.phone.removeDevice(item.id)) }} />
              ))}
              {older}
            </ul>
          ) : <p className="phone-note">No devices yet.</p>}
          <button type="button" className="new phone-wide" onClick={() => setView(ADD)}>Add a device</button>
        </section>
        <AlwaysReachable status={status} busy={busy} onChange={(on) => void run(on ? "Phones can’t always reach this computer yet" : "Couldn’t change that", () => window.rolla.phone.setAlwaysReachable(on))} />
        <div className="phone-off"><button type="button" className="phone-plain" disabled={busy} onClick={() => void run("Couldn’t turn off phone viewing", () => window.rolla.phone.setEnabled(false))}>Turn off phone viewing</button></div>
      </>
    );
  };
  return createPortal(
    <div className="modal-backdrop phone-backdrop" data-presence={presence} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`modal phone-modal${intro ? " phone-intro-modal" : ""}`} role="dialog" aria-modal="true" aria-labelledby="phone-title">
        <button type="button" className="close" aria-label={back ? "Back to your devices" : "Close"} onClick={leave}>×</button>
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
        detail: "It used your email and shares progress with this computer.",
        actions: [{ label: "Not you? Remove it", onAction: () => { window.rolla.phone.removeDevice(id).then(onChange, (error: unknown) => notifyError(`Couldn’t remove ${name}`, error)); } }],
        onClose: () => { window.rolla.phone.noticed(id).then(onChange, () => undefined); },
      }));
    }
  }, [status, onChange]);
}

/** The Phone button in the top bar; it shows a dot while a phone is connected, or can't be until its owner signs up. onFeedback: opens the feedback form. */
export function PhoneButton({ onFeedback }: { onFeedback: () => void }): ReactElement | null {
  const [status, setStatus] = usePhoneStatus();
  const [open, setOpen] = useState<"list" | "add" | null>(null);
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
  const title = connected ? "Devices: one is connected" : waiting ? "Sign up to keep using your phone" : status.enabled && !needsAccount ? "Devices" : "Watch on your phone";
  return (
    <>
      <button type="button" className="nav phone-button" title={title} onClick={() => setOpen(status.devices.length || status.pending.length || status.sharedLink ? "list" : "add")}>
        <Smartphone /> <span className="community-label">Phone</span>
        {(connected || waiting) && <span className={`phone-dot${waiting ? " waiting" : ""}`} aria-hidden="true" />}
      </button>
      {dialog.mounted && <PhoneDialog presence={dialog.state} status={status} startAdding={open === "add"} onChange={setStatus} onFeedback={onFeedback} onClose={close} />}
    </>
  );
}
