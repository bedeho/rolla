// AI access: how answers are paid for. Free Rolla credit (its meter and the notice when it runs
// low) and the Rolla plan, which is not available yet: asking for it only tells the Rolla team.
// The dialog that holds them is in access-dialog.tsx, the user's own key in own-key-card.tsx.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { creditPercent, creditReturn, creditWait, creditWaitText, type CreditAccount, type CreditStatus } from "../../shared/credit";
import { errorText } from "./feedback";
import { LoadingRegion, Skeleton, SkeletonText } from "./feedback-ui";
import "./ai-access.css";

/** How long the low-credit notice takes to slide away (see ai-access.css). */
const NOTICE_EXIT_MS = 180;

/** The credit left, as a bar; an empty dashed track while free credit is on its way. */
export function CreditBar({ account, size = "small" }: { account: CreditAccount; size?: "small" | "large" }): ReactElement {
  const percent = creditPercent(account);
  const state = creditWait(account) ? "waiting" : !account.usable ? "empty" : account.low ? "low" : "ok";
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

/** Free credit at a glance, on the button under the chat box that opens AI access. */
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
  const wait = creditWait(account);
  return (
    <>
      <Sparkles /> Free credit
      <CreditBar account={account} />
      {wait ? (
        <span className="credit-wait-label">{creditReturn(wait.at).short}</span>
      ) : !account.usable ? (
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

/** Shown above the chat box once, when free credit this Mac was waiting for has arrived. */
export function CreditArrivedNotice({ onDismiss }: { onDismiss: () => void }): ReactElement {
  return (
    <div className="composer-blocker credit-arrived-notice rise-in" role="status">
      <span>
        <Sparkles /> <strong>Your free credit is here.</strong> Ask away.
      </span>
      <button type="button" onClick={onDismiss}>Got it</button>
    </div>
  );
}

/** Free credit in the AI access dialog, while it pays for answers: how much is left. */
export function CreditPanel({ status }: { status: CreditStatus }): ReactElement | null {
  if (status.state === "off") return null;
  const account = status.state === "ready" ? status.account : null;
  const wait = account ? creditWait(account) : null;
  return (
    <section className="access-section" aria-labelledby="credit-panel-title">
      <div className="access-row">
        <h3 id="credit-panel-title"><Sparkles /> Free credit</h3>
        {wait ? (
          <span className="access-state wait">Arrives {creditReturn(wait.at).short}</span>
        ) : (
          account && (
            <span className={`access-state ${!account.usable ? "error" : account.low ? "warn" : "ok"}`}>
              {!account.usable ? (account.grantedMicros > 0 ? "Used up" : "Not available") : `${creditPercent(account)}% left`}
            </span>
          )
        )}
      </div>
      {account ? (
        <>
          <CreditBar account={account} size="large" />
          <p className="fade-in">
            {wait
              ? `${creditWaitText(wait)} There is nothing you need to do. To ask questions now, add your own key below.`
              : !account.usable
              ? account.grantedMicros > 0
                ? "Add your own OpenAI key below to keep asking questions."
                : "Free credit is not available on this Mac right now. Add your own OpenAI key below."
              : "Rolla pays for your first answers, on a model it chooses. When this runs out, add your own key."}
          </p>
        </>
      ) : status.state === "unreachable" || status.state === "sign-in-required" ? (
        <p className="fade-in">{status.message}</p>
      ) : (
        <LoadingRegion label="Checking your free credit…" className="credit-panel-skeleton">
          <Skeleton height={8} radius={99} />
          <SkeletonText lines={1} lineHeight={11} lastWidth="55%" />
        </LoadingRegion>
      )}
    </section>
  );
}

/** The Rolla plan in the AI access dialog. It is not available yet: asking for it tells the Rolla team. */
export function PlanCard(): ReactElement {
  const [open, setOpen] = useState(false);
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
    <section className="access-section" aria-labelledby="plan-card-title">
      <div className="access-row">
        <h3 id="plan-card-title">
          <Sparkles /> Rolla plan <span className="access-tag soon">Coming soon</span>
        </h3>
        {!open && !sent && (
          <button type="button" className="access-button" onClick={() => setOpen(true)}>
            Notify me
          </button>
        )}
      </div>
      <p>A monthly fee, and no key to manage.</p>
      {sent ? (
        <p className="plan-sent rise-in" role="status">
          Thanks. We&apos;ll let you know when it&apos;s ready{email.trim() ? ` at ${email.trim()}` : ""}.
        </p>
      ) : (
        open && (
          <form
            className="key-form rise-in"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void ask();
            }}
          >
            <div className="key-form-row">
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com (optional)"
                aria-label="Your email (optional)"
                autoFocus
              />
              <button type="submit" className="access-button" disabled={sending}>
                {sending ? "Sending…" : "Tell me when it’s ready"}
              </button>
            </div>
            {error && <p key={error} className="key-status error" role="alert">{error}</p>}
          </form>
        )
      )}
    </section>
  );
}
