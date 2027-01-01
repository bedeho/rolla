// The AI access dialog: what pays for answers now, and the ways to change it. One column: the Rolla
// account of whoever is signed in, its free credit while no key is saved, the user's own key, then the
// plan that does not exist yet.
import { useEffect, type ReactElement } from "react";
import type { ApiKeyStatus } from "../../shared/api-key";
import { needsSignUp, type CreditStatus } from "../../shared/credit";
import type { PresenceState } from "./feedback";
import { CreditPanel, PlanCard } from "./ai-access";
import { OwnKeyCard } from "./own-key-card";
import { RollaAccount } from "./rolla-account";

export function AccessDialog({
  presence,
  keyStatus,
  creditStatus,
  onClose,
}: {
  presence: PresenceState;
  /** Null until the main process has answered. */
  keyStatus: ApiKeyStatus | null;
  creditStatus: CreditStatus | null;
  onClose: () => void;
}): ReactElement {
  // Escape closes the dialog, like the close button.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  const hasKey = keyStatus ? keyStatus.state !== "missing" : null;
  // Free credit is shown while no key is saved: a saved key always pays instead.
  const credit = hasKey === false && creditStatus && creditStatus.state !== "off" ? creditStatus : null;
  return (
    <div
      className="modal-backdrop"
      data-presence={presence}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal access-modal" role="dialog" aria-modal="true" aria-labelledby="access-title">
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
        <header className="access-head">
          <h2 id="access-title">AI access</h2>
          <p>How questions, quizzes, flow charts and chapters are paid for.</p>
        </header>
        {creditStatus?.state === "ready" && <RollaAccount account={creditStatus.account} />}
        {credit && <CreditPanel status={credit} />}
        <OwnKeyCard status={keyStatus} />
        {creditStatus && creditStatus.state !== "off" && <PlanCard signedOut={needsSignUp(creditStatus)} />}
        <details className="access-privacy">
          <summary>Your videos never leave this computer. What is sent?</summary>
          <p>
            Transcripts, or the parts of them a question needs, and the video stills Rolla asks for
            are sent to OpenAI. Keys you add are encrypted with your system&apos;s secure storage and stay on this device. With
            free credit, requests go through the Rolla server, which keeps what each request cost
            and, for 30 days, what was asked and answered, to find and fix problems.
            Transcripts sent to make chapters are never kept.
          </p>
        </details>
      </div>
    </div>
  );
}
