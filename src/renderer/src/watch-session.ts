import type { TabState } from "../../shared/watch-tabs";
import type { WatchPlace } from "../../shared/types";
import { parseClips, parsePlace, parseTabs, samePlace, type LocalPlace, type SavedClips, type SavedPlace } from "../../shared/watch-session";
import { notifyError } from "./feedback";

/**
 * The Watch page kept between sessions in local storage: the open instructionals, the clips
 * open in each, and the last place in every instructional, which outlives closing its tab.
 * The last place is also shared with phones through Rolla's database (below), so watching can go
 * on from wherever it stopped; the clips are this window's own.
 */
const TABS_KEY = "rolla.watch.tabs";
const CLIPS_PREFIX = "rolla.watch.clips.";
const LAST_PREFIX = "rolla.watch.last.";
/** Set once the places kept here before they were shared have been given to the database. */
const PLACES_SHARED_KEY = "rolla.watch.placesShared";

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Saving is a convenience. */ } };
const remove = (key: string) => { try { localStorage.removeItem(key); } catch { /* Nothing to remove. */ } };

/** The instructionals open when the app last closed. Clips of instructionals no longer open are dropped. */
export function loadWatchTabs(): TabState {
  const state = parseTabs(read(TABS_KEY));
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(CLIPS_PREFIX) && !state.tabs.includes(key.slice(CLIPS_PREFIX.length))) localStorage.removeItem(key);
    }
  } catch { /* Tidying is a convenience. */ }
  return state;
}
export const saveWatchTabs = (state: TabState) => write(TABS_KEY, state);

export const loadClips = (instructionalId: string): SavedClips | null => parseClips(read(CLIPS_PREFIX + instructionalId));
/** Save the clips of an instructional and which one is in front. */
export function saveClips(instructionalId: string, clips: SavedPlace[], active: number): void {
  write(CLIPS_PREFIX + instructionalId, { clips, active });
}
/** Its tab closed: forget the clips but keep the place to come back to. */
export const forgetClips = (instructionalId: string) => remove(CLIPS_PREFIX + instructionalId);
/** Where this window last left an instructional, and when. */
export const lastPlace = (instructionalId: string): LocalPlace | null => parsePlace(read(LAST_PREFIX + instructionalId));

// ---------- The place shared with phones ----------

let sharedPlaces = new Map<string, WatchPlace>();
let sharedLoading: Promise<void> | null = null;
const placeListeners = new Set<(instructionalId: string | null) => void>();
const placeChanged = (instructionalId: string | null) => { for (const listener of placeListeners) listener(instructionalId); };
let saveFailing = false;

/** Where an instructional was left off on any device, as far as this window knows. */
export const sharedPlace = (instructionalId: string): WatchPlace | null => sharedPlaces.get(instructionalId) ?? null;

/** Called with an instructional's id when a phone moved its place, or null when every place may have changed. */
export function onSharedPlace(listener: (instructionalId: string | null) => void): () => void {
  placeListeners.add(listener);
  return () => { placeListeners.delete(listener); };
}

/** The places kept here before they were shared go to the database once; it keeps any it already has. */
async function shareLocalPlaces(): Promise<void> {
  if (read(PLACES_SHARED_KEY)) return;
  const places: Array<{ instructionalId: string; videoId: string; positionMs: number; savedAt?: number }> = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(LAST_PREFIX)) continue;
      const place = parsePlace(read(key));
      if (place?.videoId) places.push({ instructionalId: key.slice(LAST_PREFIX.length), videoId: place.videoId, positionMs: Math.round(place.positionMs), ...(place.savedAt ? { savedAt: place.savedAt } : {}) });
    }
  } catch { /* Nothing to share. */ }
  if (places.length) await window.rolla.watch.importPlaces(places);
  write(PLACES_SHARED_KEY, true);
}

/**
 * Loads the shared places once, and keeps them current as phones change them. Rolla's own changes
 * aren't sent back here: this window already knows them.
 */
export function loadSharedPlaces(): Promise<void> {
  if (sharedLoading) return sharedLoading;
  window.rolla.watch.onChanged((change) => {
    if (change.what !== "place") return;
    const id = change.instructionalId;
    const reload = id
      ? window.rolla.watch.place(id).then((place) => { if (place) sharedPlaces.set(id, place); else sharedPlaces.delete(id); })
      : window.rolla.watch.places().then((rows) => { sharedPlaces = new Map(Object.entries(rows)); });
    reload.then(() => placeChanged(id ?? null), (error: unknown) => console.warn("Reloading where you left off failed", error));
  });
  sharedLoading = shareLocalPlaces()
    .then(() => window.rolla.watch.places())
    .then((rows) => { sharedPlaces = new Map(Object.entries(rows)); placeChanged(null); })
    // Without them, this window picks up where it last left off itself.
    .catch((error: unknown) => console.warn("Loading where you left off on other devices failed", error));
  return sharedLoading;
}

/** This window left an instructional here: keep it, and share it with the phones. */
export function savePlace(instructionalId: string, place: { videoId: string; positionMs: number }): void {
  write(LAST_PREFIX + instructionalId, { ...place, savedAt: Date.now() });
  void window.rolla.watch.setPlace(instructionalId, place.videoId, place.positionMs)
    .then((saved) => {
      saveFailing = false;
      sharedPlaces.set(instructionalId, saved);
      // Date it as the database did, so it isn't later taken for a newer place from a phone.
      const local = lastPlace(instructionalId);
      if (local && samePlace(local, saved)) write(LAST_PREFIX + instructionalId, { ...local, savedAt: saved.updatedAt });
    })
    .catch((error: unknown) => {
      // Saved every few seconds while playing: say once, not all through the video.
      if (saveFailing) return;
      saveFailing = true;
      notifyError("Couldn’t share where you are with your phone", error);
    });
}

/** This window moved to a place a phone saved: keep it as this window's own, dated as the phone's. */
export function adoptSharedPlace(instructionalId: string, place: SavedPlace, shared: WatchPlace): void {
  write(LAST_PREFIX + instructionalId, { videoId: place.videoId, positionMs: Math.round(place.positionMs), savedAt: shared.updatedAt });
}
