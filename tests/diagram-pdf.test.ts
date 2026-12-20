import { describe, expect, it } from "vitest";
import { diagramBoxes, type DiagramBox, MIN_LEGIBLE_SCALE, mermaidPdfHtml, pageBreaks, planDiagramPdf, svgViewBox } from "../src/shared/diagram-pdf";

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
});

describe("page breaks", () => {
  const boxes = column(50);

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
    // White paper: nothing paints a background behind the diagram.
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
});
