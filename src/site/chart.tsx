// The live flow chart on the website, of a real instructional. The stills it asks for are the page's own.
import { createRoot } from "react-dom/client";
import { drawingOf } from "./drawing/flow-chart-answer";
import { MermaidDiagram } from "./drawing/mermaid-diagram";
import { DOUBLE_GUARD, pictureOf } from "./double-guard";
import "../renderer/src/feedback.css";
import "../renderer/src/watch-view.css";
import "../renderer/src/styles.css";
import "../renderer/src/answers.css";
import "./drawing.css";
import "./chart.css";

const { source, citationsById } = drawingOf(DOUBLE_GUARD);

const still = (videoId: string, atMs: number): Promise<string | null> => Promise.resolve(pictureOf(videoId, atMs));

Object.assign(window, {
  rolla: {
    media: { frame: still },
  },
});

export function mountChart(element: HTMLElement): void {
  createRoot(element).render(<MermaidDiagram source={source} citationsById={citationsById} />);
}
