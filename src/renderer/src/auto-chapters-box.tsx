// The box for chapters where instructionals are added (src/shared/auto-chapters.ts has the rules and the
// wording). It is one setting, kept as it is clicked: the main process reads it when something is added.
import { useEffect, useState, type ReactElement } from "react";
import { autoChapterNote, type AutoChapterChoice } from "../../shared/auto-chapters";
import { notifyError } from "./feedback";
import "./auto-chapters-box.css";

export function AutoChaptersBox({ adding = 1 }: {
  /** How many instructionals are about to be added. */
  adding?: number;
}): ReactElement | null {
  const [choice, setChoice] = useState<AutoChapterChoice | null>(null);
  useEffect(() => {
    let live = true;
    window.rolla.chapters.autoChoice().then(
      (now) => { if (live) setChoice(now); },
      (error: unknown) => console.warn("Checking whether chapters can be made failed", error),
    );
    return () => { live = false; };
  }, []);
  if (!choice?.offered) return null;
  const set = (on: boolean) => {
    setChoice({ ...choice, on });
    window.rolla.chapters.setAuto(on).catch((error: unknown) => {
      setChoice(choice);
      notifyError("Couldn’t save that", error);
    });
  };
  return (
    <label className="auto-chapters">
      <input type="checkbox" checked={choice.on} onChange={(event) => set(event.target.checked)} />
      <span>
        <strong>Generate chapters for long videos</strong>
        <small>{autoChapterNote(choice.payer, adding)}</small>
      </span>
    </label>
  );
}
