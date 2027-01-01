// A handle being typed: whether it has the right shape, and whether anyone else has it. For the field in
// handle-field.tsx.
import { useEffect, useState } from "react";
import { cleanHandle, HANDLE_RULE, isHandle } from "../../shared/handle";

/** How long typing has to rest before the server is asked. */
const ASK_AFTER_MS = 300;

export interface TypedHandle {
  value: string;
  /** Typing also takes back what went wrong with the last one. */
  type: (value: string) => void;
  handle: string;
  /** Nothing says it can't be had. */
  usable: boolean;
  note: { tone: "dim" | "ok" | "bad"; text: string };
  /** Why it couldn't be saved. */
  fail: (error: string) => void;
}

/** current: the handle they have now. */
export function useHandle(current = ""): TypedHandle {
  const [value, setValue] = useState(current);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<{ handle: string; free: boolean } | null>(null);
  const handle = cleanHandle(value);
  const asked = isHandle(handle) && handle !== current;
  useEffect(() => {
    if (!asked) return;
    let live = true;
    const timer = window.setTimeout(() => {
      window.rolla.settings.handleFree(handle).then(
        (free) => { if (live) setAnswer({ handle, free }); },
        // Saving it asks again, and then says what is wrong.
        (cause: unknown) => console.warn("Couldn’t look up whether a handle is free", cause),
      );
    }, ASK_AFTER_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [handle, asked]);
  const free = asked && answer?.handle === handle ? answer.free : null;
  return {
    value,
    type: (next) => { setValue(next); setError(""); },
    handle,
    usable: asked && free !== false && !error,
    note: error
      ? { tone: "bad", text: error }
      : free === false
        ? { tone: "bad", text: `@${handle} is taken. Try another.` }
        : free
          ? { tone: "ok", text: `@${handle} is available` }
          : { tone: "dim", text: HANDLE_RULE },
    fail: setError,
  };
}
