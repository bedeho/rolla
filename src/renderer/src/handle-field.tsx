// The field where a handle is typed, which says as it is typed whether it can be had. Used to sign up
// (sign-up-dialog.tsx) and to change it later (rolla-account.tsx).
import { useId, type ReactElement } from "react";
import { CircleCheck } from "lucide-react";
import type { TypedHandle } from "./use-handle";

export function HandleField({ typed }: { typed: TypedHandle }): ReactElement {
  const id = useId();
  const { value, type, note } = typed;
  const bad = note.tone === "bad";
  return (
    <div className="account-field">
      <label htmlFor={id}>Handle</label>
      <div className={`account-input${bad ? " bad" : ""}`}>
        <span aria-hidden="true">@</span>
        <input
          id={id}
          value={value}
          onChange={(event) => type(event.target.value)}
          aria-invalid={bad || undefined}
          aria-describedby={`${id}-note`}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={21}
          autoFocus
        />
      </div>
      <p id={`${id}-note`} className={`account-note ${note.tone}`} role="status">
        {note.tone === "ok" && <CircleCheck size={15} aria-hidden="true" />}
        <span>{note.text}</span>
      </p>
    </div>
  );
}
