// Lays a drawn Mermaid diagram out on A4 pages for a PDF that prints without anything running off
// the paper, and that can be read once printed:
// - A diagram that stays legible on one page is scaled onto it.
// - A bigger one is printed at a legible size, cut into bands along its main direction (like lines
//   of text), each trimmed to the part with something in it. Breaks fall in the gaps between boxes:
//   the breaks are chosen together, and the print made a little smaller if need be, so that a box or
//   label is cut in two only when every layout tried would cut one.
// - The bands are packed several to a page where they fit, in reading order, and labelled 1a, 1b, …
// - Several pages start with an overview that shows where each piece sits, and every page names
//   the pages it continues from and on.
// - Every page carries Rolla's logo and address, beside its caption: printed pages get separated.
//   Behind the drawing the logo is repeated as a watermark, too faint to get in the way of reading.

import lockupLight from "../../resources/brand/rolla-lockup-light.svg?raw";
import watermarkLight from "../../resources/brand/rolla-watermark-light.svg?raw";

/** Where a chart that has left the app says it came from. */
export const ROLLA_ADDRESS = "rolla.one";

/** An SVG file's text as a CSS image. */
export const cssImage = (svg: string): string => `url("data:image/svg+xml,${encodeURIComponent(svg.trim())}")`;

export type DiagramBox = { x: number; y: number; width: number; height: number };
/** One piece of the diagram on a page, in the diagram's viewBox units. */
export type DiagramPdfPart = DiagramBox & { label: string };
export type DiagramPdfPage = {
  parts: DiagramPdfPart[];
  /** "column" stacks the parts top to bottom, "row" sets them side by side. */
  flow: "column" | "row";
  /** Page numbers this page continues from and on, with the direction to look in. */
  continues: Array<{ arrow: string; page: number }>;
};
export type DiagramPdfPlan = {
  orientation: "portrait" | "landscape";
  /** CSS pixels on paper per diagram unit. */
  scale: number;
  layout: "single" | "bands";
  pages: DiagramPdfPage[];
};

const MM_PER_PX = 25.4 / 96;
const PAGE_MARGIN_MM = 10;
const CAPTION_MM = 7;
// Mermaid sets its labels at 16px; below about 0.55 of that they print smaller than 6.5pt.
export const MIN_LEGIBLE_SCALE = 0.55;
// A small diagram is printed at its screen size rather than blown up to fill the page.
const MAX_SCALE = 1;
// Clear space kept between a page break and the nearest box, in diagram units.
const BREAK_CLEARANCE = 6;
// Where the only gaps within reach would leave a piece shorter than this share of the space it has,
// breaking through a box is weighed too, so a run of boxes that leaves no gap still gets printed.
const MIN_PAGE_FILL = 0.35;
// How much smaller the print is made at each try for a layout that cuts no box.
const SCALE_STEP = 0.95;
// Room kept around the boxes when a band is trimmed to them, for the arrows that leave them.
const CROP_MARGIN = 24;
// Pieces: the label above each piece, and the space between pieces, in CSS pixels.
const PART_LABEL_PX = 15;
const PART_GAP_PX = 18;

function contentArea(orientation: DiagramPdfPlan["orientation"]): { width: number; height: number } {
  const [pageWidth, pageHeight] = orientation === "portrait" ? [210, 297] : [297, 210];
  return {
    width: (pageWidth - 2 * PAGE_MARGIN_MM) / MM_PER_PX,
    height: (pageHeight - 2 * PAGE_MARGIN_MM - CAPTION_MM) / MM_PER_PX,
  };
}

/** How many of the sorted `values` are less than `limit`. */
function countBelow(values: number[], limit: number): number {
  let [low, high] = [0, values.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The best way to break one axis into pieces of at most `span`, given the boxes' extents along it
 * (`blocked`). `add` puts the piece between two breaks onto a layout, with the number of boxes the
 * break after it cuts, and `compare` says which of two layouts is better; of two equals, the one
 * that breaks later is kept. Taking the latest gap each time is not enough: where a band ends
 * decides which boxes are in it, and so whether it can be broken across without cutting one.
 */
export function bestBreaks<Layout>(
  start: number,
  length: number,
  span: number,
  blocked: Array<[number, number]>,
  empty: Layout,
  add: (layout: Layout, from: number, to: number, cuts: number) => Layout,
  compare: (a: Layout, b: Layout) => number,
): Layout {
  const end = start + length;
  const starts = blocked.map(([from]) => from).sort((a, b) => a - b);
  const ends = blocked.map(([, to]) => -to).sort((a, b) => a - b);
  // Boxes with `at` inside them, or less than `margin` from them.
  const within = (at: number, margin: number) => countBelow(starts, at + margin) + countBelow(ends, margin - at) - blocked.length;
  // Just before a box or just after one: a break anywhere else does no better than one of these.
  const breaks = [...new Set(blocked.flatMap(([from, to]) => [from - BREAK_CLEARANCE, to + BREAK_CLEARANCE]))]
    .filter((at) => at > start && at < end)
    .sort((a, b) => a - b)
    .map((at) => ({ at, cuts: within(at, 0), clear: !within(at, BREAK_CLEARANCE) }));
  const gaps = breaks.filter(({ clear }) => clear);

  // The best layout up to each break reached so far. They are taken from the start on, so a layout
  // is final by the time it is built upon.
  const best = new Map([[start, empty]]);
  const waiting = [start];
  let whole: Layout | undefined;
  while (waiting.length) {
    const from = waiting.splice(waiting.indexOf(Math.min(...waiting)), 1)[0];
    const layout = best.get(from)!;
    const limit = from + span;
    const last = limit >= end - 1e-6;
    if (last) {
      const finished = add(layout, from, end, 0);
      if (!whole || compare(finished, whole) <= 0) whole = finished;
    }
    const reachable = ({ at }: { at: number }) => at > from && at <= limit;
    const filled = ({ at }: { at: number }) => at > from + span * MIN_PAGE_FILL;
    const next = gaps.filter(reachable);
    if (!last && !next.some(filled)) {
      // The latest break, and every earlier one that cuts fewer boxes than all those after it.
      const through = breaks.filter((item) => !item.clear && reachable(item) && filled(item)).reverse();
      let fewest = Infinity;
      for (const item of through.length ? through : [{ at: limit, cuts: within(limit, 0), clear: false }]) {
        if (item.cuts >= fewest) continue;
        fewest = item.cuts;
        next.push(item);
      }
    }
    for (const { at, cuts } of next) {
      const longer = add(layout, from, at, cuts);
      const known = best.get(at);
      if (!known) waiting.push(at);
      if (!known || compare(longer, known) <= 0) best.set(at, longer);
    }
  }
  return whole!;
}

/** Pieces laid out so far. Each leads back to the one before it, down to an empty layout. */
type Layout = {
  /** Boxes that the breaks run through. */
  cuts: number;
  /** Strips left out between two pieces, with nothing in them but the arrows that cross. */
  skips: number;
  pages: number;
  parts: number;
  /** How much of the last page is taken, in CSS pixels. */
  used: number;
  piece: DiagramBox | null;
  before: Layout | null;
};
const NOTHING_LAID_OUT: Layout = { cuts: 0, skips: 0, pages: 0, parts: 0, used: Infinity, piece: null, before: null };
type Faults = { cuts: number; skips: number };
// A box cut in two is worst. A strip left out is as bad as another page: an arrow that crosses it
// cannot be followed from one piece to the next.
const compareFaults = (a: Faults, aPages: number, b: Faults, bPages: number) =>
  a.cuts - b.cuts || aPages + a.skips - (bPages + b.skips) || a.skips - b.skips;
const compareLayouts = (a: Layout, b: Layout) => compareFaults(a, a.pages, b, b.pages) || a.parts - b.parts || a.used - b.used;

type Option = { plan: DiagramPdfPlan; cuts: number; skips: number; parts: number };

/**
 * Bands across the diagram's main direction (`axis` is the direction the bands follow, the way a
 * line of text follows x), each trimmed to the boxes in it and split again if still too big. Each
 * page is filled across with as many pieces as fit, in reading order.
 */
function bandPlan(orientation: DiagramPdfPlan["orientation"], axis: "x" | "y", scale: number, viewBox: DiagramBox, boxes: DiagramBox[]): Option {
  const area = contentArea(orientation);
  const horizontal = axis === "x";
  // Each piece carries a label above it: across the page for horizontal bands (they stack), along
  // it for vertical ones (they sit side by side).
  const alongRoom = (horizontal ? area.width : area.height - PART_LABEL_PX) / scale;
  const acrossRoom = (horizontal ? area.height - PART_LABEL_PX : area.width) / scale;
  const along = (box: DiagramBox): [number, number] => horizontal ? [box.x, box.x + box.width] : [box.y, box.y + box.height];
  const across = (box: DiagramBox): [number, number] => horizontal ? [box.y, box.y + box.height] : [box.x, box.x + box.width];
  const [alongStart, alongLength] = horizontal ? [viewBox.x, viewBox.width] : [viewBox.y, viewBox.height];
  const [acrossStart, acrossLength] = horizontal ? [viewBox.y, viewBox.height] : [viewBox.x, viewBox.width];
  const touches = ([from, to]: [number, number], start: number, end: number) => from < end && to > start;

  const room = horizontal ? area.height : area.width;
  const place = (layout: Layout, piece: DiagramBox): Layout => {
    const size = horizontal ? piece.height * scale + PART_LABEL_PX : piece.width * scale;
    const fits = layout.used + PART_GAP_PX + size <= room + 0.01;
    return {
      cuts: layout.cuts,
      skips: layout.skips,
      pages: layout.pages + (fits ? 0 : 1),
      parts: layout.parts + 1,
      used: fits ? layout.used + PART_GAP_PX + size : size,
      piece,
      before: layout,
    };
  };
  const skip = (layout: Layout, between: boolean): Layout => (between ? { ...layout, skips: layout.skips + 1 } : layout);
  const addBand = (before: Layout, bandStart: number, bandEnd: number, bandCuts: number): Layout => {
    const layout = { ...before, cuts: before.cuts + bandCuts };
    const inside = boxes.filter((box) => touches(along(box), bandStart, bandEnd)).map(across);
    if (boxes.length && !inside.length) return skip(layout, bandStart > alongStart && bandEnd < alongStart + alongLength);
    // Only the part of the band with something in it, plus a margin for the arrows around it.
    const from = inside.length ? Math.max(acrossStart, Math.min(...inside.map(([boxStart]) => boxStart)) - CROP_MARGIN) : acrossStart;
    const to = inside.length ? Math.min(acrossStart + acrossLength, Math.max(...inside.map(([, boxEnd]) => boxEnd)) + CROP_MARGIN) : acrossStart + acrossLength;
    return bestBreaks(from, to - from, acrossRoom, inside, layout, (so, pieceStart, pieceEnd, cuts) => {
      const next = { ...so, cuts: so.cuts + cuts };
      if (boxes.length && !inside.some((extent) => touches(extent, pieceStart, pieceEnd))) return skip(next, pieceStart > from && pieceEnd < to);
      return place(next, horizontal
        ? { x: bandStart, y: pieceStart, width: bandEnd - bandStart, height: pieceEnd - pieceStart }
        : { x: pieceStart, y: bandStart, width: pieceEnd - pieceStart, height: bandEnd - bandStart });
    }, compareLayouts);
  };
  const laidOut = bestBreaks(alongStart, alongLength, alongRoom, boxes.map(along), NOTHING_LAID_OUT, addBand, compareLayouts);

  const groups: DiagramBox[][] = Array.from({ length: laidOut.pages }, () => []);
  for (let layout: Layout | null = laidOut; layout?.piece; layout = layout.before) groups[layout.pages - 1].unshift(layout.piece);
  const pages = groups.map((group, index): DiagramPdfPage => ({
    parts: group.map((piece, slot) => ({ ...piece, label: `${index + 1}${String.fromCharCode(97 + (slot % 26))}` })),
    flow: horizontal ? "column" : "row",
    continues: [
      ...(index > 0 ? [{ arrow: "from", page: index }] : []),
      ...(index < groups.length - 1 ? [{ arrow: "on", page: index + 2 }] : []),
    ],
  }));
  return { plan: { orientation, scale, layout: "bands", pages }, cuts: laidOut.cuts, skips: laidOut.skips, parts: laidOut.parts };
}

export function planDiagramPdf(viewBox: DiagramBox, boxes: DiagramBox[] = []): DiagramPdfPlan {
  const box = { ...viewBox, width: Math.max(1, viewBox.width), height: Math.max(1, viewBox.height) };
  const fits = (["portrait", "landscape"] as const).map((orientation) => {
    const area = contentArea(orientation);
    return { orientation, width: area.width / box.width, height: area.height / box.height };
  });
  const fitsWhole = ({ width, height }: (typeof fits)[number]) => Math.min(width, height) >= MIN_LEGIBLE_SCALE;
  const options = fits.flatMap((fit): Option[] => {
    const { orientation } = fit;
    if (fitsWhole(fit))
      return [{
        plan: { orientation, scale: Math.min(fit.width, fit.height, MAX_SCALE), layout: "single", pages: [{ parts: [{ ...box, label: "" }], flow: "column", continues: [] }] },
        cuts: 0, skips: 0, parts: 1,
      }];
    // As large as it can be while one dimension still fits a page, within the legible range.
    const largest = Math.min(MAX_SCALE, Math.max(MIN_LEGIBLE_SCALE, fit.width, fit.height));
    return (["x", "y"] as const).flatMap((axis) => {
      const tries: Option[] = [];
      let scale = largest;
      while (true) {
        const option = bandPlan(orientation, axis, scale, box, boxes);
        tries.push(option);
        // More fits between two breaks in a smaller print, which can save a box from being cut. A
        // diagram that fits a page whole has no need of it.
        if (!option.cuts || scale <= MIN_LEGIBLE_SCALE || fits.some(fitsWhole)) return tries;
        scale = Math.max(MIN_LEGIBLE_SCALE, scale * SCALE_STEP);
      }
    });
  });
  // Fewest boxes cut; then the fewest pages, counting strips left out; then the largest print; then the fewest pieces.
  options.sort((a, b) => compareFaults(a, a.plan.pages.length, b, b.plan.pages.length) || b.plan.scale - a.plan.scale || a.parts - b.parts);
  return options[0].plan;
}

export function svgViewBox(svg: string): DiagramBox | null {
  const root = svg.match(/<svg\b[^>]*>/i)?.[0];
  const values = root?.match(/\bviewBox\s*=\s*"([^"]+)"/i)?.[1].trim().split(/[\s,]+/).map(Number);
  if (!values || values.length !== 4 || !values.every(Number.isFinite) || values[2] <= 0 || values[3] <= 0) return null;
  const [x, y, width, height] = values;
  return { x, y, width, height };
}

/** Boxes as sent over IPC: kept only when they are plain, finite rectangles. */
export function diagramBoxes(value: unknown): DiagramBox[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 5_000).filter((box): box is DiagramBox =>
    typeof box === "object" && box !== null &&
    (["x", "y", "width", "height"] as const).every((key) => Number.isFinite((box as Record<string, unknown>)[key])) &&
    (box as DiagramBox).width >= 0 && (box as DiagramBox).height >= 0)
    .map(({ x, y, width, height }) => ({ x, y, width, height }));
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

// The app stylesheet styles some of the diagram's decorations; the PDF page has none of it, so the
// rules that matter on paper are repeated here, in print colours, and on-screen controls are left out.
const DIAGRAM_PRINT_CSS = `
.diagram-node-copy,.rolla-state-play{display:none}
.edgeLabel[data-rolla-actor="you"] .label,.edgeLabel[data-rolla-actor="you"] .label *{color:#0b6bb0;fill:#0b6bb0}
.edgeLabel[data-rolla-actor="opponent"] .label,.edgeLabel[data-rolla-actor="opponent"] .label *{color:#c2560a;fill:#c2560a}
.edgeLabel[data-rolla-actor="both"] .label,.edgeLabel[data-rolla-actor="both"] .label *{color:#7340bd;fill:#7340bd}
.edgeLabel[data-rolla-actor="result"] .label,.edgeLabel[data-rolla-actor="result"] .label *{color:#555e6b;fill:#555e6b}`;

/**
 * The printable pages for a diagram drawn in print colours. `svg` must already carry its images as
 * data: URLs; `boxes` are its boxes and labels in viewBox units, which page breaks avoid; `fonts` are
 * the @font-face rules for the fonts its labels were measured in; `credit` names the instructionals
 * the chart was made from.
 */
export function mermaidPdfHtml(title: string, svg: string, boxes: DiagramBox[] = [], fonts = "", credit = ""): string {
  const viewBox = svgViewBox(svg);
  if (!viewBox) throw new Error("The diagram has no size to lay out.");
  const plan = planDiagramPdf(viewBox, boxes);
  const rootTag = svg.match(/<svg\b[^>]*>/i)![0];
  // Each piece is the same drawing, with the root's size and viewBox swapped for that region.
  const bareRoot = rootTag.replace(/\s(?:width|height|viewBox|style|preserveAspectRatio)\s*=\s*"[^"]*"/gi, "");
  const drawing = (region: DiagramBox, scale: number) => svg.replace(rootTag, () => bareRoot.replace(
    /^<svg\b/i,
    `<svg width="${(region.width * scale).toFixed(2)}" height="${(region.height * scale).toFixed(2)}" viewBox="${region.x} ${region.y} ${region.width} ${region.height}" preserveAspectRatio="xMinYMin meet"`,
  ));
  // The credit comes last, so it is what a caption too long for its line loses.
  const from = credit ? ` · ${escapeHtml(credit)}` : "";
  const brand = `<a class="brand" href="https://${ROLLA_ADDRESS}">${ROLLA_ADDRESS}${lockupLight.trim()}</a>`;
  const page = (caption: string, body: string, flow = "column") =>
    `<section class="page"><header class="page-head"><p class="caption">${caption}${from}</p>${brand}</header><div class="sheet ${flow}">${body}</div></section>`;
  const name = `<strong>${escapeHtml(title)}</strong>`;
  const pageCount = plan.pages.length;
  const allParts = plan.pages.flatMap((item) => item.parts);
  const html: string[] = [];

  if (plan.layout === "single") {
    html.push(page(name, drawing(plan.pages[0].parts[0], plan.scale)));
  } else {
    if (pageCount > 1) {
      // The overview: the whole diagram shrunk onto one page, with each piece outlined and
      // labelled, so the printed pages can be found and laid out in order.
      const area = contentArea(plan.orientation);
      const overviewScale = Math.min(area.width / viewBox.width, area.height / viewBox.height);
      const labelSize = Math.max(14, 13 / overviewScale);
      const outlines = allParts.map((part) =>
        `<rect x="${part.x}" y="${part.y}" width="${part.width}" height="${part.height}"/>` +
        `<text x="${part.x + part.width / 2}" y="${part.y + part.height / 2}" font-size="${labelSize.toFixed(1)}">${part.label}</text>`).join("");
      const overlay = `<svg class="overview-map" width="${(viewBox.width * overviewScale).toFixed(2)}" height="${(viewBox.height * overviewScale).toFixed(2)}" viewBox="${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}" style="--line:${(1.4 / overviewScale).toFixed(2)}px">${outlines}</svg>`;
      html.push(page(`${name} · Overview on ${pageCount} pages: each piece is labelled with its page and place (2a, 2b, …)`, `<div class="overview">${drawing(viewBox, overviewScale)}${overlay}</div>`));
    }
    plan.pages.forEach((item, index) => {
      const numbered = pageCount > 1 ? ` · Page ${index + 1} of ${pageCount}` : "";
      const order = item.parts.length > 1
        ? ` · read ${item.parts.map((part) => part.label).join(", ")} ${item.flow === "column" ? "top to bottom" : "left to right"}`
        : "";
      const continues = item.continues.length
        ? ` · continues ${item.continues.map(({ arrow, page: number }) =>
          arrow === "from" ? `from page ${number}` : arrow === "on" ? `on page ${number}` : `${arrow} page ${number}`).join(", ")}`
        : "";
      const body = item.parts.map((part) => `<div class="part"><p class="part-label">${part.label}</p>${drawing(part, plan.scale)}</div>`).join("");
      html.push(page(`${name}${numbered}${order}${continues}`, body, item.flow));
    });
  }

  const [pageWidth, pageHeight] = plan.orientation === "portrait" ? [210, 297] : [297, 210];
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"><title>${escapeHtml(title)}</title><style>
${fonts}
@page{size:A4 ${plan.orientation};margin:0}
html,body{margin:0;padding:0;background:#fff}
body{font:9pt -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#2b3328}
.page{box-sizing:border-box;width:${pageWidth}mm;height:${pageHeight - 0.5}mm;padding:${PAGE_MARGIN_MM}mm;overflow:hidden;break-after:page;display:flex;flex-direction:column}
.page:last-child{break-after:auto}
.page{position:relative}
.page::before{position:absolute;inset:${PAGE_MARGIN_MM + CAPTION_MM}mm 0 0;background:${cssImage(watermarkLight)} round repeat;content:""}
.page-head{flex:none;display:flex;justify-content:space-between;gap:8mm;height:${CAPTION_MM}mm;line-height:${CAPTION_MM - 2}mm}
.caption{flex:1;min-width:0;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand{flex:none;display:flex;align-items:center;gap:2.5mm;height:${CAPTION_MM - 2}mm;color:#51604e;font-size:8pt;font-weight:600;text-decoration:none}
.brand svg{display:block;width:auto;height:100%}
.sheet{position:relative;flex:1;min-height:0;display:flex;align-items:flex-start;justify-content:center;gap:${PART_GAP_PX}px}
.sheet.column{flex-direction:column;align-items:center;justify-content:flex-start}
.sheet.row{flex-direction:row}
.sheet svg{display:block;overflow:hidden}
.part-label{margin:0;height:${PART_LABEL_PX}px;line-height:${PART_LABEL_PX}px;font-size:8pt;font-weight:700;color:#c2560a}
.overview{position:relative}
.overview-map{position:absolute;inset:0}
.overview-map rect{fill:none;stroke:#c2560a;stroke-width:var(--line);stroke-dasharray:calc(var(--line)*4) calc(var(--line)*3)}
.overview-map text{fill:#c2560a;fill-opacity:.85;font-weight:700;text-anchor:middle;dominant-baseline:central;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
${DIAGRAM_PRINT_CSS}
</style></head><body>${html.join("")}</body></html>`;
}
