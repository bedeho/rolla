// Signing up for a Rolla account, and signing in to one: an email address, the code sent to it, and, for
// someone new, a handle. Opened with signUp() (sign-up.ts).
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PRIVACY_POLICY_URL } from "../../shared/community";
import { creditWait, creditWaitText, type CreditStatus } from "../../shared/credit";
import { errorText, useLastDefined, usePresence, type PresenceState } from "./feedback";
import { HandleField } from "./handle-field";
import { LegalLink } from "./legal";
import { closeSignUp, currentSignUp, subscribeSignUp, type SignUpRequest } from "./sign-up";
import { useHandle } from "./use-handle";

type Step = "email" | "code" | "handle" | "in";

const looksLikeEmail = (text: string) => /^\S+@\S+\.\S+$/.test(text.trim());

/** What they are told who are in, and still have nothing that pays for a question. */
function creditText(status: Extract<CreditStatus, { state: "ready" }>): string {
  const wait = creditWait(status.account);
  if (wait) return creditWaitText(wait);
  return status.account.grantedMicros > 0
    ? "The free credit of this account is used up."
    : "This email address has had its free credit.";
}

function Head({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactElement {
  return (
    <header className="sign-up-head">
      <h2 id={id}>{title}</h2>
      <p>{children}</p>
    </header>
  );
}

function SignUpDialog({ request, presence, status, ownKey, onUseOwnKey }: {
  request: SignUpRequest;
  presence: PresenceState;
  status: CreditStatus;
  /** A key of their own is saved, and pays for answers. */
  ownKey: boolean;
  onUseOwnKey: () => void;
}): ReactElement {
  const id = useId();
  const { question, phone } = request;
  // Someone who closed the dialog before they chose a handle goes on from there.
  const [step, setStep] = useState<Step>(status.state === "needs-handle" ? "handle" : "email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const handle = useHandle();
  const [running, setRunning] = useState<"send" | "resend" | "check" | "save" | "leave" | null>(null);
  const [error, setError] = useState("");
  // Codes sent so far: a new one replays the entrance of the line about it, so that it shows.
  const [sends, setSends] = useState(0);
  /** What the account has, once they are in. */
  const [ended, setEnded] = useState<CreditStatus | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const close = () => closeSignUp(ended);
  const busy = running !== null;
  const digits = code.replace(/\D/g, "");

  const run = (what: NonNullable<typeof running>, work: () => Promise<void>, fail: (text: string) => void = setError) => {
    if (busy) return;
    setRunning(what);
    setError("");
    work().catch((cause: unknown) => fail(errorText(cause))).finally(() => setRunning(null));
  };
  const send = (what: "send" | "resend") =>
    run(what, async () => {
      await window.rolla.settings.requestSignInCode(email);
      setCode("");
      setSends((count) => count + 1);
      setStep("code");
    });
  const entered = (next: CreditStatus) => {
    if (next.state === "needs-handle") setStep("handle");
    else if (next.state === "ready" && !next.account.usable && !ownKey) {
      setEnded(next);
      setStep("in");
    } else closeSignUp(next);
  };
  /** The address they proved is not the one they want: back to the start, signed out of it. */
  const startOver = () =>
    run("leave", async () => {
      await window.rolla.settings.signOut();
      setEmail("");
      setStep("email");
    }, handle.fail);
  const submit = (work: () => void) => (event: FormEvent) => {
    event.preventDefault();
    work();
  };
  // Each step starts in its field, and the last one on the dialog itself.
  useEffect(() => { if (step === "in") card.current?.focus(); }, [step]);

  const fault = error && <p key={error} className="account-note bad" role="alert">{error}</p>;
  const ownKeyInstead = () => {
    closeSignUp(ended);
    onUseOwnKey();
  };
  const wait = ended?.state === "ready" ? creditWait(ended.account) : null;
  return createPortal(
    <div
      className="modal-backdrop sign-up-backdrop"
      data-presence={presence}
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
      // The keys belong to this dialog, not to the player or the dialog under it.
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") close();
      }}
    >
      <div ref={card} tabIndex={-1} className="modal sign-up" role="dialog" aria-modal="true" aria-labelledby={id}>
        <button type="button" className="close" aria-label="Close" onClick={close}>×</button>
        {step === "email" ? (
          <form noValidate onSubmit={submit(() => send("send"))}>
            {question
              ? <Head id={id} title="Sign up to get your answer">Free credit pays for it. Your question is sent as soon as you’re in.</Head>
              : <Head id={id} title="Create your Rolla account">Have one already? Use the same email.</Head>}
            {question && <p className="sign-up-question">{question}</p>}
            <div className="account-field">
              <label htmlFor={`${id}-email`}>Email</label>
              <div className={`account-input${error ? " bad" : ""}`}>
                <input
                  id={`${id}-email`}
                  type="email"
                  value={email}
                  onChange={(event) => { setEmail(event.target.value); setError(""); }}
                  placeholder="you@example.com"
                  autoComplete="email"
                  autoFocus
                />
              </div>
              {fault}
            </div>
            <button type="submit" className="new" disabled={busy || !looksLikeEmail(email)}>
              {running === "send" ? "Sending…" : "Email me a code"}
            </button>
            <p className="sign-up-legal">
              By signing up you agree to Rolla’s <LegalLink>disclaimer</LegalLink> and{" "}
              <a className="legal-link" href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">privacy policy</a>.
            </p>
            {!phone && !ownKey && (
              <div className="sign-up-own-key">
                <span>Or get answers with your own OpenAI key.</span>
                <button type="button" className="sign-up-link" onClick={ownKeyInstead}>Use my key</button>
              </div>
            )}
          </form>
        ) : step === "code" ? (
          <form noValidate onSubmit={submit(() => run("check", async () => entered(await window.rolla.settings.signIn(email, digits))))}>
            <Head id={id} title="Check your email">
              <span key={sends} className="rise-in" role="status">We sent a 6-digit code to <strong>{email.trim()}</strong>. It works for 15 minutes.</span>
            </Head>
            <div className="account-field">
              <label htmlFor={`${id}-code`}>Code</label>
              <div className={`account-input code${error ? " bad" : ""}`}>
                <input
                  id={`${id}-code`}
                  value={code}
                  onChange={(event) => { setCode(event.target.value); setError(""); }}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={9}
                  autoFocus
                />
              </div>
              {fault}
            </div>
            <button type="submit" className="new" disabled={busy || digits.length !== 6}>
              {running === "check" ? "Checking…" : "Continue"}
            </button>
            <div className="sign-up-links">
              <button type="button" className="sign-up-link" disabled={busy} onClick={() => send("resend")}>
                {running === "resend" ? "Sending a new code…" : "Send a new code"}
              </button>
              <button type="button" className="sign-up-link" disabled={busy} onClick={() => { setError(""); setStep("email"); }}>
                Use another address
              </button>
            </div>
          </form>
        ) : step === "handle" ? (
          <form noValidate onSubmit={submit(() => run("save", async () => entered(await window.rolla.settings.setHandle(handle.handle)), handle.fail))}>
            <Head id={id} title="Choose your handle">Your name in Rolla. No one else can have it.</Head>
            <HandleField typed={handle} />
            <button type="submit" className="new" disabled={busy || !handle.usable}>
              {running === "save" ? "Creating…" : question ? "Create account and ask" : "Create account"}
            </button>
            <div className="sign-up-links">
              <button type="button" className="sign-up-link" disabled={busy} onClick={startOver}>Use another address</button>
            </div>
          </form>
        ) : ended?.state === "ready" && (
          <div className="sign-up-in">
            <Head id={id} title={`You’re in, @${ended.account.handle}`}>{creditText(ended)}</Head>
            <button type="button" className="new" onClick={close}>OK</button>
            {!phone && (
              <button type="button" className="sign-up-link" onClick={ownKeyInstead}>
                {wait ? "Use my own OpenAI key until then" : "Use my own OpenAI key"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Shows the dialog when something in the window asks for it. Mounted once, in app.tsx. */
export function SignUpHost({ status, ownKey, onUseOwnKey }: { status: CreditStatus | null; ownKey: boolean; onUseOwnKey: () => void }): ReactElement | null {
  const request = useSyncExternalStore(subscribeSignUp, currentSignUp);
  const presence = usePresence(request !== null);
  const shown = useLastDefined(request);
  return presence.mounted && shown && status
    ? <SignUpDialog key={shown.id} request={shown} presence={presence.state} status={status} ownKey={ownKey} onUseOwnKey={onUseOwnKey} />
    : null;
}
