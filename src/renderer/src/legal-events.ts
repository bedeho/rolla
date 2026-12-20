// Opening the Licence and disclaimer dialog from anywhere in the page (the sign-in form, the Feedback
// dialog) without passing callbacks down: a window event that LegalDialogHost (legal.tsx) listens for.
const OPEN_LEGAL = "rolla:open-legal";

export type LegalTab = "disclaimer" | "license";

export function openLegal(tab: LegalTab = "disclaimer"): void {
  window.dispatchEvent(new CustomEvent<LegalTab>(OPEN_LEGAL, { detail: tab }));
}

export function onOpenLegal(listener: (tab: LegalTab) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<LegalTab>).detail ?? "disclaimer");
  window.addEventListener(OPEN_LEGAL, handler);
  return () => window.removeEventListener(OPEN_LEGAL, handler);
}
