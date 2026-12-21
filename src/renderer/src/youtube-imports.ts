// How the downloads from YouTube are going, kept for the whole window: the library page lists them,
// and a problem that stops them is reported on whatever page is open.
import { useEffect, useRef, useState } from "react";
import type { UpdateStatus } from "../../shared/types";
import type { YouTubeImport } from "../../shared/youtube";
import { notifyError } from "./feedback";

export function useYouTubeImports(onShow: () => void): YouTubeImport[] {
  const [imports, setImports] = useState<YouTubeImport[]>([]);
  // What has been reported, so each problem is told once and not on every progress update.
  const told = useRef<{ stopped: string | null; failed: Map<string, number> }>({ stopped: null, failed: new Map() });
  const show = useRef(onShow);
  show.current = onShow;
  useEffect(() => {
    let changed = false;
    const receive = (next: YouTubeImport[]) => {
      setImports(next);
      const action = { label: "Show", onAction: () => show.current() };
      const stopped = next.find((item) => item.state === "stopped")?.problem ?? null;
      if (stopped && stopped.kind !== told.current.stopped) notifyError("YouTube downloads have stopped", stopped.message, action);
      told.current.stopped = stopped?.kind ?? null;
      for (const item of next) {
        const before = told.current.failed.get(item.id) ?? 0;
        if (item.failed.length > before) {
          const last = item.failed[item.failed.length - 1];
          notifyError(`Couldn’t download “${last.title}”`, last.problem.message, action);
        }
        told.current.failed.set(item.id, item.failed.length);
      }
    };
    const unsubscribe = window.rolla.youtube.onChange((next) => { changed = true; receive(next); });
    void window.rolla.youtube.imports().then(
      (first) => {
        // Problems from before are on the library page; opening Rolla doesn't announce them again.
        for (const item of first) told.current.failed.set(item.id, item.failed.length);
        if (!changed) receive(first);
      },
      (error) => notifyError("Couldn’t check the YouTube downloads", error),
    );
    return unsubscribe;
  }, []);
  return imports;
}

/**
 * The downloads as the library page shows them: one that has ended stays until the library has its
 * videos. Without that, a finished instructional would say for a moment that it has none.
 */
export function useSettledImports(imports: YouTubeImport[], reload: () => Promise<unknown>): YouTubeImport[] {
  const [shown, setShown] = useState(imports);
  const latest = useRef(imports);
  latest.current = imports;
  const ended = shown.some((item) => !imports.some((other) => other.id === item.id));
  useEffect(() => {
    if (!ended) return;
    // Whether or not it worked: the page says so itself when the library can't be read.
    const settle = () => setShown(latest.current);
    void reload().then(settle, settle);
  }, [ended]);
  useEffect(() => { if (!ended) setShown(imports); }, [imports, ended]);
  return ended ? shown.map((item) => imports.find((other) => other.id === item.id) ?? item) : imports;
}

/** The app's own update, which is what brings a newer downloader. Null when running from source. */
export function useAppUpdate(): UpdateStatus | null {
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    void window.rolla.app.status().then((status) => setUpdate(status.update));
    return window.rolla.app.onStatus((status) => setUpdate(status.update));
  }, []);
  return update;
}

/** The time now, renewed often enough for "in 4 minutes". */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}
