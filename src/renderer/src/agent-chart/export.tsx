// How a chart leaves the app: as a picture to share, or as pages to print. The dialog asks which.
import { type ReactElement, useState } from "react";
import { Download } from "lucide-react";
import type { ShownChart } from "../../../shared/agent-chart";
import { usePresence } from "../feedback";
import { reportExport } from "../file-export";
import { ExportDialog, type OnShow } from "./export-dialog";
import { SceneCopy, type SceneParts } from "./scene";

export function ExportButton({ name, onShow, shown, parts, loading }: { /** The chart's. */ name: string; onShow: OnShow; shown: ShownChart; parts: SceneParts | null; /** Its pictures are not all there yet. */ loading: boolean }): ReactElement {
  const [open, setOpen] = useState(false);
  const dialog = usePresence(open);
  const savePicture = (): Promise<boolean> => reportExport("picture", onShow.title, async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    return window.rolla.diagrams.savePicture(onShow.title, renderToStaticMarkup(<SceneCopy {...parts!} palette="screen" />), Object.values(shown.videos).map((video) => video.id));
  }, () => void savePicture());
  return <>
    <button type="button" onClick={() => setOpen(true)} disabled={!parts || !shown.chart.states.length} aria-haspopup="dialog" title="Save the chart as a picture to share, or as pages to print"><Download /> Export</button>
    {dialog.mounted && <ExportDialog name={name} shown={shown} onShow={onShow} onPicture={loading ? null : savePicture} presence={dialog.state} onClose={() => setOpen(false)} />}
  </>;
}
