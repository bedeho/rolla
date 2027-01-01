// The Phone button in the top bar and its dialog. Until phone viewing is on, it explains the phone app
// and where to get it. After that: pair a phone with a QR code or a typed one, see the paired phones
// and how each is connected, remove one, and choose whether Rolla keeps this computer awake. Phones need
// a Rolla account, so without one it asks for that first.
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Laptop, RefreshCw, Smartphone } from "lucide-react";
import type { PhoneConnection, PhonePairingStatus, PhoneViewerStatus } from "../../shared/types";
import { failureSummary } from "../../shared/phone-outcome";
import { inAnyStore, type PhoneApps } from "../../shared/phone-apps";
import { formatMatchingNumber, formatPairingCode } from "../../shared/phone-pairing";
import { notifyError, usePresence, type PresenceState } from "./feedback";
import { PhoneShot, QrCode, StoreButtons } from "./phone-app";
import { onPairPhone, refreshPhoneApps, usePhoneStatus } from "./phone-status";
import { signUp } from "./sign-up";
import "./phone-viewer.css";

const ROUTES: Record<PhoneConnection["route"], string> = {
  "local-network": "on this computer's network",
  direct: "directly over the internet",
  relay: "through a relay",
  unknown: "connecting…",
};

function connectionText(phone: PhoneConnection): string {
  if (phone.state === "connected") return `Connected ${ROUTES[phone.route]}${phone.rttMs !== null ? ` · ${phone.rttMs} ms` : ""}`;
  if (phone.state === "failed" || phone.cause) return `Couldn't connect: ${failureSummary(phone.cause ?? "unknown")}`;
  if (phone.state === "disconnected") return "Connection lost";
  return "Connecting…";
}

/** When a phone was last here, in words. */
function lastSeen(at: number | null): string {
  if (at === null) return "Not connected yet";
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 2) return "Here a moment ago";
  if (minutes < 60) return `Here ${minutes} minutes ago`;
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  const time = new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return days <= 0 ? `Here today at ${time}` : days === 1 ? `Here yesterday at ${time}` : `Last here ${new Date(at).toLocaleDateString()}`;
}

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
          <Point icon={<Laptop />} title="While Rolla is open here">Your phone reaches your library when this computer is awake.</Point>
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

/** The code to scan or type or, once a phone typed it, the number to compare. */
function Pairing({ pairing, apps, busy, onAnswer }: { pairing: PhonePairingStatus; apps: PhoneApps; busy: boolean; onAnswer: (accept: boolean) => void }): ReactElement {
  if (pairing.request) {
    return (
      <div className="phone-confirm" role="alertdialog" aria-labelledby="phone-confirm-title">
        <p id="phone-confirm-title">Does <strong>{pairing.request.name}</strong> show this number?</p>
        <output className="phone-number">{formatMatchingNumber(pairing.request.number)}</output>
        <p className="phone-note">Pair it only if it is your phone and the numbers are the same. It will be able to watch your whole library.</p>
        <div className="phone-actions">
          <button type="button" className="key-test" disabled={busy} onClick={() => onAnswer(false)}>No, don&apos;t pair</button>
          <button type="button" className="new" disabled={busy} onClick={() => onAnswer(true)}>Yes, pair it</button>
        </div>
      </div>
    );
  }
  return (
    <ol className="phone-steps">
      <li>
        <h3>Get the app</h3>
        <StoreButtons apps={apps} />
      </li>
      <li>
        <h3>Tap “Scan the code” in the app</h3>
        <div className="phone-pairing">
          <QrCode text={pairing.link} label="QR code that pairs your phone with this computer" />
          <div className="phone-pairing-text">
            <p className="phone-note">Can’t scan? Type this in the app:</p>
            <output className="phone-code" aria-label={`Code ${pairing.code.split("").join(" ")}`}>{formatPairingCode(pairing.code)}</output>
            {inAnyStore(apps) && <p className="phone-note">No app yet? Your phone’s camera opens this code too, and takes you to it.</p>}
          </div>
        </div>
      </li>
    </ol>
  );
}

function PhoneDialog({ presence, status, onChange, onClose }: { presence: PresenceState; status: PhoneViewerStatus; onChange: (status: PhoneViewerStatus) => void; onClose: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // The stores the app is in, asked for as it is about to be shown.
  useEffect(refreshPhoneApps, []);
  const run = (label: string, action: () => Promise<PhoneViewerStatus>) => {
    setBusy(true);
    action().then(onChange, (error: unknown) => notifyError(label, error)).finally(() => setBusy(false));
  };
  const showCode = () => run("Couldn’t show a code", () => window.rolla.phone.startPairing());
  // With no phone paired yet, the code is what the dialog is for: show it straight away, once.
  const ready = status.available && status.enabled && !status.needsAccount;
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    if (!status.devices.length && !status.pairing) showCode();
  });
  // A code works only while someone is looking at it.
  useEffect(() => () => { void window.rolla.phone.stopPairing().catch(() => undefined); }, []);
  const keepAwake = (
    <label className="phone-keep-awake">
      <input type="checkbox" checked={status.keepAwake} disabled={busy} onChange={(event) => run("Couldn’t change keeping this computer awake", () => window.rolla.phone.setKeepAwake(event.target.checked))} />
      <span>
        Keep this computer awake while phone viewing is on
        <small>Your phone can only reach Rolla while this computer is awake and Rolla is open. The display can still turn off. A laptop usually still sleeps when you close its lid.</small>
      </span>
    </label>
  );
  const open = status.phones.filter((phone) => phone.state !== "closed");
  /** How a paired phone is doing: its connection if it has one, else when it was last here. */
  const stateOf = (id: string) => {
    const connections = open.filter((phone) => phone.device === id);
    const best = connections.find((phone) => phone.state === "connected") ?? connections.at(-1);
    return { on: best?.state === "connected", text: best ? connectionText(best) : null };
  };
  const shared = open.filter((phone) => phone.device === null);
  const { pairing } = status;
  const paired = status.devices.length > 0 || status.sharedLink;
  const intro = status.available && (!status.enabled || (status.needsAccount && !paired));
  const turnOn = async () => {
    if (status.needsAccount && !(await signUp({ phone: true }))) return;
    run("Couldn’t turn on phone viewing", () => window.rolla.phone.setEnabled(true));
  };
  const removeButton = (id: string, name: string) => (
    <button type="button" className="phone-remove" disabled={busy} aria-label={`Remove ${name}`} onClick={() => run("Couldn’t remove the phone", () => window.rolla.phone.removeDevice(id))}>Remove</button>
  );
  return createPortal(
    <div className="modal-backdrop phone-backdrop" data-presence={presence} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`modal phone-modal${intro ? " phone-intro-modal" : ""}`} role="dialog" aria-modal="true" aria-labelledby="phone-title">
        <button type="button" className="close" aria-label="Close" onClick={onClose}>×</button>
        {intro ? (
          <PhoneIntro apps={status.apps} needsAccount={status.needsAccount} busy={busy} onClose={onClose} onTurnOn={() => void turnOn()} />
        ) : !status.available ? (
          <>
            <h2 id="phone-title">Watch on your phone</h2>
            <p>This copy of Rolla has no phone server set up, so phone viewing isn&apos;t available.</p>
          </>
        ) : status.needsAccount ? (
          <>
            <div>
              <h2 id="phone-title">Sign up to keep using your phone</h2>
              <p className="phone-lead">Rolla on your phone now needs a free account. You won’t have to pair it again.</p>
            </div>
            <ul className="phone-list" aria-label="Paired phones">
              {status.devices.map((device) => (
                <li key={device.id}>
                  <Smartphone aria-hidden="true" />
                  <span className="phone-device"><strong>{device.name}</strong><small className="waiting">Waiting for you to sign up</small></span>
                  {removeButton(device.id, device.name)}
                </li>
              ))}
              {status.sharedLink && <li><Smartphone aria-hidden="true" /><span className="phone-device"><strong>Phones paired with an older Rolla</strong><small className="waiting">Waiting for you to sign up</small></span></li>}
            </ul>
            <button type="button" className="new phone-sign-up" onClick={() => void signUp({ phone: true })}>Sign up</button>
          </>
        ) : (
          <>
            <h2 id="phone-title">{pairing || !paired ? "Pair your phone" : "Watch on your phone"}</h2>
            {status.paired && !pairing && <p className="phone-signal phone-signal-online" role="status"><strong>{status.paired.name}</strong> is paired. You won&apos;t need a code on it again.</p>}
            {pairing && <Pairing pairing={pairing} apps={status.apps} busy={busy} onAnswer={(accept) => run("Couldn’t answer the phone", () => window.rolla.phone.confirmPairing(accept))} />}
            {(status.signaling !== "online" || pairing) && !pairing?.request && (
              <p className={`phone-signal phone-signal-${status.signaling}`} role="status">
                {status.signaling === "online" ? "Ready for your phone." : status.signaling === "connecting" ? "Connecting to the phone server…" : status.signaling === "needs-account" ? "Checking your Rolla account…" : status.error ?? "Can't reach the phone server."}
              </p>
            )}
            {!pairing && (status.devices.length > 0 || shared.length > 0) && (
              <ul className="phone-list" aria-label="Paired phones">
                {status.devices.map((device) => {
                  const state = stateOf(device.id);
                  return (
                    <li key={device.id}>
                      <Smartphone aria-hidden="true" />
                      <span className="phone-device"><strong>{device.name}</strong><small className={state.on ? "on" : undefined}>{state.text ?? lastSeen(device.lastSeenAt)}</small></span>
                      {removeButton(device.id, device.name)}
                    </li>
                  );
                })}
                {shared.map((phone) => (
                  <li key={phone.id}><Smartphone aria-hidden="true" /><span className="phone-device"><strong>Phone paired with an older Rolla</strong><small className={phone.state === "connected" ? "on" : undefined}>{connectionText(phone)}</small></span></li>
                ))}
              </ul>
            )}
            {!pairing && status.sharedLink && <p className="phone-note">Phones paired with Rolla 0.3.6 or older share one link, which still works. To turn that link off, unpair all phones and pair them again.</p>}
            {pairing && <hr />}
            {keepAwake}
            {!pairing && (
              <div className="phone-get">
                <span>{paired ? "Get the app on another phone" : "Get the app"}</span>
                <StoreButtons apps={status.apps} compact />
              </div>
            )}
            <div className="phone-actions">
              {!pairing && (status.sharedLink || status.devices.length > 1) && <button type="button" className="key-test" disabled={busy} title="Every phone has to be paired again" onClick={() => run("Couldn’t unpair the phones", () => window.rolla.phone.resetPairing())}>Unpair all phones</button>}
              <button type="button" className="key-test" disabled={busy} onClick={() => run("Couldn’t turn off phone viewing", () => window.rolla.phone.setEnabled(false))}>Turn off</button>
              {pairing && paired && !pairing.request && <button type="button" className="key-test" disabled={busy} onClick={() => run("Couldn’t stop pairing", () => window.rolla.phone.stopPairing())}>Back</button>}
              {!pairing && <button type="button" className="new" disabled={busy} onClick={showCode}>{paired ? "Pair a phone" : "Show a code"}</button>}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The Phone button in the top bar; it shows a dot while a phone is connected, or can't be until its owner signs up. */
export function PhoneButton(): ReactElement | null {
  const [status, setStatus] = usePhoneStatus();
  const [open, setOpen] = useState(false);
  const dialog = usePresence(open);
  const close = useCallback(() => setOpen(false), []);
  const needsAccount = status?.needsAccount === true;
  // Get started has explained the app already: its button goes straight to pairing.
  useEffect(() => onPairPhone(() => {
    const pair = async () => {
      if (needsAccount && !(await signUp({ phone: true }))) return;
      setStatus(await window.rolla.phone.setEnabled(true));
      setOpen(true);
    };
    pair().catch((error: unknown) => notifyError("Couldn’t turn on phone viewing", error));
  }), [setStatus, needsAccount]);
  if (!status?.available) return null;
  const watching = status.phones.some((phone) => phone.state === "connected");
  const waiting = needsAccount && status.enabled && (status.devices.length > 0 || status.sharedLink);
  const title = watching ? "Watch on your phone: a phone is connected" : waiting ? "Sign up to keep using your phone" : "Watch on your phone";
  return (
    <>
      <button type="button" className="nav phone-button" title={title} onClick={() => setOpen(true)}>
        <Smartphone /> <span className="community-label">Phone</span>
        {(watching || waiting) && <span className={`phone-dot${waiting ? " waiting" : ""}`} aria-hidden="true" />}
      </button>
      {dialog.mounted && <PhoneDialog presence={dialog.state} status={status} onChange={setStatus} onClose={close} />}
    </>
  );
}
