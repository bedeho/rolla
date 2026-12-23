// The chart on the website: The Double Guard Pull System by Tommi Pulkkanen, as Rolla draws it, with a
// still for each position. The videos and what is said in them are not on the page.
import type { FlowChart } from "../shared/flow-chart";
import type { FlowChartResult } from "../shared/flow-chart-answer";
import data from "./double-guard.json";

const { clips, ...chart } = data;
export const DOUBLE_GUARD: FlowChartResult = {
  charts: [chart as FlowChart],
  inOrder: [],
  leftOut: [],
  clips: Object.fromEntries(Object.entries(clips).map(([id, clip]) => [id, { ...clip, text: "" }])),
};

/** From double guard to the back, and what they do on the way: the part of the chart on the printed sheet. */
const ON_SHEET = ["m1", "p1n2", "p1n3", "x1", "m5", "x3", "m4e1"];
export const DOUBLE_GUARD_SHEET: FlowChart = {
  title: "Double guard to the back",
  scope: chart.scope,
  positions: (chart as FlowChart).positions.filter(({ id }) => ON_SHEET.includes(id)).map((position) => ({ ...position, system: undefined })),
  moves: (chart as FlowChart).moves.filter(({ from, to }) => ON_SHEET.includes(from) && ON_SHEET.includes(to)),
};

/** Where each position's still is, from the page. */
export const pictureOf = (videoId: string, atMs: number): string | null => {
  const id = Object.entries(clips).find(([, clip]) => clip.videoId === videoId && clip.atMs === atMs)?.[0];
  return id ? `assets/double-guard/${id.toLowerCase()}.webp` : null;
};
