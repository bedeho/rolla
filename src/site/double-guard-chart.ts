// The live chart on the website: The Double Guard Pull System by Tommi Pulkkanen, as Rolla's chart agent
// made it, without its clips. Each position has a still; the videos and what is said in them are not on
// the page.
import type { AgentChart } from "../shared/agent-chart";
import data from "./double-guard-chart.json";

export const CHART: AgentChart = { ...(data as unknown as Omit<AgentChart, "left_out" | "doubts">), left_out: [], doubts: [] };

/** The position the page begins with: the first of the chart's own starts. */
export const BEGINS_WITH = CHART.states.find((state) => state.kind === "initial")!.id;

/** Where each position's still is, from the page. */
export const stillOf = (state: string): string => `assets/double-guard/${state}.webp`;

/** The page of its printout that the "Take it to the mat" band shows is the one that begins with this position (sheet.tsx). */
export const SHEET_BEGINS_WITH = CHART.states.find((state) => state.name === "Open-guard sweep, both hips down")!.id;
