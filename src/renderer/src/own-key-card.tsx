// "Your own API key" in the AI access dialog. One field takes a key from any supported provider:
// its shape says which provider it is for, so it is saved and tested in the right place. Each saved
// key gets a row of its own, to test again or remove.
import { useState, type ReactElement } from "react";
import { AlertTriangle, CircleCheck, KeyRound } from "lucide-react";
import type { ApiKeyCheck, ApiKeyStatus } from "../../shared/api-key";
import {
  checkKeyFormat,
  providerLabel,
  SUPPORTED_PROVIDERS,
  type ApiProvider,
  type ProviderId,
} from "../../shared/api-key-format";
import { errorText } from "./feedback";
import { LoadingRegion, Skeleton } from "./feedback-ui";

const failedCheck = (error: unknown): ApiKeyCheck => ({ ok: false, problem: "error", message: errorText(error), missingModels: [] });

/** The main process's calls for one provider's key. */
const SETTINGS: Record<ProviderId, {
  save: (value: string) => Promise<ApiKeyCheck>;
  check: (value?: string) => Promise<ApiKeyCheck>;
  remove: () => Promise<ApiKeyStatus>;
}> = {
  openai: {
    save: (value) => window.rolla.settings.saveApiKey(value),
    check: (value) => window.rolla.settings.checkApiKey(value),
    remove: () => window.rolla.settings.removeApiKey(),
  },
  anthropic: {
    save: (value) => window.rolla.settings.saveAnthropicKey(value),
    check: (value) => window.rolla.settings.checkAnthropicKey(value),
    remove: () => window.rolla.settings.removeAnthropicKey(),
  },
};

/** What a saved key's last check found, in a few words. */
function savedState(status: ApiKeyStatus): { ok: boolean; text: string } {
  if (status.state === "checking") return { ok: true, text: "Checking…" };
  if (status.state === "missing") return { ok: false, text: "Not saved" };
  return status.check.ok || status.check.problem === "models"
    ? { ok: true, text: "Working" }
    : { ok: false, text: status.check.message };
}

export function OwnKeyCard({
  statuses,
  onSaved,
}: {
  /** What the main process knows about each provider's saved key; null until it has answered. */
  statuses: Record<ProviderId, ApiKeyStatus | null>;
  /** A key was saved and works. */
  onSaved: () => void;
}): ReactElement {
  const [value, setValue] = useState("");
  // What is running now: saving or testing the typed key, or testing or removing a saved one.
  const [running, setRunning] = useState<"save" | "test" | `retest:${ProviderId}` | `remove:${ProviderId}` | null>(null);
  const busy = running !== null;
  // The last save or test, and which provider it was for.
  const [result, setResult] = useState<{ provider: ApiProvider; check: ApiKeyCheck } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<ProviderId | null>(null);
  // The shape of the key being typed, checked as it is typed and never sent anywhere.
  const format = checkKeyFormat(value);
  // A key Rolla does not recognize is tried as an OpenAI key: OpenAI may have a new format.
  const target: ApiProvider | null =
    format.state === "valid" ? format.provider : format.state === "unrecognized" ? SUPPORTED_PROVIDERS[0] : null;
  const saved = SUPPORTED_PROVIDERS.filter((provider) => {
    const status = statuses[provider.id];
    return status !== null && status.state !== "missing";
  });
  // Until the main process has said which keys are saved, a placeholder row holds their place.
  const statusesPending = SUPPORTED_PROVIDERS.some((provider) => statuses[provider.id] === null);

  const run = async (provider: ApiProvider, kind: NonNullable<typeof running>, action: () => Promise<ApiKeyCheck>) => {
    setRunning(kind);
    setResult(null);
    try {
      const check = await action();
      setResult({ provider, check });
      return check;
    } catch (error) {
      setResult({ provider, check: failedCheck(error) });
      return null;
    } finally {
      setRunning(null);
    }
  };
  const save = async () => {
    if (!target) return;
    // The key is checked first, and one the provider refuses is not saved.
    const check = await run(target, "save", () => SETTINGS[target.id].save(value));
    if (!check) return;
    if (check.problem !== "rejected" && check.problem !== "missing" && check.problem !== "format") setValue("");
    if (check.ok) onSaved();
  };
  const remove = async (provider: ApiProvider) => {
    setRunning(`remove:${provider.id}`);
    try {
      await SETTINGS[provider.id].remove();
      setConfirmRemove(null);
      setResult(null);
    } catch (error) {
      setResult({ provider, check: failedCheck(error) });
    } finally {
      setRunning(null);
    }
  };

  return (
    <section className="access-option" aria-labelledby="key-card-title">
      <h3 id="key-card-title">
        <KeyRound /> Your own API key
        {saved.length > 0 && <span className="access-tag">In use</span>}
      </h3>
      <p>Pay the AI company directly for what you use. Paste a key from either; Rolla tells which it is.</p>
      <ul className="provider-list">
        {SUPPORTED_PROVIDERS.map((provider) => (
          <li key={provider.id}>
            <span className="provider-chip">{providerLabel(provider)}</span>
            <span>
              For {provider.covers}. Get a key at <span className="provider-page">{provider.keysPage}</span>
            </span>
          </li>
        ))}
      </ul>
      {statusesPending && saved.length === 0 && (
        <LoadingRegion label="Checking saved keys" className="saved-keys">
          <span className="saved-key-skeleton">
            <Skeleton width={130} height={12} />
            <Skeleton width={60} height={12} />
          </span>
        </LoadingRegion>
      )}
      {saved.length > 0 && (
        <ul className="saved-keys" aria-label="Saved keys">
          {saved.map((provider) => {
            const state = savedState(statuses[provider.id]!);
            return (
              <li key={provider.id}>
                {confirmRemove === provider.id ? (
                  <div className="key-remove-confirm" role="alert">
                    <p>
                      Remove the saved {provider.name} key from this Mac?{" "}
                      {provider.id === "openai"
                        ? "Quizzes and diagrams, and chat with OpenAI models, stay off until you add a key again, unless free credit pays for them."
                        : "Claude models stay off until you add a key again, unless free credit pays for them."}
                    </p>
                    <div className="key-actions">
                      <button className="key-remove-confirm-button" disabled={busy} onClick={() => void remove(provider)}>
                        {running === `remove:${provider.id}` ? "Removing…" : "Remove key"}
                      </button>
                      <button className="key-test" disabled={busy} onClick={() => setConfirmRemove(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <span className="saved-key-name">{providerLabel(provider)} key saved</span>
                    {/* Keyed by what it says, so a changed state fades in rather than swapping. */}
                    <span key={state.text} className={`saved-key-state ${state.ok ? "ok" : "error"}`}>{state.text}</span>
                    <span className="saved-key-actions">
                      <button
                        className="key-remove"
                        disabled={busy}
                        onClick={() => void run(provider, `retest:${provider.id}`, () => SETTINGS[provider.id].check())}
                      >
                        {running === `retest:${provider.id}` ? "Testing…" : "Test again"}
                      </button>
                      <button className="key-remove" disabled={busy} onClick={() => setConfirmRemove(provider.id)}>
                        Remove
                      </button>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <input
        type="password"
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setResult(null);
        }}
        placeholder={saved.length ? "Paste a key to add or replace one" : "Paste your API key"}
        aria-label="API key"
        aria-invalid={format.state === "invalid"}
        aria-describedby="key-format"
      />
      {format.state !== "empty" && (
        <p key={format.state} id="key-format" className={`key-format ${format.state}`} role="status">
          {format.state === "valid" ? <CircleCheck size={14} /> : <AlertTriangle size={14} />}
          <span>
            {format.message}
            {format.state === "valid" && statuses[format.provider.id]?.state !== "missing" && statuses[format.provider.id]
              ? `. It replaces the ${format.provider.name} key saved now.`
              : ""}
          </span>
        </p>
      )}
      <div className="key-actions">
        <button className="new" disabled={!target || busy} onClick={() => void save()}>
          {running === "save" ? "Saving…" : "Save key"}
        </button>
        <button
          className="key-test"
          disabled={!target || busy}
          onClick={() => target && void run(target, "test", () => SETTINGS[target.id].check(value))}
        >
          {running === "test" ? "Checking…" : "Test key"}
        </button>
      </div>
      {result && (
        <p
          key={`${result.provider.id}:${result.check.message}`}
          className={result.check.ok ? "key-status ok" : "key-status error"}
          role={result.check.ok ? "status" : "alert"}
        >
          {result.check.message}
        </p>
      )}
    </section>
  );
}
