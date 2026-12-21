// "Your OpenAI key" in the AI access dialog. With no key saved it is a field and one button: the
// key is tested before it is saved. With one saved it is a line saying whether the key works, and
// the few things that can be done with it.
import { useState, type ReactElement } from "react";
import { AlertTriangle, CircleCheck, KeyRound, LoaderCircle } from "lucide-react";
import type { ApiKeyCheck, ApiKeyProblem, ApiKeyStatus } from "../../shared/api-key";
import { checkKeyFormat, OPENAI_KEYS_PAGE } from "../../shared/api-key-format";
import { errorText, notifyError } from "./feedback";
import { LoadingRegion, Skeleton } from "./feedback-ui";

const failedCheck = (error: unknown): ApiKeyCheck => ({ ok: false, problem: "error", message: errorText(error), missingModels: [] });

/** What is wrong with the saved key, in two or three words; the full sentence is shown under it. */
const PROBLEM_LABELS: Record<ApiKeyProblem, string> = {
  missing: "Not saved",
  format: "Not a usable key",
  rejected: "Rejected by OpenAI",
  "no-credit": "No credit left",
  "rate-limited": "Rate limited",
  unreachable: "Can’t reach OpenAI",
  error: "Check failed",
  models: "Working",
};

type SavedState = { tone: "ok" | "busy" | "error"; label: string; detail: string | null; problem: ApiKeyProblem | null };

/** What the saved key's last check found. */
function savedState(status: ApiKeyStatus, testing: boolean): SavedState {
  if (testing || status.state === "checking") return { tone: "busy", label: "Testing…", detail: null, problem: null };
  if (status.state === "missing") return { tone: "error", label: PROBLEM_LABELS.missing, detail: null, problem: "missing" };
  const { check } = status;
  if (check.ok) return { tone: "ok", label: "Working", detail: null, problem: null };
  // Some models are missing: the key still pays for answers, so it works, with a note.
  if (check.problem === "models") return { tone: "ok", label: PROBLEM_LABELS.models, detail: check.message, problem: "models" };
  return { tone: "error", label: PROBLEM_LABELS[check.problem ?? "error"], detail: check.message, problem: check.problem };
}

export function OwnKeyCard({
  status,
  creditInUse,
}: {
  /** What the main process knows about the saved key; null until it has answered. */
  status: ApiKeyStatus | null;
  /** Free credit pays for answers now, so a key would take over from it. */
  creditInUse: boolean;
}): ReactElement {
  const settings = window.rolla.settings;
  const [value, setValue] = useState("");
  // What is running now: saving the typed key (which tests it first), or testing or removing the saved one.
  const [running, setRunning] = useState<"save" | "retest" | "remove" | null>(null);
  const busy = running !== null;
  // The last save, when it has something to say that the saved key's line does not.
  const [result, setResult] = useState<ApiKeyCheck | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // A key is saved and the field to replace it is open.
  const [replacing, setReplacing] = useState(false);
  // The shape of the key being typed, checked as it is typed and never sent anywhere.
  const format = checkKeyFormat(value);
  // A key Rolla does not recognize is tried anyway: OpenAI may have a new format.
  const sendable = format.state === "valid" || format.state === "unrecognized";
  const saved = status !== null && status.state !== "missing";
  const state = saved ? savedState(status, running === "retest") : null;

  const save = async () => {
    if (!sendable || busy) return;
    setRunning("save");
    setResult(null);
    try {
      // The key is tested first, and one OpenAI refuses is not saved.
      const check = await settings.saveApiKey(value);
      const kept = check.problem !== "rejected" && check.problem !== "missing" && check.problem !== "format";
      if (kept) {
        setValue("");
        setReplacing(false);
      }
      // A key that was saved with a problem says so on its own line; anything else is said here.
      setResult(kept && !check.ok ? null : kept ? { ...check, message: "Key saved. It works with every model Rolla uses." } : check);
    } catch (error) {
      setResult(failedCheck(error));
    } finally {
      setRunning(null);
    }
  };
  const retest = async () => {
    setRunning("retest");
    setResult(null);
    try {
      // The answer arrives as the saved key's status too, which is what the line shows.
      await settings.checkApiKey();
    } catch (error) {
      setResult(failedCheck(error));
    } finally {
      setRunning(null);
    }
  };
  const remove = async () => {
    setRunning("remove");
    try {
      await settings.removeApiKey();
      setConfirmRemove(false);
      setResult(null);
    } catch (error) {
      setResult(failedCheck(error));
    } finally {
      setRunning(null);
    }
  };
  const addCredit = () =>
    void settings.openBilling().catch((error) => notifyError("Couldn’t open the OpenAI billing page", error));

  const form = (
    <form
      className="key-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="key-form-row">
        <input
          type="password"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setResult(null);
          }}
          placeholder="Paste your OpenAI API key"
          aria-label="OpenAI API key"
          aria-invalid={format.state === "invalid"}
          aria-describedby="key-hint"
          disabled={running === "save"}
          autoFocus={replacing}
        />
        <button type="submit" className="access-button primary" disabled={!sendable || busy} aria-busy={running === "save" || undefined}>
          {running === "save" ? (
            <>
              <LoaderCircle className="spin" /> Testing…
            </>
          ) : (
            "Save key"
          )}
        </button>
        {replacing && (
          <button
            type="button"
            className="access-button"
            disabled={busy}
            onClick={() => {
              setReplacing(false);
              setValue("");
              setResult(null);
            }}
          >
            Cancel
          </button>
        )}
      </div>
      {format.state === "empty" ? (
        <p id="key-hint" className="access-hint">
          Get a key at <span className="provider-page">{OPENAI_KEYS_PAGE}</span>. Rolla tests it before saving.
        </p>
      ) : (
        <p key={format.state} id="key-hint" className={`key-format ${format.state}`} role="status">
          {format.state === "valid" ? <CircleCheck size={14} /> : <AlertTriangle size={14} />}
          <span>
            {format.message}
            {format.state === "valid" && saved ? ". It replaces the key saved now." : ""}
          </span>
        </p>
      )}
    </form>
  );

  return (
    <section className="access-section" aria-labelledby="key-card-title">
      <div className="access-row">
        <h3 id="key-card-title">
          <KeyRound /> Your OpenAI key
        </h3>
        {/* Keyed by what it says, so a changed state fades in rather than swapping. */}
        {state && (
          <span key={state.label} className={`access-state ${state.tone}`} role="status">
            {state.tone === "busy" ? <LoaderCircle className="spin" /> : <span className="access-dot" aria-hidden="true" />}
            {state.label}
          </span>
        )}
      </div>
      {status === null ? (
        <LoadingRegion label="Checking the saved key">
          <Skeleton width={220} height={12} />
        </LoadingRegion>
      ) : !saved ? (
        <>
          <p>
            {creditInUse
              ? "Add a key to choose the model yourself and keep going when the free credit runs out. OpenAI bills you for what you use."
              : "OpenAI bills you directly for what you use."}
          </p>
          {form}
        </>
      ) : (
        <>
          {state?.detail ? (
            <p key={state.detail} className={`key-status ${state.tone === "error" ? "error" : "note"}`} role={state.tone === "error" ? "alert" : "status"}>
              {state.detail}
            </p>
          ) : (
            <p>OpenAI bills you directly for what you use. The key is encrypted and stays on this Mac.</p>
          )}
          {confirmRemove ? (
            <div className="key-remove-confirm" role="alert">
              <p>
                Remove the saved key from this Mac? Questions, quizzes and diagrams stay off until
                you add a key again, unless free credit pays for them.
              </p>
              <div className="access-actions">
                <button type="button" className="key-remove-confirm-button" disabled={busy} onClick={() => void remove()}>
                  {running === "remove" ? "Removing…" : "Remove key"}
                </button>
                <button type="button" className="access-button" disabled={busy} onClick={() => setConfirmRemove(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : replacing ? (
            form
          ) : (
            <div className="access-actions">
              {state?.problem === "no-credit" && (
                <button type="button" className="access-button primary" disabled={busy} onClick={addCredit}>
                  Add credit at OpenAI
                </button>
              )}
              <button
                type="button"
                className={`access-button${state?.problem === "rejected" ? " primary" : ""}`}
                disabled={busy}
                onClick={() => {
                  setReplacing(true);
                  setResult(null);
                }}
              >
                Replace key
              </button>
              <button type="button" className="access-button" disabled={busy} onClick={() => void retest()}>
                Test again
              </button>
              <button type="button" className="access-button danger" disabled={busy} onClick={() => setConfirmRemove(true)}>
                Remove
              </button>
            </div>
          )}
        </>
      )}
      {result && (
        <p key={result.message} className={result.ok ? "key-status ok" : "key-status error"} role={result.ok ? "status" : "alert"}>
          {result.message}
        </p>
      )}
    </section>
  );
}
