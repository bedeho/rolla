// Lays a drawn chart out as one picture to paste somewhere else: all of the chart as it looks in the
// app, under a header with its title, the instructional it came from, and Rolla's logo and address.
import lockupDark from "../../resources/brand/rolla-lockup-dark.svg?raw";
import watermarkChart from "../../resources/brand/rolla-watermark-chart.svg?raw";
import { escapeHtml } from "./escape-html";
import { WEBSITE_NAME } from "./app-config";

const PADDING = 28;
const HEADER = 84;
const WATERMARK_WIDTH = Number(watermarkChart.match(/width="(\d+)"/)![1]);
/** A small chart still gets room for its title beside the logo. */
const MIN_WIDTH = 720;
/** Wider than this, the header grows with the picture: it is seen shrunk to fit a screen, and has to be read then. */
const HEADER_FITS = 1_400;
/** Sharp on a high-density screen, unless the chart is so large that the picture would be refused where it is pasted. */
const SHARPNESS = 2;
const MAX_SIDE = 8_000;

/** An SVG file's text as a CSS image. */
const cssImage = (svg: string): string => `url("data:image/svg+xml,${encodeURIComponent(svg.trim())}")`;

type DiagramBox = { x: number; y: number; width: number; height: number };

export function svgViewBox(svg: string): DiagramBox | null {
  const root = svg.match(/<svg\b[^>]*>/i)?.[0];
  const values = root?.match(/\bviewBox\s*=\s*"([^"]+)"/i)?.[1].trim().split(/[\s,]+/).map(Number);
  if (!values || values.length !== 4 || !values.every(Number.isFinite) || values[2] <= 0 || values[3] <= 0) return null;
  const [x, y, width, height] = values;
  return { x, y, width, height };
}

export type ChartPicture = { html: string; width: number; height: number; /** Picture pixels per CSS pixel. */ scale: number };

/** "From The Double Guard Pull System by Tommi Pulkkanen", for the instructionals a chart was made from. */
export function chartCredit(titles: string[]): string {
  const [first, second, ...more] = [...new Set(titles.map((title) => title.trim()).filter(Boolean))];
  if (!first) return "";
  if (!second) return `From ${first}`;
  return more.length ? `From ${first}, ${second} and ${more.length} more` : `From ${first} and ${second}`;
}

// The app stylesheet colours the names of who moves, and shows controls the picture has no use for.
const PICTURE_CSS = `
.diagram-node-copy,.rolla-state-play,.rolla-way-in{display:none}
.edgeLabel[data-rolla-actor="you"] .label,.edgeLabel[data-rolla-actor="you"] .label *{color:#4db8ff;fill:#4db8ff}
.edgeLabel[data-rolla-actor="opponent"] .label,.edgeLabel[data-rolla-actor="opponent"] .label *{color:#ff9a4d;fill:#ff9a4d}
.edgeLabel[data-rolla-actor="both"] .label,.edgeLabel[data-rolla-actor="both"] .label *{color:#c69bff;fill:#c69bff}
.edgeLabel[data-rolla-actor="result"] .label,.edgeLabel[data-rolla-actor="result"] .label *{color:#c3cbd6;fill:#c3cbd6}`;

/** The page the picture is taken of. `svg` is the chart in screen colours, with its key under it and its images as data: URLs. */
export function chartPicture(title: string, svg: string, credit = "", fonts = ""): ChartPicture {
  const box: DiagramBox | null = svgViewBox(svg);
  if (!box) throw new Error("The chart has no size to lay out.");
  const width = Math.ceil(Math.max(MIN_WIDTH, box.width + 2 * PADDING));
  const grown = Math.max(1, width / HEADER_FITS);
  const height = Math.ceil(HEADER * grown + box.height + 2 * PADDING);
  const rootTag = svg.match(/<svg\b[^>]*>/i)![0];
  const sized = rootTag
    .replace(/\s(?:width|height|style)\s*=\s*"[^"]*"/gi, "")
    .replace(/^<svg\b/i, `<svg width="${box.width}" height="${box.height}"`);
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"><title>${escapeHtml(title)}</title><style>
${fonts}
html,body{margin:0;padding:0;background:#435246;overflow:hidden}
/* The watermark grows with the header, so it is there when a large chart is seen whole. */
main{background:${cssImage(watermarkChart)} 0 0/${Math.round(WATERMARK_WIDTH * grown)}px auto round repeat}
body{width:${width}px;height:${height}px;font:500 14px/1.4 Manrope,system-ui,sans-serif;color:#eff1ed}
header{zoom:${grown.toFixed(3)};box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:32px;height:${HEADER}px;padding:0 ${PADDING}px;border-bottom:1px solid #5f7362;background:#556858}
.words{min-width:0}
.words p{margin:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.title{font-size:20px;font-weight:700}
.credit{color:#e0e7dc;font-size:13px}
.brand{flex:none;display:flex;align-items:center;gap:16px;color:#e0e7dc;font-size:14px;font-weight:600}
.brand svg{display:block;width:auto;height:34px}
main{display:flex;justify-content:center;padding:${PADDING}px}
main>svg{display:block;flex:none}
${PICTURE_CSS}
</style></head><body><header><div class="words"><p class="title">${escapeHtml(title)}</p>${credit ? `<p class="credit">${escapeHtml(credit)}</p>` : ""}</div><div class="brand">${escapeHtml(WEBSITE_NAME)}${lockupDark.trim()}</div></header><main>${svg.replace(rootTag, () => sized)}</main></body></html>`;
  return { html, width, height, scale: Math.min(SHARPNESS, MAX_SIDE / Math.max(width, height)) };
}
