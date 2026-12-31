import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chartCredit, chartPicture, svgViewBox } from "../src/shared/chart-picture";
import { WEBSITE_NAME } from "../src/shared/app-config";

const chart = (width: number, height: number) => `<svg id="m" width="100%" style="max-width: 9px;" viewBox="0 0 ${width} ${height}"><g/></svg>`;

describe("the line that credits a chart's instructionals", () => {
  it("names one or two, each once, and counts the rest", () => {
    expect(chartCredit([])).toBe("");
    expect(chartCredit(["", " "])).toBe("");
    expect(chartCredit(["Half Guard by A", "Half Guard by A"])).toBe("From Half Guard by A");
    expect(chartCredit(["One", "Two"])).toBe("From One and Two");
    expect(chartCredit(["One", "Two", "Three", "Four"])).toBe("From One, Two and 2 more");
  });
});

describe("the picture of a chart", () => {
  it("is as large as the drawing says", () => {
    expect(svgViewBox(chart(900, 4000))).toEqual({ x: 0, y: 0, width: 900, height: 4000 });
    expect(svgViewBox("<svg></svg>")).toBeNull();
  });
  it("has the title, the credit, the logo and the address over the whole chart", () => {
    const { html, width, height } = chartPicture("Guard <passing>", chart(1000, 800), "From Half Guard by A");
    expect(html).toContain("Guard &#60;passing&#62;");
    expect(html).toContain("From Half Guard by A");
    expect(html).toMatch(/<div class="brand">[^<]+<svg[^>]*aria-label="Rolla"/);
    expect(html).toContain(`<div class="brand">${WEBSITE_NAME}<svg`);
    expect(html).toContain('<svg width="1000" height="800" id="m" viewBox="0 0 1000 800">');
    expect(width).toBeGreaterThan(1000);
    expect(height).toBeGreaterThan(800);
  });
  it("is sharp when small, and never larger than can be posted", () => {
    expect(chartPicture("Small", chart(900, 700)).scale).toBe(2);
    const large = chartPicture("Large", chart(12_000, 6_000));
    expect(Math.max(large.width, large.height) * large.scale).toBeCloseTo(8_000);
  });
  it("makes the header larger on a large chart, so the logo is still read when it is shrunk to fit", () => {
    const zoom = (width: number) => Number(chartPicture("Chart", chart(width, 500)).html.match(/header\{zoom:([\d.]+)/)![1]);
    expect(zoom(1000)).toBe(1);
    expect(zoom(12_000)).toBeGreaterThan(8);
    const watermark = (width: number) => Number(chartPicture("Chart", chart(width, 500)).html.match(/0 0\/(\d+)px auto round repeat/)![1]);
    expect(watermark(12_000)).toBeGreaterThan(watermark(1000) * 8);
  });
  it("loads nothing but itself, and refuses a drawing without a size", () => {
    expect(chartPicture("Chart", chart(900, 700)).html).toContain("default-src 'none'; img-src data:");
    expect(() => chartPicture("Chart", "<svg></svg>")).toThrow();
  });
});

describe("the watermark behind a chart", () => {
  // How far a colour is from the ground it lies on, as the largest difference in red, green or blue.
  const channels = (hex: string) => hex.match(/[\da-f]{2}/gi)!.map((part) => parseInt(part, 16));
  const away = (a: string, b: string) => Math.max(...channels(a).map((value, index) => Math.abs(value - channels(b)[index])));
  const colors = (ground: string) => new Set(readFileSync(`resources/brand/rolla-watermark-${ground}.svg`, "utf8").match(/#[\da-f]{6}/gi));

  it.each([["dark", "#212a23"], ["chart", "#dbe3d6"], ["light", "#ffffff"]])("is one colour, there but hardly, on the %s ground", (name, ground) => {
    const [color, ...others] = colors(name);
    expect(others).toEqual([]);
    expect(away(color, ground)).toBeGreaterThanOrEqual(5);
    expect(away(color, ground)).toBeLessThanOrEqual(14);
  });
});
