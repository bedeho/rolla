import { useEffect, useState } from "react";
import type { PersonalLibrary } from "../../shared/types";
import { notifyError } from "./feedback";
import { useWatched } from "./watch-progress";

// Kept between visits, so the Home view is there at once when the page opens again.
let latest: PersonalLibrary | null = null;
let reading = 0;

/**
 * What was watched lately and what is like it; null until first read. Read again while the page is
 * in view and something it depends on changes: what was watched, here or on a phone, or `library`
 * (the instructionals and their labels).
 */
export function usePersonalLibrary(visible: boolean, ...library: unknown[]): PersonalLibrary | null {
  const [personal, setPersonal] = useState(latest);
  // Changes made on a phone, counted.
  const [moved, setMoved] = useState(0);
  const watched = useWatched();
  useEffect(() => window.rolla.watch.onChanged((change) => {
    if (change.what === "place" || change.what === "watch") setMoved((count) => count + 1);
  }), []);
  useEffect(() => {
    if (!visible) return;
    const run = ++reading;
    // Several of these change together; read once for all of them.
    const timer = window.setTimeout(() => {
      window.rolla.watch.personal().then(
        (next) => { if (run === reading) { latest = next; setPersonal(next); } },
        (error: unknown) => {
          if (run !== reading) return;
          // The page lists the whole library instead.
          if (!latest) setPersonal({ watched: [], suggested: [] });
          notifyError("Couldn’t load what you watched lately", error);
        },
      );
    }, latest ? 120 : 0);
    return () => window.clearTimeout(timer);
  }, [visible, watched, moved, ...library]);
  return personal;
}
