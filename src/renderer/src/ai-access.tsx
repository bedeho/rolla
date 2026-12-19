// AI access: how answers are paid for. Free Rolla credit (the meter in the top bar and the notice
// when it runs low), the Rolla plan, which is not available yet: asking for it only tells the Rolla
// team, and the user's own API key, whose form lives with the rest of the key handling in main.tsx.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { creditPercent, type CreditAccount, type CreditStatus } from "../../shared/credit";
import { errorText } from "./feedback";
import { LoadingRegion, Skeleton, SkeletonText } from "./feedback-ui";
import "./ai-access.css";

/** How long the low-credit notice takes to slide away (see ai-access.css). */
const NOTICE_EXIT_MS = 180;

/** The credit left, as a bar. */
export function CreditBar({ account, size = "small" }: { account: CreditAccount; size?: "small" | "large" }): ReactElement {
  const percent = creditPercent(account);
  const state = !account.usable ? "empty" : account.low ? "low" : "ok";
  return (
    <span
      className={`credit-bar ${size} ${state}`}
      role="meter"
      aria-label="Free credit left"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <span style={{ width: `${percent}%` }} />
    </span>
  );
}

/** What the AI access button in the top bar shows while free credit pays for answers. */
export function CreditBadge({ status }: { status: CreditStatus }): ReactElement {
  if (status.state !== "ready")
    return (
      <>
        <Sparkles /> Free credit
        {status.state === "unreachable" && <span className="key-missing">offline</span>}
        {status.state === "sign-in-required" && <span className="key-missing">sign in</span>}
      </>
    );
  const { account } = status;
  return (
    <>
      <Sparkles /> Free credit
      <CreditBar account={account} />
      {!account.usable ? (
        <span className="key-missing">used up</span>
      ) : (
        <span className={`credit-left${account.low ? " low" : ""}`}>{creditPercent(account)}%</span>
      )}
    </>
  );
}

/** Shown above the chat box while the credit is low but not used up. */
export function LowCreditNotice({ account, onShowOptions, onDismiss }: { account: CreditAccount; onShowOptions: () => void; onDismiss: () => void }): ReactElement {
  // "Not now" lets the notice slide away before the parent removes it.
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const dismiss = () => {
    if (leaving) return;
    setLeaving(true);
    timer.current = window.setTimeout(onDismiss, NOTICE_EXIT_MS);
  };
  return (
    <div className={`composer-blocker credit-low-notice${leaving ? " leaving" : ""}`} role="status">
      <span>
        Your free credit is running low ({creditPercent(account)}% left). Choose how to keep going when it runs out.
      </span>
      <span className="credit-low-actions">
        <button type="button" onClick={onShowOptions}>See options</button>
        <button type="button" className="quiet" onClick={dismiss}>Not now</button>
      </span>
    </div>
  );
}

/** The top of the AI access dialog while free credit pays for answers: what is left. */
export function CreditPanel({ status }: { status: CreditStatus }): ReactElement | null {
  if (status.state === "off") return null;
  const account = status.state === "ready" ? status.account : null;
  return (
    <section className="credit-panel" aria-labelledby="credit-panel-title">
      <h3 id="credit-panel-title"><Sparkles /> Free credit</h3>
      {account ? (
        <>
          <CreditBar account={account} size="large" />
          <p className="fade-in">
            {!account.usable
              ? account.grantedMicros > 0
                ? "Your free credit is used up. Choose one of the options below to keep asking questions."
                : "Free credit is not available on this Mac right now. Choose one of the options below."
              : `${creditPercent(account)}% left. Rolla gives you free credit to try it out, with Luna or Claude Haiku. When it runs out, choose one of the options below.`}
          </p>
        </>
      ) : status.state === "unreachable" || status.state === "sign-in-required" ? (
        <p className="fade-in">{status.message}</p>
      ) : (
        <LoadingRegion label="Checking your free credit…" className="credit-panel-skeleton">
          <Skeleton height={8} radius={99} />
          <SkeletonText lines={2} lineHeight={11} lastWidth="55%" />
        </LoadingRegion>
      )}
    </section>
  );
}

/** The Rolla plan option in the AI access dialog. It is not available yet: asking for it tells the Rolla team. */
export function PlanCard(): ReactElement {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const ask = async () => {
    setSending(true);
    setError("");
    try {
      await window.rolla.settings.askForPlan(email);
      setSent(true);
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setSending(false);
    }
  };
  return (
    <section className="access-option" aria-labelledby="plan-card-title">
      <h3 id="plan-card-title">
        <Sparkles /> Rolla plan <span className="access-tag soon">Coming soon</span>
      </h3>
      <p>
        Rolla takes care of the AI for a monthly fee. You won&apos;t need an account with an AI company or a key to manage.
      </p>
      {sent ? (
        <p className="plan-sent rise-in" role="status">
          Thanks. We&apos;ll let you know when it&apos;s ready{email.trim() ? ` at ${email.trim()}` : ""}.
        </p>
      ) : (
        <>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com (optional)"
            aria-label="Your email (optional)"
          />
          <button type="button" className="key-test" disabled={sending} onClick={() => void ask()}>
            {sending ? "Sending…" : "Tell me when it's ready"}
          </button>
          {error && <p key={error} className="key-status error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
