// The live flow chart on the website, of a real instructional. The stills in it are the page's own.
import { createRoot } from "react-dom/client";
import { MapChart } from "./map-chart";
import "../renderer/src/feedback.css";
import "../renderer/src/watch-view.css";
import "../renderer/src/styles.css";
import "../renderer/src/answers.css";
import "../renderer/src/agent-chart/agent-chart.css";
import "./chart.css";

export function mountChart(element: HTMLElement): void {
  createRoot(element).render(<MapChart />);
}
