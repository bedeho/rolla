// Shared helpers for loading, failure and change: toasts for background failures, a loader
// hook that drops stale answers, and enter/exit timing. The matching components are in
// feedback-ui.tsx and the styles in feedback.css. Hooks live here, in a .ts file, so editing
// the components keeps React state through Fast Refresh.
import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";
import { ipcErrorMessage } from "./ui-helpers";

/** A readable message from anything thrown, including errors passed back from the main process. */
export const errorText = (error: unknown): string => {
  const text = typeof error === "string" ? error : ipcErrorMessage(error);
  return text.trim() || "Something went wrong.";
};

/* ---------- Toasts ---------- */

/** "progress" stays, with a spinner, until updateToast says how the work ended. "phone" stays until it is closed: a phone signed in. */
export type ToastTone = "error" | "success" | "info" | "progress" | "phone";
/** The tones whose toasts go away by themselves. */
type PassingTone = Exclude<ToastTone, "progress" | "phone">;
export type ToastAction = { label: string; onAction: () => void };
type ToastOptions = { detail?: string; actions?: ToastAction[]; lifetimeMs?: number; /** The person closed it, having read it. */ onClose?: () => void };
export type Toast = {
  id: number;
  tone: ToastTone;
  title: string;
  detail?: string;
  /** How many times the same toast was raised while it was showing. */
  count: number;
  actions?: ToastAction[];
  /** How long it shows, when not as long as others of its tone. */
  lifetimeMs?: number;
  onClose?: () => void;
  leaving?: boolean;
};

const TOAST_LIFETIME_MS: Record<PassingTone, number> = { error: 8000, success: 3500, info: 5000 };
const TOAST_EXIT_MS = 200;
const MAX_TOASTS = 4;
let toasts: Toast[] = [];
let nextToastId = 1;
const toastListeners = new Set<() => void>();
export const toastTimers = new Map<number, number>();
const emitToasts = () => toastListeners.forEach((listener) => listener());

export const scheduleDismiss = ({ id, tone, lifetimeMs }: Pick<Toast, "id" | "tone" | "lifetimeMs">) => {
  window.clearTimeout(toastTimers.get(id));
  if (tone === "progress" || tone === "phone") return;
  toastTimers.set(id, window.setTimeout(() => dismissToast(id), lifetimeMs ?? TOAST_LIFETIME_MS[tone]));
};

export function dismissToast(id: number): void {
  window.clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  if (!toasts.some((toast) => toast.id === id && !toast.leaving)) return;
  toasts = toasts.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast));
  emitToasts();
  window.setTimeout(() => {
    toasts = toasts.filter((toast) => toast.id !== id);
    emitToasts();
  }, TOAST_EXIT_MS);
}

/** Shows a short note in the corner. The same note raised again while showing is counted, not repeated. */
export function showToast(tone: ToastTone, title: string, options: ToastOptions = {}): number {
  // Two pieces of work under way are two notes, even when they read the same.
  const same = toasts.find((toast) => tone !== "progress" && !toast.leaving && toast.tone === tone && toast.title === title && toast.detail === options.detail);
  if (same) {
    toasts = toasts.map((toast) => (toast.id === same.id ? { ...toast, count: toast.count + 1 } : toast));
    scheduleDismiss(same);
    emitToasts();
    return same.id;
  }
  const id = nextToastId++;
  toasts = [...toasts, { id, tone, title, count: 1, ...options }];
  const visible = toasts.filter((toast) => !toast.leaving);
  // A notice that waits to be read stays, and another makes room.
  if (visible.length > MAX_TOASTS) dismissToast((visible.find((toast) => toast.tone !== "phone") ?? visible[0]).id);
  scheduleDismiss({ id, tone, lifetimeMs: options.lifetimeMs });
  emitToasts();
  return id;
}

/** Turns a toast into another, in its place: how the work it reported ended. Shows a new one if it was dismissed. */
export function updateToast(id: number, tone: ToastTone, title: string, options: ToastOptions = {}): void {
  if (!toasts.some((toast) => toast.id === id && !toast.leaving)) {
    showToast(tone, title, options);
    return;
  }
  toasts = toasts.map((toast) => (toast.id === id ? { id, tone, title, count: 1, ...options } : toast));
  scheduleDismiss({ id, tone, lifetimeMs: options.lifetimeMs });
  emitToasts();
}

/** For a background step or a click with no place of its own to show a failure. */
export const notifyError = (title: string, error?: unknown, action?: ToastAction): number =>
  showToast("error", title, { detail: error === undefined ? undefined : errorText(error), actions: action && [action] });

export const subscribeToasts = (listener: () => void) => {
  toastListeners.add(listener);
  return () => toastListeners.delete(listener);
};

/** The toasts showing now, for the Toaster. */
export const currentToasts = (): Toast[] => toasts;

/**
 * Catches promises nobody handled, so a failed call is reported instead of failing silently.
 * Media interruptions (a play() cut short by a pause or a new source) are expected and skipped.
 */
export function useUnhandledRejectionToasts(): void {
  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      if (reason instanceof DOMException && ["AbortError", "NotAllowedError"].includes(reason.name)) return;
      if (reason instanceof Error && reason.name === "AbortError") return;
      console.error("Unhandled rejection", reason);
      notifyError("Something didn’t finish", reason);
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);
}

/* ---------- Data loading ---------- */

export type Resource<T> = {
  data: T | undefined;
  error: unknown;
  /** True on the first load and on reloads; data from before stays while a reload runs. */
  loading: boolean;
  reload: () => Promise<void>;
  setData: (update: T | ((current: T | undefined) => T)) => void;
};

/**
 * Loads something once its inputs are known, and again when they change. Answers that arrive after
 * the inputs moved on are dropped, so a slow lookup never overwrites a newer one.
 */
export function useResource<T>(load: () => Promise<T>, deps: DependencyList, options: { enabled?: boolean } = {}): Resource<T> {
  const enabled = options.enabled ?? true;
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(enabled);
  const generation = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const run = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const value = await loadRef.current();
      if (current === generation.current) setDataState(() => value);
    } catch (caught) {
      if (current === generation.current) setError(caught);
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (!enabled) {
      generation.current += 1;
      setLoading(false);
      return;
    }
    setDataState(undefined);
    void run();
    return () => {
      generation.current += 1;
    };
  }, [enabled, ...deps]);
  const setData = useCallback((update: T | ((current: T | undefined) => T)) => {
    setDataState((current) => (typeof update === "function" ? (update as (value: T | undefined) => T)(current) : update));
  }, []);
  return { data, error, loading, reload: run, setData };
}

/** Turns true only after `flag` has stayed true for `delay` ms, so quick work shows no spinner. */
export function useDelayedFlag(flag: boolean, delay = 150): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!flag) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [flag, delay]);
  return shown;
}

/* ---------- Enter and exit ---------- */

export type PresenceState = "entering" | "entered" | "exiting";

/**
 * Keeps something mounted while it animates out. Render it while `mounted`, and give it the
 * `data-presence={state}` attribute: feedback.css animates `entering` and `exiting`.
 */
export function usePresence(open: boolean, exitMs = 180): { mounted: boolean; state: PresenceState } {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<PresenceState>(open ? "entering" : "exiting");
  useEffect(() => {
    if (open) {
      setMounted(true);
      setState("entering");
      const timer = window.setTimeout(() => setState("entered"), 260);
      return () => window.clearTimeout(timer);
    }
    setState("exiting");
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs]);
  return { mounted, state };
}

/**
 * Keeps showing the last value while something closes, so a panel that animates out still has
 * its content instead of going blank for the length of the animation.
 */
export function useLastDefined<T>(value: T | null | undefined): T | null | undefined {
  const last = useRef(value);
  if (value !== null && value !== undefined) last.current = value;
  return value ?? last.current;
}
