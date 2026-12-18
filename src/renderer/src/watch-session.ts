import type { TabState } from "../../shared/watch-tabs";
import { parseClips, parsePlace, parseTabs, type SavedClips, type SavedPlace } from "../../shared/watch-session";

/**
 * The Watch page kept between sessions in local storage: the open instructionals, the clips
 * open in each, and the last place in every instructional, which outlives closing its tab.
 */
const TABS_KEY = "rolla.watch.tabs";
const CLIPS_PREFIX = "rolla.watch.clips.";
const LAST_PREFIX = "rolla.watch.last.";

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
/** Save the clips of an instructional, and the one in front as the place to come back to. */
export function saveClips(instructionalId: string, clips: SavedPlace[], active: number): void {
  write(CLIPS_PREFIX + instructionalId, { clips, active });
  const front = clips[active];
  if (front?.videoId) write(LAST_PREFIX + instructionalId, front);
}
/** Its tab closed: forget the clips but keep the place to come back to. */
export const forgetClips = (instructionalId: string) => remove(CLIPS_PREFIX + instructionalId);
export const lastPlace = (instructionalId: string): SavedPlace | null => parsePlace(read(LAST_PREFIX + instructionalId));
