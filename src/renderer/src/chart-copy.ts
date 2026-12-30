// The way from any chart on show to a copy of the person's own.
import { createContext } from "react";
import type { ShownChart } from "../../shared/agent-chart";
import type { MyChart } from "../../shared/my-chart";

/**
 * Asks for a name and makes the copy. Resolves to whether one was made. `moves` is the name the chart's
 * moved boxes are kept under, so that the copy starts with them where they are, and `like` is what to
 * start the cover and labels from.
 */
export type CopyChart = (shown: ShownChart, moves?: string, like?: Pick<MyChart, "cover" | "labelIds">) => Promise<boolean>;

export const ChartCopyContext = createContext<CopyChart | null>(null);
