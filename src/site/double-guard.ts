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

/** Where each position's still is, from the page. */
export const pictureOf = (videoId: string, atMs: number): string | null => {
  const id = Object.entries(clips).find(([, clip]) => clip.videoId === videoId && clip.atMs === atMs)?.[0];
  return id ? `assets/double-guard/${id.toLowerCase()}.webp` : null;
};
