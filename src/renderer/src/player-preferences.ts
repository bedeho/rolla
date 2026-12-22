import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { readPlayerPreferences, type PlayerPreferences } from "../../shared/player";
import { notifyError } from "./feedback";

/**
 * The player's speed and subtitles, shared with phones: Rolla's main process keeps them (in the
 * settings file). Loaded once, and reloaded when a phone changes them; Rolla's own changes aren't
 * sent back, so nothing goes round in a loop. Volume, mute and the like stay with this window
 * (useSetting below).
 */

/** Where this window kept them before they were shared. */
const OLD_KEYS: Record<keyof PlayerPreferences, string> = { rate: "rolla.player.rate", subtitles: "rolla.player.subtitles", subtitleSize: "rolla.player.subtitleSize" };

function oldPreferences(): Partial<PlayerPreferences> {
  const saved: Record<string, unknown> = {};
  for (const [key, storageKey] of Object.entries(OLD_KEYS)) {
    try {
      const text = localStorage.getItem(storageKey);
      if (text !== null) saved[key] = JSON.parse(text);
    } catch { /* Unreadable: the shared default stands. */ }
  }
  return saved as Partial<PlayerPreferences>;
}

// Until the shared settings arrive, what this window used before.
let preferences: PlayerPreferences = readPlayerPreferences(oldPreferences());
let loading: Promise<void> | null = null;
let listening = false;
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

function load(): void {
  if (!listening) {
    listening = true;
    window.rolla.watch.onChanged((change) => {
      if (change.what !== "preferences") return;
      window.rolla.watch.preferences().then((saved) => { preferences = saved; emit(); }, (error: unknown) => console.warn("Reloading the player settings failed", error));
    });
  }
  if (loading) return;
  // Settings kept here before they were shared go to the main process once (it keeps any it already
  // has), and are then forgotten here.
  const old = oldPreferences();
  const shared = Object.keys(old).length
    ? window.rolla.watch.importPreferences(old).then((saved) => {
      for (const key of Object.values(OLD_KEYS)) { try { localStorage.removeItem(key); } catch { /* Gone already. */ } }
      return saved;
    })
    : window.rolla.watch.preferences();
  loading = shared
    .then((saved) => { preferences = saved; emit(); })
    .catch((error: unknown) => {
      loading = null;
      notifyError("Couldn’t load the player settings", error);
    });
}

/** One of the player's shared settings, and a way to change it everywhere. */
export function usePlayerPreference<K extends keyof PlayerPreferences>(key: K): [PlayerPreferences[K], (value: PlayerPreferences[K]) => void] {
  useEffect(load, []);
  const value = useSyncExternalStore(subscribe, () => preferences[key]);
  const set = useCallback((next: PlayerPreferences[K]) => setPlayerPreference(key, next), [key]);
  return [value, set];
}

/** Changes a setting here at once, and puts it back if it can't be saved. */
export function setPlayerPreference<K extends keyof PlayerPreferences>(key: K, value: PlayerPreferences[K]): void {
  const before = preferences[key];
  if (before === value) return;
  preferences = { ...preferences, [key]: value };
  emit();
  window.rolla.watch.setPreferences({ [key]: value }).catch((error: unknown) => {
    preferences = { ...preferences, [key]: before };
    emit();
    notifyError("Couldn’t save the player setting", error);
  });
}

// Player settings saved here are shared by every open player: a change in one reaches the others.
const SETTING_EVENT = "rolla-player-setting";

/** A player setting remembered between sessions. */
export function useSetting<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(`rolla.player.${key}`);
      return saved === null ? initial : (JSON.parse(saved) as T);
    } catch { return initial; }
  });
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; value: T }>).detail;
      if (detail.key === key) setValue(detail.value);
    };
    window.addEventListener(SETTING_EVENT, listener);
    return () => window.removeEventListener(SETTING_EVENT, listener);
  }, [key]);
  const save = useCallback((next: T) => {
    setValue(next);
    try { localStorage.setItem(`rolla.player.${key}`, JSON.stringify(next)); } catch { /* Settings are a convenience. */ }
    window.dispatchEvent(new CustomEvent(SETTING_EVENT, { detail: { key, value: next } }));
  }, [key]);
  return [value, save];
}
