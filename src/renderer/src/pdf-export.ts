// Saving a diagram as a PDF, told in the corner of the window from the click to the saved file. A
// note beside the diagram is easily out of view: a chart is often taller than the window.
import { dismissToast, errorText, notifyError, showToast, updateToast } from "./feedback";

const REVEAL_LABEL = navigator.userAgent.includes("Mac") ? "Show in Finder" : "Show in folder";
/** Long enough to look at the chart again and still reach for the file. */
const SAVED_LIFETIME_MS = 20_000;

/** Runs `save`, which gives the saved file's path, or null when the reader cancels the save dialog. */
export async function reportPdfExport(name: string, save: () => Promise<string | null>, retry: () => void): Promise<void> {
  const toast = showToast("progress", "Creating the PDF…", { detail: name });
  // Drawing the print copy can hold the window up, so let it show the note and the spinner first.
  await new Promise((resolve) => window.setTimeout(resolve, 50));
  try {
    const path = await save();
    if (!path) return dismissToast(toast);
    updateToast(toast, "success", "PDF saved", {
      detail: path.split(/[\\/]/).pop(),
      lifetimeMs: SAVED_LIFETIME_MS,
      actions: [
        { label: "Open", onAction: () => void window.rolla.diagrams.openPdf(path).catch((error: unknown) => notifyError("Couldn’t open the PDF", error)) },
        { label: REVEAL_LABEL, onAction: () => void window.rolla.diagrams.revealPdf(path).catch((error: unknown) => notifyError("Couldn’t show the PDF", error)) },
      ],
    });
  } catch (error) {
    updateToast(toast, "error", "Couldn’t save the PDF", { detail: errorText(error), actions: [{ label: "Try again", onAction: retry }] });
  }
}
