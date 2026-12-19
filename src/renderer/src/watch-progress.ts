import { useEffect, useSyncExternalStore } from "react";
import { notifyError } from "./feedback";

/**
 * How much of each video has been watched, shared by the player that records it and the
 * Instructionals page that shows it. Loaded once, then kept up to date as the player reports.
 */
let watched: Record<string, number> = {};
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };

function load(): Promise<void> {
  loading ??= window.rolla.watch.watched()
    .then((rows) => { watched = { ...rows, ...watched }; emit(); })
    .catch((error: unknown) => {
      // Try again the next time a page asks, and say once that the bars may read 0%.
      loading = null;
      notifyError("Couldn’t load what you’ve watched", error);
    });
  return loading;
}

// Recording runs every few seconds while a video plays. When it fails, say so once and stay quiet
// until a recording goes through again, instead of raising the same note all through the video.
let recordFailing = false;

/** Record that a stretch of a video played. */
export function recordWatched(videoId: string, startMs: number, endMs: number): void {
  if (endMs - startMs < 500) return;
  void window.rolla.watch.record(videoId, startMs, endMs)
    .then((total) => { recordFailing = false; watched = { ...watched, [videoId]: total }; emit(); })
    .catch((error: unknown) => {
      if (recordFailing) return;
      recordFailing = true;
      notifyError("Couldn’t save how much you’ve watched", error);
    });
}

/** Forget what has been watched of these videos. */
export function clearWatched(instructionalId: string, videoIds: string[]): void {
  void window.rolla.watch.clear(instructionalId).then(() => {
    const next = { ...watched };
    for (const id of videoIds) delete next[id];
    watched = next;
    emit();
  }).catch((error: unknown) => notifyError("Couldn’t reset what you’ve watched", error));
}

/** Watched milliseconds by video id. */
export function useWatched(): Record<string, number> {
  useEffect(() => { void load(); }, []);
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => watched,
  );
}
