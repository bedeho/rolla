// The last step of Get started, asking a first question: whether it was ever done, or skipped.
import { useEffect, useState } from "react";

export type FirstQuestion = "asked" | "skipped" | null;

// Kept, so that deleting every conversation, or skipping the step, never brings it back.
const KEY = "rolla-first-question";
function read(): FirstQuestion {
  try {
    const saved = window.localStorage.getItem(KEY);
    return saved === "asked" || saved === "skipped" ? saved : null;
  } catch { return null; }
}
function save(state: "asked" | "skipped"): void {
  try { window.localStorage.setItem(KEY, state); } catch { /* Only a preference. */ }
}

/** Undefined until it is known, for someone who has neither asked nor skipped as far as this window remembers. */
export function useFirstQuestion(): [FirstQuestion | undefined, skip: () => void] {
  const [state, setState] = useState<FirstQuestion | undefined>(() => read() ?? undefined);
  useEffect(() => {
    if (state === "asked") return;
    const asked = () => { save("asked"); setState("asked"); };
    let current = true;
    window.rolla.sessions.anyAsked().then(
      (any) => { if (current) { if (any) asked(); else setState((known) => known ?? null); } },
      // Not worth a notice: the step only stays away.
      (error: unknown) => console.warn("Couldn’t look up whether a question was asked", error),
    );
    // Asked anywhere: in Conversations, or beside a video.
    const stop = window.rolla.sessions.onEvent((event) => { if (event.type !== "error") asked(); });
    return () => { current = false; stop(); };
  }, [state === "asked"]);
  return [state, () => { save("skipped"); setState("skipped"); }];
}
