// Whose charts are on show, and what can be done with them. Apart from chart-ask.tsx, so that file only holds a component.
import { createContext } from "react";
import type { ChartOwner } from "../../shared/types";

/** What the charts on show belong to, so that they can be changed; without one a chart is only looked at. */
export const ChartOwnerContext = createContext<{
  owner: ChartOwner;
  /** Every drawing's source in the text, in order. */
  sources: string[];
} | null>(null);

/**
 * Whether the chart is in the app, where it can be copied and saved and its clips play. On the website
 * it is only looked at: its pictures are pictures.
 */
export const ChartInAppContext = createContext(true);
