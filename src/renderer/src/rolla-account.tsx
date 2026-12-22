// Signing in to Rolla with an email code, in the AI access dialog. Signed in, free credit and a
// future Rolla plan follow the person to any Mac, and the Rolla team can reach them about it.
import { useState, type ReactElement } from "react";
import { Mail } from "lucide-react";
import type { CreditStatus } from "../../shared/credit";
import { errorText } from "./feedback";
import { LegalLink } from "./legal";
import "./rolla-account.css";

export function RollaAccount({ status }: { status: CreditStatus }): ReactElement | null {
  const signedInAs = status.state === "ready" ? status.account.email : null;
  const required = status.state === "sign-in-required";
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  // The address a code was sent to; null until one is.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  // Codes sent so far: a new code's note replays its entrance, so the resend visibly worked.
  const [sends, setSends] = useState(0);
  // Which step is running, so only its button says so.
  const [running, setRunning] = useState<"send" | "resend" | "sign-in" | "sign-out" | null>(null);
  const busy = running !== null;
  const [error, setError] = useState("");
  if (status.state === "off") return null;

  const run = async (step: NonNullable<typeof running>, work: () => Promise<void>) => {
    setRunning(step);
    setError("");
    try {
      await work();
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setRunning(null);
    }
  };
  const sendCode = (to: string, step: "send" | "resend" = "send") =>
    run(step, async () => {
      await window.rolla.settings.requestSignInCode(to);
      setSentTo(to.trim().toLowerCase());
      setSends((count) => count + 1);
      setCode("");
    });
  const signIn = () =>
    run("sign-in", async () => {
      await window.rolla.settings.signIn(sentTo ?? email, code);
      setOpen(false);
      setSentTo(null);
      setCode("");
    });
  const startOver = () => {
    setSentTo(null);
    setCode("");
    setError("");
  };

  if (signedInAs)
    return (
      <section key="signed-in" className="rolla-account signed-in fade-in" aria-label="Rolla account">
        <Mail />
        <span>
          Signed in as <strong>{signedInAs}</strong>
        </span>
        <button type="button" className="quiet" disabled={busy} onClick={() => void run("sign-out", async () => { await window.rolla.settings.signOut(); })}>
          {running === "sign-out" ? "Signing out…" : "Sign out"}
        </button>
        {error && <p key={error} className="key-status error" role="alert">{error}</p>}
      </section>
    );

  return (
    <section key="signed-out" className="rolla-account" aria-labelledby="rolla-account-title">
      <h3 id="rolla-account-title">
        <Mail /> Rolla account
      </h3>
      <p>
        {required
          ? status.message
          : "Sign in with your email so your credit, and a Rolla plan once there is one, go with you to any Mac. We only email you about your account."}
      </p>
      {!open && !required ? (
        <button type="button" className="key-test" onClick={() => setOpen(true)}>
          Sign in with email
        </button>
      ) : sentTo === null ? (
        <form
          key="email"
          className="rolla-account-form rise-in"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void sendCode(email);
          }}
        >
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            aria-label="Your email"
            autoComplete="email"
            autoFocus
          />
          <button type="submit" className="key-test" disabled={busy || !email.trim()}>
            {running === "send" ? "Sending…" : "Email me a code"}
          </button>
        </form>
      ) : (
        <form
          key="code"
          className="rolla-account-form rise-in"
          onSubmit={(event) => {
            event.preventDefault();
            void signIn();
          }}
        >
          <p key={sends} className="rise-in" role="status">We sent a 6-digit code to {sentTo}. It works for 15 minutes.</p>
          <input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="123456"
            aria-label="Code from the email"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            autoFocus
          />
          <button type="submit" className="key-test" disabled={busy || code.replace(/\s/g, "").length !== 6}>
            {running === "sign-in" ? "Signing in…" : "Sign in"}
          </button>
          <span className="rolla-account-links">
            <button type="button" className="quiet" disabled={busy} onClick={() => void sendCode(sentTo, "resend")}>
              {running === "resend" ? "Sending a new code…" : "Send a new code"}
            </button>
            <button type="button" className="quiet" disabled={busy} onClick={startOver}>
              Use another address
            </button>
          </span>
        </form>
      )}
      {(open || required) && (
        <p className="legal-note">
          By signing in, you agree to Rolla&apos;s <LegalLink>disclaimer</LegalLink>. Rolla is provided as is, and you use it at your own risk.
        </p>
      )}
      {error && <p key={error} className="key-status error" role="alert">{error}</p>}
    </section>
  );
}
