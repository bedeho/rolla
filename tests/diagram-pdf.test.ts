import { describe, expect, it } from "vitest";
import { bestBreaks, diagramBoxes, type DiagramBox, type DiagramPdfPlan, MIN_LEGIBLE_SCALE, mermaidPdfHtml, planDiagramPdf, svgViewBox } from "../src/shared/diagram-pdf";
import { WEBSITE_NAME, WEBSITE_URL } from "../src/shared/app-config";

// The printable area of an A4 page with 10 mm margins and a 7 mm caption, in CSS pixels.
const PX_PER_MM = 96 / 25.4;
const AREA = {
  portrait: { width: 190 * PX_PER_MM, height: 270 * PX_PER_MM },
  landscape: { width: 277 * PX_PER_MM, height: 183 * PX_PER_MM },
};

function expectPagesFitAndCover(viewBox: DiagramBox, boxes: DiagramBox[] = []) {
  const plan = planDiagramPdf(viewBox, boxes);
  const area = AREA[plan.orientation];
  for (const page of plan.pages) {
    const sizes = page.parts.map((part) => ({ width: part.width * plan.scale, height: part.height * plan.scale + (plan.layout === "bands" ? 15 : 0) }));
    const [along, across] = page.flow === "column" ? ["height", "width"] as const : ["width", "height"] as const;
    const used = sizes.reduce((sum, size) => sum + size[along], 0) + (sizes.length - 1) * 18;
    expect(used).toBeLessThanOrEqual(area[along] + 0.01);
    for (const size of sizes) expect(size[across]).toBeLessThanOrEqual(area[across] + 0.01);
  }
  if (!boxes.length) {
    const covered = plan.pages.flatMap((page) => page.parts).reduce((sum, part) => sum + part.width * part.height, 0);
    expect(covered).toBeCloseTo(viewBox.width * viewBox.height, 3);
  }
  return plan;
}

// Boxes in a column, 80 units tall every 120 units, as in a top-down flowchart.
const column = (count: number, x = 10, width = 300) =>
  Array.from({ length: count }, (_, index) => ({ x, y: index * 120, width, height: 80 }));

/** The boxes a plan prints in two: those that a piece shows a part of, and none shows whole. */
function cutBoxes(plan: DiagramPdfPlan, boxes: DiagramBox[]): DiagramBox[] {
  const parts = plan.pages.flatMap((page) => page.parts);
  return boxes.filter((box) => !parts.some((part) =>
    box.x >= part.x - 1e-6 && box.x + box.width <= part.x + part.width + 1e-6 && box.y >= part.y - 1e-6 && box.y + box.height <= part.y + part.height + 1e-6));
}

// The system "Double and full guard" of the chart on the website (src/site/double-guard.json), as the
// app draws it for printing with its clips on: the x, y, width and height of its cards, move labels,
// title and key.
const DOUBLE_GUARD_VIEW = { x: -6, y: -6, width: 3712, height: 1910 };
const DOUBLE_GUARD_BOXES = ([
  [2334, 549, 200, 74], [974, 347, 168, 56], [1162, 338, 200, 74], [1500, 347, 163, 56], [1796, 338, 200, 74], [1579, 751, 160, 56],
  [1301, 924, 200, 74], [314, 338, 200, 74], [754, 319, 200, 112], [1856, 742, 200, 74], [1484, 1470, 200, 74], [2076, 742, 200, 74],
  [2076, 1470, 200, 74], [2574, 1288, 200, 74], [2694, 905, 200, 112], [534, 319, 200, 112], [2852, 338, 200, 74], [2852, 742, 200, 74],
  [3148, 742, 200, 74], [1730, 1115, 175, 56], [2454, 924, 200, 74], [2076, 338, 200, 74], [3148, 338, 200, 74], [1484, 1106, 200, 74],
  [2076, 1106, 200, 74], [1541, 36, 256, 255], [2048, 855, 256, 213], [982, 480, 256, 213], [1560, 469, 256, 234], [1531, 844, 256, 234],
  [2824, 480, 256, 213], [2048, 480, 256, 213], [3120, 480, 256, 213], [1456, 1208, 256, 234], [2048, 1219, 256, 213], [1475, 1583, 256, 234],
  [8, 459, 256, 255], [3436, 1573, 256, 255], [3436, 844, 256, 234], [310, -5, 179, 26], [8, 1875, 223, 17],
] as const).map(([x, y, width, height]) => ({ x, y, width, height }));

describe("planDiagramPdf", () => {
  it("prints a small diagram on one page at its screen size", () => {
    const plan = expectPagesFitAndCover({ x: 0, y: 0, width: 400, height: 300 });
    expect(plan.layout).toBe("single");
    expect(plan.pages).toHaveLength(1);
    expect(plan.scale).toBe(1);
  });

  it("turns a wide diagram sideways and shrinks it onto one page while it stays legible", () => {
    const plan = expectPagesFitAndCover({ x: -8, y: -8, width: 1500, height: 500 });
    expect(plan.orientation).toBe("landscape");
    expect(plan.pages).toHaveLength(1);
    expect(plan.scale).toBeGreaterThanOrEqual(MIN_LEGIBLE_SCALE);
    expect(plan.pages[0].parts[0]).toMatchObject({ x: -8, y: -8 });
  });

  it("wraps a long, thin strip several pieces to a page instead of one thin piece per page", () => {
    const plan = expectPagesFitAndCover({ x: 0, y: 0, width: 16000, height: 280 });
    expect(plan.layout).toBe("bands");
    expect(plan.scale).toBe(1);
    expect(plan.pages[0].parts.length).toBeGreaterThanOrEqual(2);
    expect(plan.pages[0].parts.map((part) => part.label)).toEqual(["1a", "1b", "1c"].slice(0, plan.pages[0].parts.length));
    // A piece per page would take about 16 pages.
    expect(plan.pages.length).toBeLessThanOrEqual(8);
    expect(plan.pages[1].continues).toEqual([{ arrow: "from", page: 1 }, { arrow: "on", page: 3 }]);
  });

  it("sets the pieces of a narrow, tall diagram side by side", () => {
    const plan = expectPagesFitAndCover({ x: 0, y: 0, width: 320, height: 6000 }, column(50));
    expect(plan.layout).toBe("bands");
    expect(plan.pages[0].flow).toBe("row");
    expect(plan.pages[0].parts.length).toBeGreaterThanOrEqual(2);
  });

  it("splits a wide, tall diagram into a column of whole-width pieces", () => {
    const plan = expectPagesFitAndCover({ x: 0, y: 0, width: 700, height: 6000 }, column(50, 10, 680));
    expect(plan.layout).toBe("bands");
    for (const part of plan.pages.flatMap((page) => page.parts)) expect(part.width).toBeGreaterThanOrEqual(680);
    expect(plan.pages.length).toBeGreaterThan(1);
    expect(plan.scale).toBeGreaterThanOrEqual(MIN_LEGIBLE_SCALE);
  });

  it("trims away the empty parts of a staircase and packs what is left", () => {
    // Boxes along the diagonal of a big square: most of the square is empty.
    const stairs = Array.from({ length: 20 }, (_, index) => ({ x: index * 240, y: index * 240, width: 200, height: 80 }));
    const plan = expectPagesFitAndCover({ x: 0, y: 0, width: 5000, height: 5000 }, stairs);
    const parts = plan.pages.flatMap((page) => page.parts);
    for (const part of parts)
      expect(stairs.some((box) => box.x < part.x + part.width && part.x < box.x + box.width && box.y < part.y + part.height && part.y < box.y + box.height)).toBe(true);
    // Every box is printed somewhere.
    for (const box of stairs)
      expect(parts.some((part) => box.x >= part.x - 1e-6 && box.x + box.width <= part.x + part.width + 1e-6 && box.y >= part.y - 1e-6 && box.y + box.height <= part.y + part.height + 1e-6)).toBe(true);
    // A full grid at this size takes 5 × 7 pages or more.
    expect(plan.pages.length).toBeLessThanOrEqual(6);
  });

  it("cuts no card or move label of the double guard chart, on no more pages than before", () => {
    const plan = expectPagesFitAndCover(DOUBLE_GUARD_VIEW, DOUBLE_GUARD_BOXES);
    expect(cutBoxes(plan, DOUBLE_GUARD_BOXES)).toEqual([]);
    expect(plan.scale).toBeGreaterThanOrEqual(MIN_LEGIBLE_SCALE);
    // It took 4 when the breaks ran through seven of them.
    expect(plan.pages.length).toBeLessThanOrEqual(4);
  });

  it("leaves no strip out between two pieces, so arrows can be followed across", () => {
    const parts = planDiagramPdf(DOUBLE_GUARD_VIEW, DOUBLE_GUARD_BOXES).pages.flatMap((page) => page.parts);
    // Each of the cards' own pieces starts where another ends, or at the edge of the drawing.
    for (const part of parts.filter(({ height }) => height > 100)) {
      const left = part.x <= DOUBLE_GUARD_VIEW.x + 1 || parts.some((other) => Math.abs(other.x + other.width - part.x) < 1e-6);
      const above = part.y <= DOUBLE_GUARD_VIEW.y + 1 || parts.some((other) => Math.abs(other.y + other.height - part.y) < 1e-6);
      expect(left || above).toBe(true);
    }
  });

  it("prints a little smaller when that saves a box from being cut", () => {
    // Two cards as tall as a page, each a little too wide for one at the size that height allows.
    const boxes = [10, 1010].map((x) => ({ x, y: 10, width: 980, height: 1280 }));
    const plan = expectPagesFitAndCover({ x: 0, y: 0, width: 2000, height: 1300 }, boxes);
    expect(cutBoxes(plan, boxes)).toEqual([]);
    expect(plan.pages).toHaveLength(2);
    expect(plan.scale).toBeLessThan(AREA.portrait.height / 1300);
    expect(plan.scale).toBeGreaterThanOrEqual(MIN_LEGIBLE_SCALE);
  });

  it("plans a drawing with hundreds of scattered boxes without keeping the app waiting", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const boxes = Array.from({ length: 300 }, (_, index) => ({
      x: (index % 18) * 300 + random() * 120, y: Math.floor(index / 18) * 200 + random() * 60, width: 150 + random() * 106, height: 60 + random() * 100,
    }));
    const started = performance.now();
    expectPagesFitAndCover({ x: 0, y: 0, width: 5700, height: 3600 }, boxes);
    // About a tenth of a second; weighing every possible break took minutes.
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("page breaks", () => {
  const boxes = column(50);
  type Breaks = { cuts: number; spans: Array<[number, number]> };
  /** The breaks that cut the fewest boxes, in the fewest pieces. */
  const pageBreaks = (start: number, length: number, span: number, blocked: Array<[number, number]>) => bestBreaks<Breaks>(
    start, length, span, blocked, { cuts: 0, spans: [] },
    (so, from, to, cuts) => ({ cuts: so.cuts + cuts, spans: [...so.spans, [from, to]] }),
    (a, b) => a.cuts - b.cuts || a.spans.length - b.spans.length,
  ).spans;

  it("breaks pages in the gaps between boxes, never through one", () => {
    const spans = pageBreaks(0, 6000, 1000, boxes.map((box) => [box.y, box.y + box.height]));
    expect(spans.length).toBeGreaterThan(1);
    for (const [, at] of spans.slice(0, -1))
      for (const box of boxes) expect(at <= box.y || at >= box.y + box.height).toBe(true);
    for (const [from, to] of spans) expect(to - from).toBeLessThanOrEqual(1000 + 1e-6);
    expect(spans.at(-1)![1]).toBe(6000);
  });

  it("breaks as late on each page as a gap allows, so pages are well filled", () => {
    const spans = pageBreaks(0, 6000, 1000, boxes.map((box) => [box.y, box.y + box.height]));
    for (const [from, to] of spans.slice(0, -1)) expect(to - from).toBeGreaterThan(850);
  });

  it("makes a short piece rather than cut the box after it", () => {
    // The only gap within reach is a third of the way down the page.
    expect(pageBreaks(0, 2000, 1000, [[0, 290], [320, 1290], [1320, 2000]])).toEqual([[0, 314], [314, 1314], [1314, 2000]]);
  });

  it("cuts through a box only when it is larger than a page", () => {
    const spans = pageBreaks(0, 3000, 1000, [[100, 2900]]);
    expect(spans.map(([, to]) => to)).toEqual([1000, 2000, 3000]);
  });

  it("plans breaks for the measured boxes", () => {
    const plan = planDiagramPdf({ x: 0, y: 0, width: 700, height: 6000 }, column(50, 10, 680));
    expect(plan.layout).toBe("bands");
    const parts = plan.pages.flatMap((page) => page.parts);
    for (const part of parts.slice(0, -1)) {
      const bottom = part.y + part.height;
      for (const box of column(50, 10, 680)) expect(bottom <= box.y || bottom >= box.y + box.height).toBe(true);
    }
  });

  it("keeps only well-formed boxes from IPC", () => {
    expect(diagramBoxes([{ x: 1, y: 2, width: 3, height: 4, extra: 1 }, { x: "1" }, null, { x: NaN, y: 0, width: 1, height: 1 }]))
      .toEqual([{ x: 1, y: 2, width: 3, height: 4 }]);
    expect(diagramBoxes("nope")).toEqual([]);
  });
});

describe("mermaidPdfHtml", () => {
  const svg = '<svg id="mermaid-1" width="100%" style="max-width: 900px;" viewBox="0 0 900 4000"><style>#mermaid-1{fill:#ccc}</style><g class="node"><rect/></g></svg>';

  it("reads the diagram's viewBox", () => {
    expect(svgViewBox(svg)).toEqual({ x: 0, y: 0, width: 900, height: 4000 });
    expect(svgViewBox("<svg></svg>")).toBeNull();
  });

  it("starts a multi-page diagram with an overview, and names each page's neighbours", () => {
    const html = mermaidPdfHtml("Guard <passing>", svg);
    const pages = (html.match(/<section class="page">/g) ?? []).length - 1;
    expect(pages).toBeGreaterThan(1);
    expect(html).toContain(`Overview on ${pages} pages`);
    expect(html).toContain("@page{size:A4 portrait;margin:0}");
    expect(html).not.toContain("max-width: 900px");
    expect(html).toContain("Guard &#60;passing&#62;");
    expect(html).toContain(`Page 1 of ${pages}`);
    expect(html).toMatch(new RegExp(`Page 2 of ${pages}[^<]* · continues from page 1, on page 3`));
    // Only inline images and styles may load.
    expect(html).toContain("default-src 'none'; img-src data:");
    // White paper: nothing but the watermark is behind the diagram.
    expect(html).not.toMatch(/background:#(?!fff)/);
  });

  it("labels wrapped pieces in reading order", () => {
    const html = mermaidPdfHtml("Strip", '<svg viewBox="0 0 16000 280"><g/></svg>');
    expect(html).toContain('<p class="part-label">1a</p>');
    expect(html).toMatch(/Page 1 of \d+ · read 1a, 1b(, 1c)? top to bottom · continues on page 2/);
  });

  it("prints a diagram that fits on one page without an overview", () => {
    const html = mermaidPdfHtml("Small", '<svg viewBox="0 0 400 300"><g/></svg>');
    expect((html.match(/<section class="page">/g) ?? []).length).toBe(1);
    expect(html).not.toContain("Overview");
  });

  it("carries the logo and a link to the website on every page, the overview too", () => {
    const html = mermaidPdfHtml("Guard passing", svg, [], "", "From Passing <Basics>");
    const pages = html.match(/<section class="page">/g)!.length;
    expect(pages).toBeGreaterThan(2);
    expect(html.split(`<a class="brand" href="${WEBSITE_URL}">${WEBSITE_NAME}<svg`)).toHaveLength(pages + 1);
    // The watermark is behind the drawing, under each page's header.
    expect(html).toMatch(/\.page::before\{[^}]*inset:17mm 0 0;background:url\("data:image\/svg\+xml,/);
    // Last in the caption: a long caption is cut from its end.
    expect(html.match(/ · From Passing &#60;Basics&#62;<\/p>/g)).toHaveLength(pages);
  });
});
