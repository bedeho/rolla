// The ways a chart leaves the app: as a picture to paste, and as pages to print (print/).
import { type ReactElement, useState } from "react";
import { Copy, LoaderCircle, Printer } from "lucide-react";
import type { ShownChart } from "../../../shared/agent-chart";
import { notifyError, usePresence } from "../feedback";
import { type OnShow, PrintDialog } from "./print/print-dialog";
import { SceneCopy, type SceneParts } from "./scene";

export function ExportButtons({ name, onShow, shown, parts, loading }: { /** The chart's. */ name: string; onShow: OnShow; shown: ShownChart; parts: SceneParts | null; /** Its pictures are not all there yet. */ loading: boolean }): ReactElement {
  const [printing, setPrinting] = useState(false);
  const printer = usePresence(printing);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyPicture = async () => {
    setCopying(true);
    try {
      const { renderToStaticMarkup } = await import("react-dom/server");
      await window.rolla.diagrams.copyPicture(onShow.title, renderToStaticMarkup(<SceneCopy {...parts!} palette="screen" />), Object.values(shown.videos).map((video) => video.id));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch (reason) { notifyError("Couldn’t copy the picture", reason); }
    setCopying(false);
  };
  return <>
    <button type="button" onClick={() => void copyPicture()} disabled={!parts || copying || loading} aria-busy={copying || undefined} title="Copy what is shown as a picture, to paste in a message or a post">
      {copying ? <LoaderCircle className="spin" /> : <Copy />} {copying ? "Copying…" : copied ? "Copied" : "Copy picture"}
    </button>
    <button type="button" onClick={() => setPrinting(true)} disabled={!parts || !shown.chart.states.length} aria-haspopup="dialog" title="Save what is shown as PDFs that print on A4"><Printer /> Print</button>
    {printer.mounted && <PrintDialog name={name} shown={shown} onShow={onShow} presence={printer.state} onClose={() => setPrinting(false)} />}
  </>;
}
