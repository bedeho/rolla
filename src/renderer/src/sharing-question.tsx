// Asks once whether Rolla may tell its team which days it is opened (src/main/use-sharing.ts): right
// after the first-run notice, or the first time someone who already had Rolla opens a version that
// asks. Nothing is shared unless they say yes, and the Feedback dialog changes the answer later.
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import rollaMark from "../../../resources/brand/rolla-mark.svg";
import { PRIVACY_POLICY_URL } from "../../shared/community";
import { errorText } from "./feedback";

function SharingQuestion({ leaving, onAnswer }: { leaving: boolean; onAnswer: (share: boolean) => Promise<void> }): ReactElement {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Focus starts on the question itself, so a screen reader reads it and a stray Enter answers nothing.
  const card = useRef<HTMLElement>(null);
  useEffect(() => { card.current?.focus(); }, []);
  const answer = async (share: boolean) => {
    setSaving(true);
    setError("");
    try {
      await onAnswer(share);
    } catch (nextError) {
      setError(errorText(nextError));
      setSaving(false);
    }
  };
  return (
    <div className={`first-run${leaving ? " leaving" : ""}`}>
      <div className="first-run-drag" aria-hidden="true" />
      <section ref={card} tabIndex={-1} className="first-run-card sharing-card" role="dialog" aria-modal="true" aria-labelledby="sharing-title" aria-describedby="sharing-lede sharing-note">
        <img className="first-run-mark" src={rollaMark} alt="" />
        <h1 id="sharing-title">Help improve Rolla?</h1>
        <p id="sharing-lede" className="first-run-lede">
          Share your Rolla version, your type of computer and which days you open it. Never your videos, questions or name.
        </p>
        <p id="sharing-note" className="first-run-consent">
          It goes to the Rolla team under a random number, to see how many people keep using Rolla. You can change your answer
          under Feedback, and stopping deletes what you shared.{" "}
          <a className="legal-link" href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">Privacy policy</a>
        </p>
        {error && <p key={error} className="first-run-error" role="alert">Your answer wasn&apos;t saved. {error}</p>}
        {/* Both answers look the same: neither is the suggested one. */}
        <div className="sharing-buttons">
          <button type="button" className="key-test" disabled={saving} onClick={() => void answer(false)}>Don&apos;t share</button>
          <button type="button" className="key-test" disabled={saving} onClick={() => void answer(true)}>Share</button>
        </div>
      </section>
    </div>
  );
}

/** Shows the question until it is answered, and then the app. A copy with nobody to share with never asks. */
export function SharingGate({ children }: { children: ReactNode }): ReactElement | null {
  const [asking, setAsking] = useState<boolean | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    // If it can't be read, open the app: no answer counts as no.
    window.rolla.community.sharing.status().then((status) => setAsking(status.available && status.share === null), () => setAsking(false));
  }, []);
  const answer = async (share: boolean) => {
    await window.rolla.community.sharing.answer(share);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setAsking(false);
    setLeaving(true);
    window.setTimeout(() => setAsking(false), 220);
  };
  if (asking === null) return null;
  if (asking) return <SharingQuestion leaving={leaving} onAnswer={answer} />;
  return <>{children}</>;
}
