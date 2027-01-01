// AI access: how answers are paid for. The free credit that comes with a Rolla account (its bar and the
// notice when it runs low; the meter in the top bar is in credit-meter.tsx) and the Rolla plan, which is
// not available yet: asking for it only tells the Rolla team.
// The dialog that holds them is in access-dialog.tsx, the user's own key in own-key-card.tsx.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { creditPercent, creditReturn, creditWait, creditWaitText, needsSignUp, type CreditAccount, type CreditStatus } from "../../shared/credit";
import { errorText } from "./feedback";
import { LoadingRegion, Skeleton, SkeletonText } from "./feedback-ui";
import { signUp } from "./sign-up";
import "./ai-access.css";

/** How long the low-credit notice takes to slide away (see ai-access.css). */
const NOTICE_EXIT_MS = 180;

/** The credit left, as a bar; an empty dashed track while free credit is on its way. */
export function CreditBar({ account, size }: { account: CreditAccount; size: "medium" | "large" }): ReactElement {
  const percent = creditPercent(account);
  const state = creditWait(account) ? "waiting" : !account.usable ? "used-up" : account.low ? "low" : "ok";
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

/** Shown above the chat box once, when free credit the account was waiting for has arrived. */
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
  if (needsSignUp(status))
    return (
      <section className="access-section" aria-labelledby="credit-panel-title">
        <div className="access-row">
          <h3 id="credit-panel-title"><Sparkles /> Free credit</h3>
          <button type="button" className="access-button primary" onClick={() => void signUp()}>
            {status.state === "needs-handle" ? "Choose your handle" : "Sign up"}
          </button>
        </div>
        <p>
          {status.state === "needs-handle"
            ? `It arrives once you have chosen a handle for ${status.email}.`
            : "Pays for your first answers. No password, just a code by email."}
        </p>
      </section>
    );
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
              {!account.usable ? (account.grantedMicros > 0 ? "Used up" : "Already used") : `${creditPercent(account)}% left`}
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
                : "This email address has had its free credit. Add your own OpenAI key below."
              : "When it runs out, add your own key."}
          </p>
        </>
      ) : status.state === "unreachable" ? (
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
export function PlanCard({ signedOut }: { /** Whom to tell is known only of someone signed in. */ signedOut: boolean }): ReactElement {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  const ask = async () => {
    setError("");
    if (signedOut && !(await signUp())) return;
    setState("sending");
    try {
      await window.rolla.settings.askForPlan();
      setState("sent");
    } catch (nextError) {
      setError(errorText(nextError));
      setState("idle");
    }
  };
  return (
    <section className="access-section" aria-labelledby="plan-card-title">
      <div className="access-row">
        <h3 id="plan-card-title">
          <Sparkles /> Rolla plan <span className="access-tag soon">Coming soon</span>
        </h3>
        {state !== "sent" && (
          <button type="button" className="access-button" disabled={state === "sending"} onClick={() => void ask()}>
            {state === "sending" ? "Sending…" : "Notify me"}
          </button>
        )}
      </div>
      <p>A monthly fee, and no key to manage.</p>
      {state === "sent" && <p className="plan-sent rise-in" role="status">Thanks. We&apos;ll email you when it&apos;s ready.</p>}
      {error && <p key={error} className="key-status error" role="alert">{error}</p>}
    </section>
  );
}
