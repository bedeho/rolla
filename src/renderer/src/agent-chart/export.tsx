// The ways a chart leaves the app: as a picture to paste, and as a PDF.
import { type ReactElement, useState } from "react";
import { Copy, FileDown, LoaderCircle } from "lucide-react";
import type { ShownChart } from "../../../shared/agent-chart";
import { notifyError } from "../feedback";
import { reportPdfExport } from "../pdf-export";
import type { Palette } from "./colours";
import { boxesOf } from "./layout";
import { SceneCopy, type SceneParts } from "./scene";

export function ExportButtons({ title, parts, loading, videos }: { title: string; parts: SceneParts | null; /** Its pictures are not all there yet. */ loading: boolean; videos: ShownChart["videos"] }): ReactElement {
  const [exporting, setExporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const videoIds = Object.values(videos).map((video) => video.id);
  const copy = async (palette: Palette): Promise<string> => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    return renderToStaticMarkup(<SceneCopy {...parts!} palette={palette} />);
  };
  const exportPdf = async () => {
    setExporting(true);
    await reportPdfExport(title, async () => window.rolla.diagrams.exportMermaidPdf(title, await copy("print"), boxesOf(parts!.placed, parts!.graph), videoIds), () => void exportPdf());
    setExporting(false);
  };
  const copyPicture = async () => {
    setCopying(true);
    try {
      await window.rolla.diagrams.copyPicture(title, await copy("screen"), videoIds);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch (reason) { notifyError("Couldn’t copy the picture", reason); }
    setCopying(false);
  };
  return <>
    <button type="button" onClick={() => void copyPicture()} disabled={!parts || copying || loading} aria-busy={copying || undefined} title="Copy what is shown as a picture, to paste in a message or a post">
      {copying ? <LoaderCircle className="spin" /> : <Copy />} {copying ? "Copying…" : copied ? "Copied" : "Copy picture"}
    </button>
    <button type="button" onClick={() => void exportPdf()} disabled={!parts || exporting || loading} aria-busy={exporting || undefined} title="Save what is shown as a PDF that prints on A4">
      {exporting ? <LoaderCircle className="spin" /> : <FileDown />} {exporting ? "Creating…" : "PDF"}
    </button>
  </>;
}
