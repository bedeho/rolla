// The free credit left, in the top bar on every page while it pays for answers. Clicking it opens
// a small panel: how much is left, what it pays for, and the way to a key of one's own.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { creditSummary, type CreditStatus } from "../../shared/credit";
import { CreditBar } from "./ai-access";
import { usePresence } from "./feedback";
import "./credit-meter.css";

export function CreditMeter({
  status,
  checking,
  onCheckAgain,
  onManageAccess,
}: {
  status: Exclude<CreditStatus, { state: "off" }>;
  /** The server is being asked again. */
  checking: boolean;
  onCheckAgain: () => void;
  /** Opens AI access, where a key is added and people sign in. */
  onManageAccess: () => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const panel = usePresence(open, 120);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        button.current?.focus();
      } else if (root.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const { tone, short, long, text, fix } = creditSummary(status);
  const account = status.state === "ready" ? status.account : null;
  const name = long ? `Free credit: ${long}` : "Free credit";
  const manage = () => {
    setOpen(false);
    onManageAccess();
  };
  // The own key is the way on once the credit is gone; until then it is only an option.
  const keyMatters = tone === "empty";
  return (
    <div className="credit-meter" ref={root}>
      <button
        type="button"
        ref={button}
        className={`nav credit-meter-button${open ? " open" : ""}`}
        title={open ? undefined : name}
        aria-label={name}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Sparkles />
        <span className="credit-meter-name">Free credit</span>
        {account && <CreditBar account={account} size="medium" />}
        {short && <span className="credit-meter-amount" data-tone={tone}>{short}</span>}
      </button>
      {panel.mounted && (
        <div className="credit-meter-panel" role="dialog" aria-label="Free credit" data-presence={panel.state}>
          <div className="credit-meter-head">
            <strong>Free credit</strong>
            {long && <span className="credit-meter-amount" data-tone={tone}>{long}</span>}
          </div>
          {account && <CreditBar account={account} size="large" />}
          <p>{text}</p>
          <div className="access-actions">
            {fix === "check-again" && (
              <button type="button" className="access-button" disabled={checking} onClick={onCheckAgain}>
                {checking ? "Checking…" : "Check again"}
              </button>
            )}
            {fix === "sign-in" && (
              <button type="button" className="access-button" onClick={manage}>Sign in</button>
            )}
            <button type="button" className={`access-button${keyMatters ? " primary" : ""}`} onClick={manage}>
              Use my own key
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
