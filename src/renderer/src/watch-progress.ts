import { useEffect, useSyncExternalStore } from "react";
import type { ChapterMark } from "../../shared/types";
import { addWatchRange, type WatchRange } from "../../shared/watch-ranges";
import { notifyError } from "./feedback";

/**
 * How much of each video has been watched, shared by the player that records it and the
 * Instructionals page that shows it. Loaded once, then kept up to date as the player reports,
 * and reloaded when a phone changes it (see listen below).
 */
let watched: Record<string, number> = {};
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };

function load(): Promise<void> {
  listen();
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
  // Shown at once, where the rest of the video's stretches are known: a volume that just ended is judged by it.
  if (ranges[videoId]) { ranges = { ...ranges, [videoId]: addWatchRange(ranges[videoId], Math.round(startMs), Math.round(endMs)) }; emit(); }
  void window.rolla.watch.record(videoId, startMs, endMs)
    .then(({ total, ranges: next }) => {
      recordFailing = false;
      watched = { ...watched, [videoId]: total };
      ranges = { ...ranges, [videoId]: next };
      emit();
    })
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
    const nextRanges = { ...ranges };
    for (const id of videoIds) { delete next[id]; delete nextRanges[id]; }
    watched = next;
    ranges = nextRanges;
    // Chapters marked viewed by hand go back to unviewed too; favourites stay.
    const videos = new Set(videoIds);
    marks = Object.fromEntries(Object.entries(marks).map(([key, mark]) => [key, videos.has(mark.videoId) ? { ...mark, viewed: null } : mark]));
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

// The watched stretches of each video and the marks on chapters, loaded an instructional at a time
// when its outline opens, and favourite instructionals, loaded once.
let ranges: Record<string, WatchRange[]> = {};
let marks: Record<string, ChapterMark> = {};
let favourites: ReadonlySet<string> = new Set();
let favouritesLoading: Promise<void> | null = null;
const loadedInstructionals = new Map<string, Promise<void>>();
/** The videos of each instructional whose outline has opened, to tell which marks a reload replaces. */
const instructionalVideos = new Map<string, readonly string[]>();

/** The key of a chapter's marks: its video and where it starts. */
export const markKey = (videoId: string, startMs: number) => `${videoId}:${Math.max(0, Math.round(startMs))}`;

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

function loadInstructional(instructionalId: string): void {
  listen();
  if (loadedInstructionals.has(instructionalId)) return;
  const loading = Promise.all([window.rolla.watch.ranges(instructionalId), window.rolla.watch.marks(instructionalId)])
    .then(([rows, list]) => {
      // Stretches recorded while these were loading are newer, so they win.
      ranges = { ...rows, ...ranges };
      const loaded = Object.fromEntries(list.map((mark) => [markKey(mark.videoId, mark.startMs), mark]));
      marks = { ...loaded, ...marks };
      emit();
    })
    .catch((error: unknown) => {
      loadedInstructionals.delete(instructionalId);
      notifyError("Couldn’t load which chapters you’ve viewed", error);
    });
  loadedInstructionals.set(instructionalId, loading);
}

/** The watched stretches by video id and the chapter marks by markKey, for one instructional's outline. */
export function useChapterProgress(instructionalId: string, videoIds: readonly string[]): { ranges: Record<string, WatchRange[]>; marks: Record<string, ChapterMark> } {
  const videoKey = videoIds.join("\n");
  useEffect(() => { instructionalVideos.set(instructionalId, videoKey ? videoKey.split("\n") : []); }, [instructionalId, videoKey]);
  useEffect(() => { loadInstructional(instructionalId); }, [instructionalId]);
  const currentRanges = useSyncExternalStore(subscribe, () => ranges);
  const currentMarks = useSyncExternalStore(subscribe, () => marks);
  return { ranges: currentRanges, marks: currentMarks };
}

/** The same as they are this moment, for deciding what follows when something ends. */
export const chapterProgressNow = () => ({ ranges, marks });

/** Change a chapter's marks. The outline shows the change at once and puts it back if it can't be saved. */
export function setChapterMark(videoId: string, startMs: number, patch: { favourite?: boolean; viewed?: boolean | null }): void {
  const key = markKey(videoId, startMs);
  const before = marks[key];
  const next: ChapterMark = { videoId, startMs: Math.max(0, Math.round(startMs)), favourite: before?.favourite ?? false, viewed: before?.viewed ?? null, ...patch };
  marks = { ...marks, [key]: next };
  emit();
  void window.rolla.watch.setMark(videoId, startMs, patch).catch((error: unknown) => {
    marks = { ...marks };
    if (before) marks[key] = before; else delete marks[key];
    emit();
    notifyError(patch.favourite === undefined ? "Couldn’t change whether the chapter is viewed" : "Couldn’t change the favourite", error);
  });
}

function loadFavourites(): void {
  listen();
  favouritesLoading ??= window.rolla.watch.favourites()
    .then((ids) => { favourites = new Set([...ids, ...favourites]); emit(); })
    .catch((error: unknown) => {
      favouritesLoading = null;
      notifyError("Couldn’t load your favourite instructionals", error);
    });
}

/** The ids of the favourite instructionals. */
export function useFavouriteInstructionals(): ReadonlySet<string> {
  useEffect(loadFavourites, []);
  return useSyncExternalStore(subscribe, () => favourites);
}

/** Make an instructional a favourite, or stop it being one. */
export function setInstructionalFavourite(instructionalId: string, favourite: boolean): void {
  const change = (on: boolean) => {
    const next = new Set(favourites);
    if (on) next.add(instructionalId); else next.delete(instructionalId);
    favourites = next;
    emit();
  };
  change(favourite);
  void window.rolla.watch.setFavourite(instructionalId, favourite).catch((error: unknown) => {
    change(!favourite);
    notifyError("Couldn’t change the favourite", error);
  });
}

// ---------- Changes made on a phone ----------
//
// Rolla's main process says when a phone changed what was watched, a chapter's marks or the
// favourites; what this window changes itself is already shown here, so it isn't sent back. Each
// change reloads only what was loaded already, and reloads only read, so nothing goes round in a loop.

let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  window.rolla.watch.onChanged((change) => {
    if (change.what === "watch" || change.what === "library") reloadWatched();
    if (change.what === "watch" || change.what === "marks") reloadInstructionals(change.instructionalId);
    if (change.what === "favourites" || change.what === "library") reloadFavourites();
  });
}

const reloadFailed = (error: unknown) => console.warn("Reloading what you’ve watched failed", error);

function reloadWatched(): void {
  if (!loading) return;
  window.rolla.watch.watched().then((rows) => { watched = rows; emit(); }, reloadFailed);
}

function reloadFavourites(): void {
  if (!favouritesLoading) return;
  window.rolla.watch.favourites().then((ids) => { favourites = new Set(ids); emit(); }, reloadFailed);
}

/** Reloads the stretches and marks of an instructional, or of every one loaded. Its videos' entries are replaced, so marks taken off on a phone go here too. */
function reloadInstructionals(instructionalId: string | undefined): void {
  const ids = instructionalId ? (loadedInstructionals.has(instructionalId) ? [instructionalId] : []) : [...loadedInstructionals.keys()];
  for (const id of ids) {
    Promise.all([window.rolla.watch.ranges(id), window.rolla.watch.marks(id)]).then(([rows, list]) => {
      const videos = new Set([...(instructionalVideos.get(id) ?? []), ...Object.keys(rows), ...list.map((mark) => mark.videoId)]);
      ranges = { ...Object.fromEntries(Object.entries(ranges).filter(([videoId]) => !videos.has(videoId))), ...rows };
      marks = {
        ...Object.fromEntries(Object.entries(marks).filter(([, mark]) => !videos.has(mark.videoId))),
        ...Object.fromEntries(list.map((mark) => [markKey(mark.videoId, mark.startMs), mark])),
      };
      emit();
    }, reloadFailed);
  }
}
