// Draws the sheet in the website's "Take it to the mat" band: one part of the chart above it, small
// enough for one page, as the app shows it and as the app prints it. Both come from the same layout, so
// one lies exactly over the other. Run by scripts/site-sheet.mjs, never on the page itself.
import "@fontsource/manrope/latin-500.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-700.css";
import "@fontsource/dm-mono/latin-400.css";
import "@fontsource/dm-mono/latin-500.css";
import { drawMermaid, measureDiagramBoxes } from "../renderer/src/mermaid-draw";
import { ACTOR_PALETTES, type DiagramPalette, embedMermaidStateFrames, mermaidEvidenceReferences, normalizeMermaidSource, reserveMermaidPreviewSpace, withoutClips } from "../renderer/src/mermaid-svg";
import { diagramActorsInSource } from "../shared/diagram-actors";
import watermarkDark from "../../resources/brand/rolla-watermark-dark.svg?raw";
import { cssImage, mermaidPdfHtml, planDiagramPdf, svgViewBox } from "../shared/diagram-pdf";
import { flowChartAnswer } from "../shared/flow-chart-answer";
import { DOUBLE_GUARD, DOUBLE_GUARD_SHEET, pictureOf } from "./double-guard";

const screenStyles = (ground: string) => `
  html, body { background: ${ground} }
  .page-head { visibility: hidden }
  .page::before { background-image: ${cssImage(watermarkDark)} }
  ${Object.entries(ACTOR_PALETTES.screen).map(([actor, color]) => `.edgeLabel[data-rolla-actor="${actor}"] .label, .edgeLabel[data-rolla-actor="${actor}"] .label * { color: ${color}; fill: ${color} }`).join("\n")}`;

/** The page as HTML in each palette. `stills` are the pictures as data: URLs, by where the page keeps them; `ground` is what the app draws charts on. */
async function drawSheet(stills: Record<string, string>, ground: string): Promise<Record<DiagramPalette, string>> {
  const { text, citations } = flowChartAnswer({ ...DOUBLE_GUARD, charts: [DOUBLE_GUARD_SHEET] });
  const source = normalizeMermaidSource(text.match(/```mermaid\n([\s\S]*?)\n```/)![1]);
  const references = mermaidEvidenceReferences(source, new Map(citations.flatMap((citation) => (citation.id ? [[citation.id, citation] as const] : []))));
  const pictures = new Map(references.map(({ citation }) => [citation.id!, { frameUrl: stills[pictureOf(citation.videoId, citation.startMs)!] }]));
  const draw = async (palette: DiagramPalette) =>
    withoutClips(embedMermaidStateFrames(await drawMermaid(`sheet-${palette}`, reserveMermaidPreviewSpace(source), diagramActorsInSource(source), palette), references, pictures));

  const print = await draw("print");
  const paper = svgViewBox(print)!;
  const boxes = measureDiagramBoxes(print);
  const plan = planDiagramPdf(paper, boxes);
  if (plan.layout !== "single" || plan.orientation !== "portrait") throw new Error(`The sheet has to be one upright page, not ${plan.pages.length} ${plan.orientation}. Take a position off DOUBLE_GUARD_SHEET.`);
  // The screen's drawing is put on the print's page, whatever is drawn around it on either.
  const screen = (await draw("screen")).replace(/(<svg\b[^>]*\bviewBox=")[^"]*/i, `$1${paper.x} ${paper.y} ${paper.width} ${paper.height}`);
  const { title } = DOUBLE_GUARD_SHEET;
  return { print: mermaidPdfHtml(title, print, boxes), screen: mermaidPdfHtml(title, screen, boxes).replace("</style>", () => `${screenStyles(ground)}</style>`) };
}

Object.assign(window, { drawSheet });
