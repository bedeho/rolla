// The live flow chart on the website: the app's own chart component, with a real
// instructional. Only what the app asks its main process for is answered here instead.
import { createRoot } from "react-dom/client";
import { flowChartAnswer } from "../shared/flow-chart-answer";
import { ChartInAppContext } from "../renderer/src/chart-owner";
import { MarkdownPre } from "../renderer/src/mermaid-diagram";
import { DOUBLE_GUARD, pictureOf } from "./double-guard";
import "../renderer/src/feedback.css";
import "../renderer/src/watch-view.css";
import "../renderer/src/styles.css";
import "../renderer/src/answers.css";
import "./chart.css";

const { text, citations } = flowChartAnswer(DOUBLE_GUARD);
const source = text.match(/```mermaid\n([\s\S]*?)\n```/)![1];
const byId = new Map(citations.flatMap((citation) => (citation.id ? [[citation.id, citation] as const] : [])));

const still = (videoId: string, atMs: number): Promise<string | null> => Promise.resolve(pictureOf(videoId, atMs));

Object.assign(window, {
  rolla: {
    media: { frame: still },
  },
});

export function mountChart(element: HTMLElement): void {
  createRoot(element).render(
    <ChartInAppContext.Provider value={false}>
      <MarkdownPre streaming={false} citationsById={byId}><code className="language-mermaid">{source}</code></MarkdownPre>
    </ChartInAppContext.Provider>,
  );
}
