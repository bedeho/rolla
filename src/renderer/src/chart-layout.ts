// What places a flow chart's boxes and leads its arrows. The reader picks one in the chart's toolbar,
// and it stays picked for every chart until changed.

/** Dagre keeps arrows short; ELK takes them further round, so that fewer cross. */
export type ChartLayout = "dagre" | "elk";

const LAYOUT_KEY = "rolla.chartLayout";

export function storedChartLayout(): ChartLayout {
  try {
    return window.localStorage.getItem(LAYOUT_KEY) === "elk" ? "elk" : "dagre";
  } catch {
    return "dagre";
  }
}

export function storeChartLayout(layout: ChartLayout): void {
  try {
    window.localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    // Not remembered, but still applied to this chart.
  }
}

/** Whether a diagram is one that can be laid out either way. */
export const hasLayouts = (source: string): boolean => /^\s*(?:flowchart|graph)\b/im.test(source);
