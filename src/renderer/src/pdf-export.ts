// Saving a diagram as a PDF, told in the corner of the window from the click to the saved file. A
// note beside the diagram is easily out of view: a chart is often taller than the window.
import { dismissToast, errorText, notifyError, showToast, updateToast } from "./feedback";

const REVEAL_LABEL = navigator.userAgent.includes("Mac") ? "Show in Finder" : "Show in folder";
/** Long enough to look at the chart again and still reach for the file. */
const SAVED_LIFETIME_MS = 20_000;

/** Runs `save`, which gives the saved files' paths, or null when the reader cancels the save dialog. Gives whether they were saved. */
export async function reportPdfExport(name: string, save: () => Promise<string | string[] | null>, retry: () => void, count = 1): Promise<boolean> {
  const several = count > 1;
  const toast = showToast("progress", several ? `Creating ${count} PDFs…` : "Creating the PDF…", { detail: name });
  // Drawing the print copy can hold the window up, so let it show the note and the spinner first.
  await new Promise((resolve) => window.setTimeout(resolve, 50));
  try {
    const saved = await save();
    if (!saved) { dismissToast(toast); return false; }
    const [path] = [saved].flat();
    const [file, folder] = path.split(/[\\/]/).reverse();
    updateToast(toast, "success", several ? `${count} PDFs saved` : "PDF saved", {
      detail: several ? `In ${folder}` : file,
      lifetimeMs: SAVED_LIFETIME_MS,
      actions: [
        // With more than one there is no telling which is meant.
        ...(several ? [] : [{ label: "Open", onAction: () => void window.rolla.diagrams.openPdf(path).catch((error: unknown) => notifyError("Couldn’t open the PDF", error)) }]),
        { label: REVEAL_LABEL, onAction: () => void window.rolla.diagrams.revealPdf(path).catch((error: unknown) => notifyError("Couldn’t show the PDF", error)) },
      ],
    });
    return true;
  } catch (error) {
    updateToast(toast, "error", several ? "Couldn’t save the PDFs" : "Couldn’t save the PDF", { detail: errorText(error), actions: [{ label: "Try again", onAction: retry }] });
    return false;
  }
}
