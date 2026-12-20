// "Your own API key" in the AI access dialog: paste an OpenAI key, test it, save it, or test again
// and remove the one saved now.
import { useState, type ReactElement } from "react";
import { AlertTriangle, CircleCheck, KeyRound } from "lucide-react";
import type { ApiKeyCheck, ApiKeyStatus } from "../../shared/api-key";
import { checkKeyFormat, OPENAI_KEYS_PAGE } from "../../shared/api-key-format";
import { errorText } from "./feedback";
import { LoadingRegion, Skeleton } from "./feedback-ui";

const failedCheck = (error: unknown): ApiKeyCheck => ({ ok: false, problem: "error", message: errorText(error), missingModels: [] });

/** What the saved key's last check found, in a few words. */
function savedState(status: ApiKeyStatus): { ok: boolean; text: string } {
  if (status.state === "checking") return { ok: true, text: "Checking…" };
  if (status.state === "missing") return { ok: false, text: "Not saved" };
  return status.check.ok || status.check.problem === "models"
    ? { ok: true, text: "Working" }
    : { ok: false, text: status.check.message };
}

export function OwnKeyCard({
  status,
  onSaved,
}: {
  /** What the main process knows about the saved key; null until it has answered. */
  status: ApiKeyStatus | null;
  /** A key was saved and works. */
  onSaved: () => void;
}): ReactElement {
  const settings = window.rolla.settings;
  const [value, setValue] = useState("");
  // What is running now: saving or testing the typed key, or testing or removing the saved one.
  const [running, setRunning] = useState<"save" | "test" | "retest" | "remove" | null>(null);
  const busy = running !== null;
  // The last save or test.
  const [result, setResult] = useState<ApiKeyCheck | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // The shape of the key being typed, checked as it is typed and never sent anywhere.
  const format = checkKeyFormat(value);
  // A key Rolla does not recognize is tried anyway: OpenAI may have a new format.
  const sendable = format.state === "valid" || format.state === "unrecognized";
  const saved = status !== null && status.state !== "missing";

  const run = async (kind: NonNullable<typeof running>, action: () => Promise<ApiKeyCheck>) => {
    setRunning(kind);
    setResult(null);
    try {
      const check = await action();
      setResult(check);
      return check;
    } catch (error) {
      setResult(failedCheck(error));
      return null;
    } finally {
      setRunning(null);
    }
  };
  const save = async () => {
    if (!sendable) return;
    // The key is checked first, and one OpenAI refuses is not saved.
    const check = await run("save", () => settings.saveApiKey(value));
    if (!check) return;
    if (check.problem !== "rejected" && check.problem !== "missing" && check.problem !== "format") setValue("");
    if (check.ok) onSaved();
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

  return (
    <section className="access-option" aria-labelledby="key-card-title">
      <h3 id="key-card-title">
        <KeyRound /> Your own API key
        {saved && <span className="access-tag">In use</span>}
      </h3>
      <p>
        Pay OpenAI directly for what you use, for chat, quizzes and diagrams. Get a key at{" "}
        <span className="provider-page">{OPENAI_KEYS_PAGE}</span>
      </p>
      {status === null && (
        <LoadingRegion label="Checking the saved key" className="saved-keys">
          <span className="saved-key-skeleton">
            <Skeleton width={130} height={12} />
            <Skeleton width={60} height={12} />
          </span>
        </LoadingRegion>
      )}
      {saved && (
        <ul className="saved-keys" aria-label="Saved key">
          <li>
            {confirmRemove ? (
              <div className="key-remove-confirm" role="alert">
                <p>
                  Remove the saved OpenAI key from this Mac? Questions, quizzes and diagrams stay off
                  until you add a key again, unless free credit pays for them.
                </p>
                <div className="key-actions">
                  <button className="key-remove-confirm-button" disabled={busy} onClick={() => void remove()}>
                    {running === "remove" ? "Removing…" : "Remove key"}
                  </button>
                  <button className="key-test" disabled={busy} onClick={() => setConfirmRemove(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <SavedKeyRow
                status={status}
                busy={busy}
                retesting={running === "retest"}
                onRetest={() => void run("retest", () => settings.checkApiKey())}
                onRemove={() => setConfirmRemove(true)}
              />
            )}
          </li>
        </ul>
      )}
      <input
        type="password"
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setResult(null);
        }}
        placeholder={saved ? "Paste a key to replace the saved one" : "Paste your OpenAI API key"}
        aria-label="API key"
        aria-invalid={format.state === "invalid"}
        aria-describedby="key-format"
      />
      {format.state !== "empty" && (
        <p key={format.state} id="key-format" className={`key-format ${format.state}`} role="status">
          {format.state === "valid" ? <CircleCheck size={14} /> : <AlertTriangle size={14} />}
          <span>
            {format.message}
            {format.state === "valid" && saved ? ". It replaces the key saved now." : ""}
          </span>
        </p>
      )}
      <div className="key-actions">
        <button className="new" disabled={!sendable || busy} onClick={() => void save()}>
          {running === "save" ? "Saving…" : "Save key"}
        </button>
        <button className="key-test" disabled={!sendable || busy} onClick={() => void run("test", () => settings.checkApiKey(value))}>
          {running === "test" ? "Checking…" : "Test key"}
        </button>
      </div>
      {result && (
        <p key={result.message} className={result.ok ? "key-status ok" : "key-status error"} role={result.ok ? "status" : "alert"}>
          {result.message}
        </p>
      )}
    </section>
  );
}

function SavedKeyRow({
  status,
  busy,
  retesting,
  onRetest,
  onRemove,
}: {
  status: ApiKeyStatus;
  busy: boolean;
  retesting: boolean;
  onRetest: () => void;
  onRemove: () => void;
}): ReactElement {
  const state = savedState(status);
  return (
    <>
      <span className="saved-key-name">OpenAI key saved</span>
      {/* Keyed by what it says, so a changed state fades in rather than swapping. */}
      <span key={state.text} className={`saved-key-state ${state.ok ? "ok" : "error"}`}>{state.text}</span>
      <span className="saved-key-actions">
        <button className="key-remove" disabled={busy} onClick={onRetest}>
          {retesting ? "Testing…" : "Test again"}
        </button>
        <button className="key-remove" disabled={busy} onClick={onRemove}>
          Remove
        </button>
      </span>
    </>
  );
}
