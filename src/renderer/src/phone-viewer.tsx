// The Phone button in the top bar and its dialog: turn phone viewing on, pair a phone with a QR code
// or a typed one, see the paired phones and how each is connected, remove one, and choose whether
// Rolla keeps this computer awake.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Smartphone } from "lucide-react";
import qrcode from "qrcode-generator";
import type { PhoneConnection, PhonePairingStatus, PhoneViewerStatus } from "../../shared/types";
import { failureSummary } from "../../shared/phone-outcome";
import { formatMatchingNumber, formatPairingCode } from "../../shared/phone-pairing";
import { notifyError, usePresence, type PresenceState } from "./feedback";
import "./phone-viewer.css";

/** The QR code as one SVG path, dark modules on white with the standard quiet zone. */
function QrCode({ text }: { text: string }): ReactElement {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, "M");
    code.addData(text);
    code.make();
    const count = code.getModuleCount();
    let d = "";
    for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) if (code.isDark(row, col)) d += `M${col + 4} ${row + 4}h1v1h-1z`;
    return { size: count + 8, path: d };
  }, [text]);
  return (
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code that pairs your phone with this computer" shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#111512" />
    </svg>
  );
}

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

/** The code to scan or type or, once a phone typed it, the number to compare. */
function Pairing({ pairing, busy, onAnswer }: { pairing: PhonePairingStatus; busy: boolean; onAnswer: (accept: boolean) => void }): ReactElement {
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
    <div className="phone-pairing">
      <QrCode text={pairing.link} />
      <div className="phone-pairing-text">
        <ol>
          <li>In the <strong>Rolla</strong> app, tap <strong>Scan the code</strong>.</li>
          <li>No app? Scan it with your phone&apos;s camera to watch in the browser.</li>
        </ol>
        <p className="phone-note">Can&apos;t scan? Type this in the app:</p>
        <output className="phone-code" aria-label={`Code ${pairing.code.split("").join(" ")}`}>{formatPairingCode(pairing.code)}</output>
      </div>
    </div>
  );
}

function PhoneDialog({ presence, status, onChange, onClose }: { presence: PresenceState; status: PhoneViewerStatus; onChange: (status: PhoneViewerStatus) => void; onClose: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const run = (label: string, action: () => Promise<PhoneViewerStatus>) => {
    setBusy(true);
    action().then(onChange, (error: unknown) => notifyError(label, error)).finally(() => setBusy(false));
  };
  const showCode = () => run("Couldn’t show a code", () => window.rolla.phone.startPairing());
  // With no phone paired yet, the code is what the dialog is for: show it straight away, once.
  const ready = status.available && status.enabled;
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
  return createPortal(
    <div className="modal-backdrop phone-backdrop" data-presence={presence} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal phone-modal" role="dialog" aria-modal="true" aria-labelledby="phone-title">
        <button type="button" className="close" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="phone-title">Watch on your phone</h2>
        {!status.available ? (
          <p>This copy of Rolla has no phone server set up, so phone viewing isn&apos;t available.</p>
        ) : !status.enabled ? (
          <>
            <p>Browse your instructionals and watch them on your phone, iPhone or Android, at home or away. The videos stream straight from this computer to your phone and are never uploaded anywhere.</p>
            <p className="phone-note">To learn how often phones can&apos;t connect directly, your phone tells Rolla&apos;s phone server how each connection turned out: on the same network, directly, or why not, on Wi-Fi or mobile data, and the kind of phone and computer. Nothing else: no addresses, names or what you watch.</p>
            {keepAwake}
            <div className="phone-actions">
              <button type="button" className="new" disabled={busy} onClick={() => run("Couldn’t turn on phone viewing", () => window.rolla.phone.setEnabled(true))}>Turn on phone viewing</button>
            </div>
          </>
        ) : (
          <>
            {status.paired && !status.pairing && <p className="phone-signal phone-signal-online" role="status"><strong>{status.paired.name}</strong> is paired. You won&apos;t need a code on it again.</p>}
            {status.pairing && <Pairing pairing={status.pairing} busy={busy} onAnswer={(accept) => run("Couldn’t answer the phone", () => window.rolla.phone.confirmPairing(accept))} />}
            {(status.signaling !== "online" || status.pairing) && !status.pairing?.request && (
              <p className={`phone-signal phone-signal-${status.signaling}`} role="status">
                {status.signaling === "online" ? "Ready for your phone." : status.signaling === "connecting" ? "Connecting to the phone server…" : status.error ?? "Can't reach the phone server."}
              </p>
            )}
            {(status.devices.length > 0 || shared.length > 0) && (
              <ul className="phone-list" aria-label="Paired phones">
                {status.devices.map((device) => {
                  const state = stateOf(device.id);
                  return (
                    <li key={device.id}>
                      <Smartphone aria-hidden="true" />
                      <span className="phone-device"><strong>{device.name}</strong><small className={state.on ? "on" : undefined}>{device.kind === "web" ? "In the browser · " : ""}{state.text ?? lastSeen(device.lastSeenAt)}</small></span>
                      <button type="button" className="phone-remove" disabled={busy} aria-label={`Remove ${device.name}`} onClick={() => run("Couldn’t remove the phone", () => window.rolla.phone.removeDevice(device.id))}>Remove</button>
                    </li>
                  );
                })}
                {shared.map((phone) => (
                  <li key={phone.id}><Smartphone aria-hidden="true" /><span className="phone-device"><strong>Phone paired with an older Rolla</strong><small className={phone.state === "connected" ? "on" : undefined}>{connectionText(phone)}</small></span></li>
                ))}
              </ul>
            )}
            {status.sharedLink && <p className="phone-note">Phones paired with Rolla 0.3.6 or older share one link, which still works. To turn that link off, unpair all phones and pair them again.</p>}
            {keepAwake}
            <div className="phone-actions">
              {(status.sharedLink || status.devices.length > 1) && <button type="button" className="key-test" disabled={busy} title="Every phone has to be paired again" onClick={() => run("Couldn’t unpair the phones", () => window.rolla.phone.resetPairing())}>Unpair all phones</button>}
              <button type="button" className="key-test" disabled={busy} onClick={() => run("Couldn’t turn off phone viewing", () => window.rolla.phone.setEnabled(false))}>Turn off</button>
              {!status.pairing && <button type="button" className="new" disabled={busy} onClick={showCode}>{status.devices.length || status.sharedLink ? "Pair a phone" : "Show a code"}</button>}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The Phone button in the top bar; it shows a dot while a phone is connected. */
export function PhoneButton(): ReactElement | null {
  const [status, setStatus] = useState<PhoneViewerStatus | null>(null);
  const [open, setOpen] = useState(false);
  const dialog = usePresence(open);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    let live = true;
    window.rolla.phone.status().then((next) => { if (live) setStatus(next); }, () => undefined);
    const stop = window.rolla.phone.onStatus(setStatus);
    return () => { live = false; stop(); };
  }, []);
  if (!status?.available) return null;
  const watching = status.phones.some((phone) => phone.state === "connected");
  return (
    <>
      <button type="button" className="nav phone-button" title={watching ? "Watch on your phone: a phone is connected" : "Watch on your phone"} onClick={() => setOpen(true)}>
        <Smartphone /> <span className="community-label">Phone</span>
        {watching && <span className="phone-dot" aria-hidden="true" />}
      </button>
      {dialog.mounted && <PhoneDialog presence={dialog.state} status={status} onChange={setStatus} onClose={close} />}
    </>
  );
}
