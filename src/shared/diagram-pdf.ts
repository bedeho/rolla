// Lays a drawn Mermaid diagram out on A4 pages for a PDF that prints without anything running off
// the paper, and that can be read once printed:
// - A diagram that stays legible on one page is scaled onto it.
// - A bigger one is printed at a legible size, cut into bands along its main direction (like lines
//   of text), each trimmed to the part with something in it. Breaks fall in the gaps between boxes,
//   so no box or label is cut in two.
// - The bands are packed several to a page where they fit, in reading order, and labelled 1a, 1b, …
// - Several pages start with an overview that shows where each piece sits, and every page names
//   the pages it continues from and on.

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
// A page is never cut shorter than this share of the space it has, so a run of boxes that leaves
// no gap does not produce slivers of pages.
const MIN_PAGE_FILL = 0.35;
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

/**
 * Where to break one axis into pieces of at most `span`: as late in each piece as possible, but in
 * a gap between boxes (`blocked` are the boxes' extents along this axis). Only a box longer than a
 * whole piece forces a break through it.
 */
export function pageBreaks(start: number, length: number, span: number, blocked: Array<[number, number]>): Array<[number, number]> {
  const end = start + length;
  const inBox = (at: number) => blocked.some(([from, to]) => at > from - BREAK_CLEARANCE && at < to + BREAK_CLEARANCE);
  const spans: Array<[number, number]> = [];
  let from = start;
  while (end - from > span + 1e-6) {
    const limit = from + span;
    const earliest = from + span * MIN_PAGE_FILL;
    const candidates = [limit, ...blocked.map(([boxStart]) => boxStart - BREAK_CLEARANCE)]
      .filter((at) => at > earliest && at <= limit && !inBox(at));
    const at = candidates.length ? Math.max(...candidates) : limit;
    spans.push([from, at]);
    from = at;
  }
  spans.push([from, end]);
  return spans;
}

type Option = DiagramPdfPlan & { parts: number };

/**
 * Bands across the diagram's main direction (`axis` is the direction the bands follow, the way a
 * line of text follows x), each trimmed to the boxes in it and split again if still too big, then
 * packed onto pages in reading order.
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

  const pieces: DiagramBox[] = [];
  for (const [bandStart, bandEnd] of pageBreaks(alongStart, alongLength, alongRoom, boxes.map(along))) {
    const inside = boxes.filter((box) => touches(along(box), bandStart, bandEnd));
    if (boxes.length && !inside.length) continue;
    // Only the part of the band with something in it, plus a margin for the arrows around it.
    const from = inside.length ? Math.max(acrossStart, Math.min(...inside.map((box) => across(box)[0])) - CROP_MARGIN) : acrossStart;
    const to = inside.length ? Math.min(acrossStart + acrossLength, Math.max(...inside.map((box) => across(box)[1])) + CROP_MARGIN) : acrossStart + acrossLength;
    for (const [pieceStart, pieceEnd] of pageBreaks(from, to - from, acrossRoom, inside.map(across))) {
      if (boxes.length && !inside.some((box) => touches(across(box), pieceStart, pieceEnd))) continue;
      pieces.push(horizontal
        ? { x: bandStart, y: pieceStart, width: bandEnd - bandStart, height: pieceEnd - pieceStart }
        : { x: pieceStart, y: bandStart, width: pieceEnd - pieceStart, height: bandEnd - bandStart });
    }
  }

  // Fill each page across with as many pieces as fit, in order.
  const room = horizontal ? area.height : area.width;
  const size = (piece: DiagramBox) => (horizontal ? piece.height * scale + PART_LABEL_PX : piece.width * scale);
  const groups: DiagramBox[][] = [];
  let used = Infinity;
  for (const piece of pieces) {
    if (used + PART_GAP_PX + size(piece) > room + 0.01) {
      groups.push([piece]);
      used = size(piece);
    } else {
      groups.at(-1)!.push(piece);
      used += PART_GAP_PX + size(piece);
    }
  }
  const pages = groups.map((group, index): DiagramPdfPage => ({
    parts: group.map((piece, slot) => ({ ...piece, label: `${index + 1}${String.fromCharCode(97 + (slot % 26))}` })),
    flow: horizontal ? "column" : "row",
    continues: [
      ...(index > 0 ? [{ arrow: "from", page: index }] : []),
      ...(index < groups.length - 1 ? [{ arrow: "on", page: index + 2 }] : []),
    ],
  }));
  return { orientation, scale, layout: "bands", parts: pieces.length, pages };
}

export function planDiagramPdf(viewBox: DiagramBox, boxes: DiagramBox[] = []): DiagramPdfPlan {
  const box = { ...viewBox, width: Math.max(1, viewBox.width), height: Math.max(1, viewBox.height) };
  const options = (["portrait", "landscape"] as const).flatMap((orientation): Option[] => {
    const area = contentArea(orientation);
    const fitWidth = area.width / box.width;
    const fitHeight = area.height / box.height;
    const whole = Math.min(fitWidth, fitHeight);
    if (whole >= MIN_LEGIBLE_SCALE)
      return [{ orientation, scale: Math.min(whole, MAX_SCALE), layout: "single", parts: 1, pages: [{ parts: [{ ...box, label: "" }], flow: "column", continues: [] }] }];
    // As large as it can be while one dimension still fits a page, within the legible range.
    const scale = Math.min(MAX_SCALE, Math.max(MIN_LEGIBLE_SCALE, Math.max(fitWidth, fitHeight)));
    return [bandPlan(orientation, "x", scale, box, boxes), bandPlan(orientation, "y", scale, box, boxes)];
  });
  // Fewest pages; then the largest print; then the fewest cuts.
  const [best] = options.sort((a, b) => a.pages.length - b.pages.length || b.scale - a.scale || a.parts - b.parts);
  const { parts: _parts, ...plan } = best;
  void _parts;
  return plan;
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

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

// The app stylesheet styles some of the diagram's decorations; the PDF page has none of it, so the
// rules that matter on paper are repeated here, in print colours, and on-screen controls are left out.
const DIAGRAM_PRINT_CSS = `
.diagram-node-copy,.rolla-state-preview-play{display:none}
.rolla-state-preview-footer{fill:#fff}
.rolla-state-preview-divider{stroke:#c4ccbf;stroke-width:1}
.rolla-state-preview-border{fill:#fff;stroke:#8c9a85;stroke-width:1}
.edgeLabel[data-rolla-actor="you"] .label,.edgeLabel[data-rolla-actor="you"] .label *{color:#0b6bb0;fill:#0b6bb0}
.edgeLabel[data-rolla-actor="opponent"] .label,.edgeLabel[data-rolla-actor="opponent"] .label *{color:#c2560a;fill:#c2560a}
.edgeLabel[data-rolla-actor="both"] .label,.edgeLabel[data-rolla-actor="both"] .label *{color:#7340bd;fill:#7340bd}
.edgeLabel[data-rolla-actor="result"] .label,.edgeLabel[data-rolla-actor="result"] .label *{color:#555e6b;fill:#555e6b}`;

/**
 * The printable pages for a diagram drawn in print colours. `svg` must already carry its images as
 * data: URLs; `boxes` are its boxes and labels in viewBox units, which page breaks avoid.
 */
export function mermaidPdfHtml(title: string, svg: string, boxes: DiagramBox[] = []): string {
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
  const page = (caption: string, body: string, flow = "column") =>
    `<section class="page"><p class="caption">${caption}</p><div class="sheet ${flow}">${body}</div></section>`;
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
@page{size:A4 ${plan.orientation};margin:0}
html,body{margin:0;padding:0;background:#fff}
body{font:9pt -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#2b3328}
.page{box-sizing:border-box;width:${pageWidth}mm;height:${pageHeight - 0.5}mm;padding:${PAGE_MARGIN_MM}mm;overflow:hidden;break-after:page;display:flex;flex-direction:column}
.page:last-child{break-after:auto}
.caption{margin:0;height:${CAPTION_MM}mm;line-height:${CAPTION_MM - 2}mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sheet{flex:1;min-height:0;display:flex;align-items:flex-start;justify-content:center;gap:${PART_GAP_PX}px}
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
