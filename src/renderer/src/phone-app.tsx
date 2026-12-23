// The Rolla phone app as Rolla on the computer shows it: a QR code, the buttons to its stores and
// pictures of it. Used by Get started (setup-checklist.tsx) and the Phone dialog (phone-viewer.tsx).
import { useMemo, type ReactElement } from "react";
import qrcode from "qrcode-generator";
import type { PhoneApps } from "../../shared/phone-apps";
import homeShot from "../../../site/assets/phone/home.webp";
import playerShot from "../../../site/assets/phone/player.webp";
import "./phone-app.css";

/** The QR code as one SVG path, dark modules on white with the standard quiet zone. */
export function QrCode({ text, label }: { text: string; label: string }): ReactElement {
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
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#111512" />
    </svg>
  );
}

function AppleMark(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

function GooglePlayMark(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#00d0ff" d="M3.6 1.9c-.3.3-.4.7-.4 1.2v17.8c0 .5.1.9.4 1.2L13.4 12z" />
      <path fill="#00f076" d="M3.6 1.9c.4-.4 1.1-.5 1.8-.1l11.4 6.6-3.4 3.6z" />
      <path fill="#ff3a44" d="M3.6 22.1c.4.4 1.1.5 1.8.1l11.4-6.6-3.4-3.6z" />
      <path fill="#ffd400" d="m16.8 8.4 3.9 2.2c1.1.7 1.1 2.1 0 2.8l-3.9 2.2-3.4-3.6z" />
    </svg>
  );
}

const STORES = [
  { id: "ios", name: "App Store", lead: "Download on the", mark: <AppleMark /> },
  { id: "android", name: "Google Play", lead: "Get it on", mark: <GooglePlayMark /> },
] as const;

/** A button to each store, which opens in the browser. A store the app isn't in yet says so instead. */
export function StoreButtons({ apps, compact = false }: { apps: PhoneApps; compact?: boolean }): ReactElement {
  return (
    <div className={compact ? "store-buttons compact" : "store-buttons"}>
      {STORES.map(({ id, name, lead, mark }) => {
        const page = apps[id];
        const text = (
          <span className="store-text">
            {(!compact || !page) && <small>{page ? lead : "Coming soon"}</small>}
            <strong>{name}</strong>
          </span>
        );
        return page
          ? <a key={id} className="store-button" href={page} target="_blank" rel="noreferrer">{mark}{text}</a>
          : <span key={id} className="store-button soon">{mark}{text}</span>;
      })}
    </div>
  );
}

const SHOTS = {
  home: { src: homeShot, alt: "The Rolla app’s home page: what you are in the middle of, then your favourites." },
  player: { src: playerShot, alt: "An instructional playing in the Rolla app, with its chapters below the video." },
} as const;

/** The app on a phone. */
export function PhoneShot({ screen, className }: { screen: keyof typeof SHOTS; className?: string }): ReactElement {
  const { src, alt } = SHOTS[screen];
  return (
    <div className={`phone-shot${className ? ` ${className}` : ""}`}>
      <div className="phone-shot-screen"><img src={src} alt={alt} /><span aria-hidden="true" /></div>
    </div>
  );
}
