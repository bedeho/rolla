// Signing in to Rolla with an email code, in the AI access dialog. Signed in, free credit and a
// future Rolla plan follow the person to any Mac, and the Rolla team can reach them about it.
import { useState, type ReactElement } from "react";
import { Mail } from "lucide-react";
import type { CreditStatus } from "../../shared/credit";
import "./rolla-account.css";

/** An error from the main process, without the wrapper Electron puts around its message. */
const errorText = (error: unknown) =>
  error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error);

export function RollaAccount({ status }: { status: CreditStatus }): ReactElement | null {
  const signedInAs = status.state === "ready" ? status.account.email : null;
  const required = status.state === "sign-in-required";
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  // The address a code was sent to; null until one is.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (status.state === "off") return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setBusy(false);
    }
  };
  const sendCode = (to: string) =>
    run(async () => {
      await window.rolla.settings.requestSignInCode(to);
      setSentTo(to.trim().toLowerCase());
      setCode("");
    });
  const signIn = () =>
    run(async () => {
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
      <section className="rolla-account signed-in" aria-label="Rolla account">
        <Mail />
        <span>
          Signed in as <strong>{signedInAs}</strong>
        </span>
        <button type="button" className="quiet" disabled={busy} onClick={() => void run(async () => { await window.rolla.settings.signOut(); })}>
          {busy ? "Signing out…" : "Sign out"}
        </button>
        {error && <p className="key-status error">{error}</p>}
      </section>
    );

  return (
    <section className="rolla-account" aria-labelledby="rolla-account-title">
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
          className="rolla-account-form"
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
            {busy ? "Sending…" : "Email me a code"}
          </button>
        </form>
      ) : (
        <form
          className="rolla-account-form"
          onSubmit={(event) => {
            event.preventDefault();
            void signIn();
          }}
        >
          <p role="status">We sent a 6-digit code to {sentTo}. It works for 15 minutes.</p>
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
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <span className="rolla-account-links">
            <button type="button" className="quiet" disabled={busy} onClick={() => void sendCode(sentTo)}>
              Send a new code
            </button>
            <button type="button" className="quiet" disabled={busy} onClick={startOver}>
              Use another address
            </button>
          </span>
        </form>
      )}
      {error && <p className="key-status error">{error}</p>}
    </section>
  );
}
