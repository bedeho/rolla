// The way from a chart's card in a conversation to the Flowcharts tab beside it.
import { createContext } from "react";

/** Opens the chart with this key (chartKey) in its instructional's tab. False when it isn't there. */
export const ChartTabContext = createContext<((key: string) => boolean) | null>(null);
