// Free Rolla credit in the window: the meter in the top bar, the notice when it runs low, and the
// Rolla plan, which is not available yet: asking for it only tells the Rolla team.
import { useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { creditPercent, type CreditAccount, type CreditStatus } from "../../shared/credit";
import "./ai-access.css";

const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")
    : String(error);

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

/** What the top bar shows instead of "API key" while free credit pays for answers. */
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
export function LowCreditNotice({ account, onAddKey, onDismiss }: { account: CreditAccount; onAddKey: () => void; onDismiss: () => void }): ReactElement {
  return (
    <div className="composer-blocker credit-low-notice" role="status">
      <span>
        Your free credit is running low ({creditPercent(account)}% left). Add your own OpenAI API key to keep going when it runs out.
      </span>
      <span className="credit-low-actions">
        <button type="button" onClick={onAddKey}>Add API key</button>
        <button type="button" className="quiet" onClick={onDismiss}>Not now</button>
      </span>
    </div>
  );
}

/** The free-credit part of the API key dialog: what is left, and the Rolla plan to come. */
export function CreditPanel({ status }: { status: CreditStatus }): ReactElement | null {
  const [planOpen, setPlanOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  if (status.state === "off") return null;
  const account = status.state === "ready" ? status.account : null;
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
    <section className="credit-panel" aria-labelledby="credit-panel-title">
      <h3 id="credit-panel-title"><Sparkles /> Free credit</h3>
      {account ? (
        <>
          <CreditBar account={account} size="large" />
          <p>
            {!account.usable
              ? account.grantedMicros > 0
                ? "Your free credit is used up. Add your own OpenAI API key below to keep asking questions."
                : "Free credit is not available on this Mac right now. Add your own OpenAI API key below."
              : `${creditPercent(account)}% left. Rolla gives you free credit to try it out. When it runs out, add your own OpenAI API key below.`}
          </p>
        </>
      ) : (
        <p>{(status.state === "unreachable" || status.state === "sign-in-required") ? status.message : "Checking your free credit…"}</p>
      )}
      <p className="credit-privacy">
        With free credit, transcript excerpts and requested video stills go through the Rolla server to OpenAI. The server keeps only what each request cost.
      </p>
      {!planOpen ? (
        <button type="button" className="key-test" onClick={() => setPlanOpen(true)}>
          Rolla plan: no API key needed
        </button>
      ) : (
        <div className="plan-coming" role="region" aria-label="Rolla plan">
          <strong>The Rolla plan is coming soon.</strong>
          {sent ? (
            <p>Thanks. We&apos;ll let you know when it&apos;s ready{email.trim() ? ` at ${email.trim()}` : ""}.</p>
          ) : (
            <>
              <p>
                It will cover your AI use for a monthly fee, so you won&apos;t need an OpenAI key. Leave your email and we&apos;ll tell you when it&apos;s ready.
              </p>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com (optional)"
              />
              <button type="button" className="new" disabled={sending} onClick={() => void ask()}>
                {sending ? "Sending…" : "Tell me when it's ready"}
              </button>
              {error && <p className="key-status error">{error}</p>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
