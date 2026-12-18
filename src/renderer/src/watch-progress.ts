import { useEffect, useSyncExternalStore } from "react";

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
    .catch(() => { loading = null; });
  return loading;
}

/** Record that a stretch of a video played. */
export function recordWatched(videoId: string, startMs: number, endMs: number): void {
  if (endMs - startMs < 500) return;
  void window.rolla.watch.record(videoId, startMs, endMs)
    .then((total) => { watched = { ...watched, [videoId]: total }; emit(); })
    .catch(() => undefined);
}

/** Forget what has been watched of these videos. */
export function clearWatched(instructionalId: string, videoIds: string[]): void {
  void window.rolla.watch.clear(instructionalId).then(() => {
    const next = { ...watched };
    for (const id of videoIds) delete next[id];
    watched = next;
    emit();
  }).catch(() => undefined);
}

/** Watched milliseconds by video id. */
export function useWatched(): Record<string, number> {
  useEffect(() => { void load(); }, []);
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => watched,
  );
}
