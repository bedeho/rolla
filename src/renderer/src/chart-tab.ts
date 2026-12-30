// What a flow chart in a conversation needs from around it.
import { createContext } from "react";
import type { ChapterAccess } from "./chapter-maker-panel";

/** Opens a chart in the Flowcharts tab beside the conversation. False when it is no longer there. Null where there is no such tab. */
export const ChartTabContext = createContext<((chartId: string) => boolean) | null>(null);

/** What pays for making a chart. */
export const ChartAccessContext = createContext<ChapterAccess | null>(null);
