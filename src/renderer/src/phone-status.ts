// What the window knows about phone viewing, and opening its dialog from another page. The dialog
// belongs to the Phone button (phone-viewer.tsx), which listens for the event.
import { useEffect, useState } from "react";
import type { PhoneViewerStatus } from "../../shared/types";

/** The state of phone viewing, kept up to date; null until Rolla has answered. */
export function usePhoneStatus(): [PhoneViewerStatus | null, (status: PhoneViewerStatus) => void] {
  const [status, setStatus] = useState<PhoneViewerStatus | null>(null);
  useEffect(() => {
    let live = true;
    window.rolla.phone.status().then((next) => { if (live) setStatus(next); }, () => undefined);
    const stop = window.rolla.phone.onStatus(setStatus);
    return () => { live = false; stop(); };
  }, []);
  return [status, setStatus];
}

/** Looks up which stores the phone app is in, for a page about to show it. The answer comes with the status. */
export function refreshPhoneApps(): void {
  void window.rolla.phone.refreshApps().catch((error) => console.warn("Couldn’t look up the phone app", error));
}

const PAIR_PHONE = "rolla:pair-phone";

/** Opens the Phone dialog ready to pair, with phone viewing on. */
export function pairPhone(): void { window.dispatchEvent(new Event(PAIR_PHONE)); }

export function onPairPhone(listener: () => void): () => void {
  window.addEventListener(PAIR_PHONE, listener);
  return () => window.removeEventListener(PAIR_PHONE, listener);
}

// "Not now" on the phone step of Get started, kept so it doesn't come back as the step to do.
const PUT_OFF_KEY = "rolla-phone-step-put-off";
export function phoneStepPutOff(): boolean {
  try { return window.localStorage.getItem(PUT_OFF_KEY) === "yes"; } catch { return false; }
}
export function savePhoneStepPutOff(putOff: boolean): void {
  try {
    if (putOff) window.localStorage.setItem(PUT_OFF_KEY, "yes");
    else window.localStorage.removeItem(PUT_OFF_KEY);
  } catch { /* Only a preference. */ }
}
