// The Anthropic key in the API key dialog. It is optional: it adds Claude models to the chat's model
// picker. It is saved, tested and removed the same way as the OpenAI key above it.
import { useState, type ReactElement } from "react";
import type { ApiKeyCheck, ApiKeyStatus } from "../../shared/api-key";

const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")
    : String(error);
const failedCheck = (error: unknown): ApiKeyCheck => ({ ok: false, problem: "error", message: errorText(error), missingModels: [] });

export function AnthropicKeySection({ status }: { status: ApiKeyStatus | null }): ReactElement {
  const [value, setValue] = useState("");
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<ApiKeyCheck | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const saved = status !== null && status.state !== "missing";
  const run = async (action: () => Promise<ApiKeyCheck>) => {
    setChecking(true);
    setCheck(null);
    try {
      setCheck(await action());
    } catch (error) {
      setCheck(failedCheck(error));
    } finally {
      setChecking(false);
    }
  };
  return (
    <section className="anthropic-key" aria-label="Anthropic API key">
      <h3 className="key-heading">Anthropic API key, for Claude (optional)</h3>
      <p>
        Unlocks every Claude model in the chat&apos;s model picker; without it, free credit covers
        Claude Haiku only. With your key, Claude chats go straight to Anthropic, which bills your
        account for each answer. Quizzes and diagrams still use OpenAI. You can create a key at
        console.anthropic.com.
      </p>
      {saved && <p>A key is saved. Enter a new one to replace it.</p>}
      <input
        type="password"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="sk-ant-…"
        aria-label="Anthropic API key"
      />
      <div className="key-actions">
        <button
          className="new"
          disabled={!value.trim() || checking}
          onClick={() =>
            void run(async () => {
              // The key is checked first, and one Anthropic refuses is not saved.
              const result = await window.rolla.settings.saveAnthropicKey(value);
              if (result.problem !== "rejected" && result.problem !== "missing") setValue("");
              return result;
            })
          }
        >
          Save key
        </button>
        <button
          className="key-test"
          disabled={(!value.trim() && !saved) || checking}
          onClick={() => void run(() => window.rolla.settings.checkAnthropicKey(value))}
        >
          {checking ? "Checking…" : "Test key"}
        </button>
      </div>
      {saved &&
        (confirmRemove ? (
          <div className="key-remove-confirm" role="alert">
            <p>Remove the saved Anthropic key from this Mac? Claude models stay off until you add a key again.</p>
            <div className="key-actions">
              <button
                className="key-remove-confirm-button"
                disabled={checking}
                onClick={async () => {
                  try {
                    await window.rolla.settings.removeAnthropicKey();
                    setConfirmRemove(false);
                    setCheck(null);
                  } catch (error) {
                    setCheck(failedCheck(error));
                  }
                }}
              >
                Remove key
              </button>
              <button className="key-test" onClick={() => setConfirmRemove(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button className="key-remove" disabled={checking} onClick={() => setConfirmRemove(true)}>
            Remove saved key
          </button>
        ))}
      {check && (
        <p className={check.ok ? "key-status ok" : "key-status error"} role="status">
          {check.message}
        </p>
      )}
      {!check && status?.state === "checked" && !status.check.ok && (
        <p className="key-status error" role="status">
          {status.check.message}
        </p>
      )}
    </section>
  );
}
