// Saving a flow chart as a file, told in the corner of the window from the click to the saved file,
// which then opens. A note beside the chart is easily out of view: it is often taller than the window.
import { dismissToast, errorText, notifyError, showToast, updateToast } from "./feedback";

const REVEAL_LABEL = navigator.userAgent.includes("Mac") ? "Show in Finder" : "Show in folder";
/** Long enough to look at the opened file and still find out where it is. */
const SAVED_LIFETIME_MS = 20_000;

/** Runs `save`, which gives the saved files' paths, or null when the reader cancels the save dialog, and opens them. Gives whether they were saved. */
export async function reportExport(kind: "picture" | "PDF", name: string, save: () => Promise<string | string[] | null>, retry: () => void, count = 1): Promise<boolean> {
  const several = count > 1;
  const toast = showToast("progress", `Creating ${several ? `${count} ${kind}s` : `the ${kind}`}…`, { detail: name });
  // Drawing the copy can hold the window up, so let it show the note and the spinner first.
  await new Promise((resolve) => window.setTimeout(resolve, 50));
  try {
    const saved = await save();
    if (!saved) { dismissToast(toast); return false; }
    const paths = [saved].flat();
    const [file, folder] = paths[0].split(/[\\/]/).reverse();
    updateToast(toast, "success", several ? `${count} ${kind}s saved` : `${kind === "PDF" ? kind : "Picture"} saved`, {
      detail: several ? `In ${folder}` : file,
      lifetimeMs: SAVED_LIFETIME_MS,
      actions: [{ label: REVEAL_LABEL, onAction: () => void window.rolla.diagrams.revealFile(paths[0]).catch((error: unknown) => notifyError(`Couldn’t show the ${kind}`, error)) }],
    });
    for (const path of paths) void window.rolla.diagrams.openFile(path).catch((error: unknown) => notifyError(`Couldn’t open the ${kind}`, error));
    return true;
  } catch (error) {
    updateToast(toast, "error", `Couldn’t save the ${kind}${several ? "s" : ""}`, { detail: errorText(error), actions: [{ label: "Try again", onAction: retry }] });
    return false;
  }
}
