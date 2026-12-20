// The disclaimer: agreed to once before first use (DisclaimerGate), and readable any time after in the
// Licence and disclaimer dialog (Help menu, the Feedback dialog, the Rolla account sign-in).
import { useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import { ChevronDown, HeartHandshake, KeyRound, Package } from "lucide-react";
import rollaMark from "../../../resources/brand/rolla-mark.svg";
import { DISCLAIMER_TEXT, LICENSE_TEXT } from "../../shared/legal";
import { errorText, usePresence, type PresenceState } from "./feedback";
import { onOpenLegal, openLegal, type LegalTab } from "./legal-events";
import "./legal.css";

// The heading is drawn by whatever shows the text, so the document's own title is left out.
const DISCLAIMER_BODY = DISCLAIMER_TEXT.replace(/^# .*\n+/, "");

/** The disclaimer or the MIT License as text. Links go to the licence tab or open Discord in the browser. */
function LegalText({ tab, onTab }: { tab: LegalTab; onTab: (tab: LegalTab) => void }): ReactElement {
  if (tab === "license") return <pre className="legal-license">{LICENSE_TEXT.trim()}</pre>;
  const components: Components = {
    h2: ({ children }) => <h3>{children}</h3>,
    a: ({ href, children }) =>
      href === "LICENSE" ? (
        <button type="button" className="legal-link" onClick={() => onTab("license")}>{children}</button>
      ) : href?.startsWith("https://discord.gg/") ? (
        <button type="button" className="legal-link" onClick={() => void window.rolla.community.openDiscord()}>{children}</button>
      ) : (
        <>{children}</>
      ),
  };
  return (
    <div className="legal-markdown">
      <ReactMarkdown components={components}>{DISCLAIMER_BODY}</ReactMarkdown>
    </div>
  );
}

/** Disclaimer and MIT License tabs over one scrolling text. */
function LegalDocuments({ tab, onTab, className }: { tab: LegalTab; onTab: (tab: LegalTab) => void; className?: string }): ReactElement {
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [tab]);
  const tabs: [LegalTab, string][] = [["disclaimer", "Disclaimer"], ["license", "MIT License"]];
  return (
    <div className={`legal-documents${className ? ` ${className}` : ""}`}>
      <div className="legal-tabs" role="tablist" aria-label="Legal documents">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`${id}-${value}`}
            aria-selected={tab === value}
            aria-controls={`${id}-panel`}
            className={tab === value ? "selected" : undefined}
            onClick={() => onTab(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div ref={body} className="legal-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} tabIndex={0}>
        <LegalText tab={tab} onTab={onTab} />
      </div>
    </div>
  );
}

const POINTS: { icon: ReactElement; title: string; text: string }[] = [
  { icon: <Package />, title: "It comes as is", text: "Rolla has no warranty of any kind. It can have bugs and security flaws, and its answers can be wrong." },
  { icon: <KeyRound />, title: "Your computer and keys are yours to protect", text: "Keep your computer and accounts secure, set a spending limit with your AI provider, and revoke any key you think is exposed." },
  { icon: <HeartHandshake />, title: "Train safely", text: "Practise techniques with a qualified instructor and a partner you trust." },
];

/** The first-run screen: what Rolla is offered on, and the choice to agree or quit. */
function FirstRunNotice({ leaving, onAgree }: { leaving: boolean; onAgree: () => Promise<void> }): ReactElement {
  const [reading, setReading] = useState(false);
  const [tab, setTab] = useState<LegalTab>("disclaimer");
  const [agreeing, setAgreeing] = useState(false);
  const [error, setError] = useState("");
  // Focus starts on the notice itself, so a screen reader reads it and a stray Enter agrees to nothing.
  const card = useRef<HTMLElement>(null);
  useEffect(() => { card.current?.focus(); }, []);
  const agree = async () => {
    setAgreeing(true);
    setError("");
    try {
      await onAgree();
    } catch (nextError) {
      setError(errorText(nextError));
      setAgreeing(false);
    }
  };
  const showFull = (nextTab: LegalTab) => {
    setTab(nextTab);
    setReading(true);
  };
  return (
    <div className={`first-run${leaving ? " leaving" : ""}`}>
      <div className="first-run-drag" aria-hidden="true" />
      <section ref={card} tabIndex={-1} className="first-run-card" role="dialog" aria-modal="true" aria-labelledby="first-run-title" aria-describedby="first-run-lede">
        <img className="first-run-mark" src={rollaMark} alt="" />
        <p className="first-run-label">Welcome to Rolla</p>
        <h1 id="first-run-title">Before you start</h1>
        <p id="first-run-lede" className="first-run-lede">
          Rolla is free, open source software. Please read how it&apos;s offered; you only need to do this once.
        </p>
        <ul className="first-run-points">
          {POINTS.map((point) => (
            <li key={point.title}>
              <span className="first-run-icon" aria-hidden="true">{point.icon}</span>
              <span>
                <strong>{point.title}</strong>
                {point.text}
              </span>
            </li>
          ))}
        </ul>
        <p className="first-run-liability">
          To the fullest extent the law allows, the people who make Rolla aren&apos;t responsible for how it&apos;s used or for any
          loss from using it, including, but not limited to, loss from cyber security failures such as stolen keys, unauthorised
          access or unexpected charges.
        </p>
        <button type="button" className="first-run-more" aria-expanded={reading} onClick={() => setReading((open) => !open)}>
          {reading ? "Hide the full disclaimer" : "Read the full disclaimer"} <ChevronDown aria-hidden="true" />
        </button>
        {reading && <LegalDocuments tab={tab} onTab={setTab} className="first-run-full" />}
        {error && <p key={error} className="first-run-error" role="alert">Your answer wasn&apos;t saved. {error}</p>}
        <div className="first-run-actions">
          <p className="first-run-consent">
            By choosing <strong>Agree and continue</strong>, you agree to the{" "}
            <button type="button" className="legal-link" onClick={() => showFull("disclaimer")}>disclaimer</button> and the{" "}
            <button type="button" className="legal-link" onClick={() => showFull("license")}>MIT License</button>.
          </p>
          <div className="first-run-buttons">
            <button type="button" className="key-test" disabled={agreeing} onClick={() => void window.rolla.legal.quit()}>Quit Rolla</button>
            <button type="button" className="new" disabled={agreeing} onClick={() => void agree()}>
              {agreeing ? "Saving…" : "Agree and continue"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Shows the first-run notice until the current disclaimer is agreed to, and only then the app, so
 * nothing in the app starts before. Someone who agreed already never sees it.
 */
export function DisclaimerGate({ children }: { children: ReactNode }): ReactElement | null {
  const [accepted, setAccepted] = useState<boolean | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    // If the answer can't be read, ask again rather than assume.
    window.rolla.legal.status().then((status) => setAccepted(status.accepted), () => setAccepted(false));
  }, []);
  const agree = async () => {
    await window.rolla.legal.accept();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setAccepted(true);
    setLeaving(true);
    window.setTimeout(() => setAccepted(true), 220);
  };
  if (accepted === null) return null;
  if (!accepted) return <FirstRunNotice leaving={leaving} onAgree={agree} />;
  return <>{children}</>;
}

function LegalDialog({ presence, initialTab, onClose }: { presence: PresenceState; initialTab: LegalTab; onClose: () => void }): ReactElement {
  const [tab, setTab] = useState(initialTab);
  const [acceptedAt, setAcceptedAt] = useState<string | null>(null);
  useEffect(() => setTab(initialTab), [initialTab]);
  useEffect(() => { window.rolla.legal.status().then((status) => setAcceptedAt(status.acceptedAt), () => undefined); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const agreedOn = acceptedAt ? new Date(acceptedAt) : null;
  return createPortal(
    <div className="modal-backdrop legal-backdrop" data-presence={presence} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal legal-modal" role="dialog" aria-modal="true" aria-labelledby="legal-title">
        <button type="button" className="close" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="legal-title">Licence and disclaimer</h2>
        <p>Rolla is free and open source under the MIT License, provided as is, without warranty. You use it at your own risk.</p>
        <LegalDocuments tab={tab} onTab={setTab} />
        <div className="legal-footer">
          {agreedOn && !Number.isNaN(agreedOn.getTime()) && (
            <span>You agreed on {agreedOn.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.</span>
          )}
          <button type="button" className="key-test" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The Licence and disclaimer dialog, opened by the Help menu or by openLegal() from anywhere in the page. */
export function LegalDialogHost(): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<LegalTab>("disclaimer");
  const presence = usePresence(open);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const show = (nextTab: LegalTab) => {
      setTab(nextTab);
      setOpen(true);
    };
    const stopPage = onOpenLegal(show);
    const stopMenu = window.rolla.legal.onOpen(() => show("disclaimer"));
    return () => {
      stopPage();
      stopMenu();
    };
  }, []);
  return presence.mounted ? <LegalDialog presence={presence.state} initialTab={tab} onClose={close} /> : null;
}

/** A quiet text link that opens the Licence and disclaimer dialog. */
export function LegalLink({ children, tab = "disclaimer", className }: { children: ReactNode; tab?: LegalTab; className?: string }): ReactElement {
  return (
    <button type="button" className={`legal-link${className ? ` ${className}` : ""}`} onClick={() => openLegal(tab)}>
      {children}
    </button>
  );
}
