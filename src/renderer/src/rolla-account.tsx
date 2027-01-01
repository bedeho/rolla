// "Your account" in the AI access dialog: who is signed in on this computer, and changing the handle,
// signing out or deleting the account. Signing up is in sign-up-dialog.tsx.
import { useState, type FormEvent, type ReactElement } from "react";
import { UserRound } from "lucide-react";
import type { CreditAccount } from "../../shared/credit";
import { errorText } from "./feedback";
import { HandleField } from "./handle-field";
import { askPerson } from "./question";
import { useHandle } from "./use-handle";

function ChangeHandle({ current, onDone }: { current: string; onDone: () => void }): ReactElement {
  const typed = useHandle(current);
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await window.rolla.settings.setHandle(typed.handle);
      onDone();
    } catch (error) {
      typed.fail(errorText(error));
      setSaving(false);
    }
  };
  return (
    <form className="change-handle rise-in" noValidate onSubmit={(event) => void save(event)}>
      <HandleField typed={typed} />
      <div className="access-actions">
        <button type="submit" className="access-button primary" disabled={saving || !typed.usable}>{saving ? "Saving…" : "Save handle"}</button>
        <button type="button" className="access-button" disabled={saving} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export function RollaAccount({ account }: { account: CreditAccount }): ReactElement {
  const [changing, setChanging] = useState(false);
  const [running, setRunning] = useState<"sign-out" | "delete" | null>(null);
  const [error, setError] = useState("");
  const run = async (what: NonNullable<typeof running>, work: () => Promise<unknown>) => {
    setRunning(what);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setRunning(null);
    }
  };
  const remove = async () => {
    const yes = await askPerson({
      title: "Delete your Rolla account?",
      detail: "Your handle, your email and the credit you have left are gone for good, and your phones disconnect. Your instructionals, conversations and flow charts stay on this computer.",
      confirm: "Delete account",
      danger: true,
    });
    if (yes) await run("delete", () => window.rolla.settings.deleteAccount());
  };
  return (
    <section className="access-section rolla-account" aria-labelledby="rolla-account-title">
      <div className="access-row">
        <h3 id="rolla-account-title"><UserRound /> Your account</h3>
      </div>
      <p className="rolla-account-who"><strong>@{account.handle}</strong> <span>{account.email}</span></p>
      {changing ? (
        <ChangeHandle current={account.handle} onDone={() => setChanging(false)} />
      ) : (
        <div className="access-actions">
          <button type="button" className="access-button" disabled={running !== null} onClick={() => setChanging(true)}>Change handle</button>
          <button type="button" className="access-button" disabled={running !== null} onClick={() => void run("sign-out", () => window.rolla.settings.signOut())}>
            {running === "sign-out" ? "Signing out…" : "Sign out"}
          </button>
          <button type="button" className="access-button danger" disabled={running !== null} onClick={() => void remove()}>
            {running === "delete" ? "Deleting…" : "Delete account"}
          </button>
        </div>
      )}
      {error && <p key={error} className="account-note bad" role="alert">{error}</p>}
    </section>
  );
}
