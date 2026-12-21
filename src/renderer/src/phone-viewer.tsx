// The Phone button in the top bar and its dialog: turn phone viewing on, pair a phone with a QR code,
// choose whether Rolla keeps this computer awake, and see which phones are connected and how.
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Smartphone } from "lucide-react";
import qrcode from "qrcode-generator";
import type { PhoneConnection, PhoneViewerStatus } from "../../shared/types";
import { failureSummary } from "../../shared/phone-outcome";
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
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code that opens Rolla on your phone" shapeRendering="crispEdges">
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
  const keepAwake = (
    <label className="phone-keep-awake">
      <input type="checkbox" checked={status.keepAwake} disabled={busy} onChange={(event) => run("Couldn’t change keeping this computer awake", () => window.rolla.phone.setKeepAwake(event.target.checked))} />
      <span>
        Keep this computer awake while phone viewing is on
        <small>Your phone can only reach Rolla while this computer is awake and Rolla is open. The display can still turn off. A laptop usually still sleeps when you close its lid.</small>
      </span>
    </label>
  );
  const connected = status.phones.filter((phone) => phone.state !== "closed");
  return createPortal(
    <div className="modal-backdrop phone-backdrop" data-presence={presence} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal phone-modal" role="dialog" aria-modal="true" aria-labelledby="phone-title">
        <button type="button" className="close" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="phone-title">Watch on your phone</h2>
        {!status.available ? (
          <p>This copy of Rolla has no phone server set up, so phone viewing isn&apos;t available.</p>
        ) : !status.enabled || !status.pairingUrl ? (
          <>
            <p>Browse your instructionals and watch them on your phone, iPhone or Android, at home or away. The videos stream straight from this computer to your phone and are never uploaded anywhere.</p>
            <p className="phone-note">To learn how often phones can&apos;t connect directly, your phone tells Rolla&apos;s phone server how each connection turned out: on the same network, directly, or why not. Nothing else: no addresses, names or what you watch.</p>
            {keepAwake}
            <div className="phone-actions">
              <button type="button" className="new" disabled={busy} onClick={() => run("Couldn’t turn on phone viewing", () => window.rolla.phone.setEnabled(true))}>Turn on phone viewing</button>
            </div>
          </>
        ) : (
          <>
            <div className="phone-pairing">
              <QrCode text={status.pairingUrl} />
              <ol>
                <li>Point your phone&apos;s camera at the code and open the link.</li>
                <li>
                  Keep Rolla on your Home Screen. On iPhone, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
                  On Android, tap <strong>Install</strong> in Rolla&apos;s top bar, or <strong>Install app</strong> in the browser&apos;s menu.
                </li>
              </ol>
            </div>
            <p className={`phone-signal phone-signal-${status.signaling}`} role="status">
              {status.signaling === "online" ? "Ready for your phone." : status.signaling === "connecting" ? "Connecting to the phone server…" : status.error ?? "Can't reach the phone server."}
            </p>
            {connected.length > 0 && (
              <ul className="phone-list">
                {connected.map((phone, index) => (
                  <li key={phone.id}><Smartphone aria-hidden="true" /> Phone {index + 1}: {connectionText(phone)}</li>
                ))}
              </ul>
            )}
            {keepAwake}
            <div className="phone-actions">
              <button type="button" className="key-test" disabled={busy} title="Phones you paired before need the new code" onClick={() => run("Couldn’t make a new code", () => window.rolla.phone.resetPairing())}>Unpair all phones</button>
              <button type="button" className="key-test" disabled={busy} onClick={() => run("Couldn’t turn off phone viewing", () => window.rolla.phone.setEnabled(false))}>Turn off</button>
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
