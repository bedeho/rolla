import mermaid from "mermaid";
import type { DiagramActor } from "../../shared/diagram-actors";
import type { DiagramBox } from "../../shared/diagram-pdf";
import { classicFlowchartSource, type DiagramPalette, decorateMermaidSvg, hasWellFormedSvg } from "./mermaid-svg";

// The app's dark canvas, and black on white for printing.
const MERMAID_THEMES = {
  screen: {
    theme: "dark",
    themeVariables: {
      primaryColor: "#485535",
      primaryTextColor: "#f0f3ec",
      primaryBorderColor: "#93a37f",
      lineColor: "#b7c5ac",
      secondaryColor: "#202720",
      tertiaryColor: "#121812",
    },
  },
  print: {
    theme: "base",
    themeVariables: {
      background: "#ffffff",
      primaryColor: "#ffffff",
      primaryTextColor: "#141a12",
      primaryBorderColor: "#4b5a45",
      lineColor: "#3a4636",
      secondaryColor: "#f2f4f0",
      tertiaryColor: "#f7f8f6",
      clusterBkg: "#f7f8f6",
      clusterBorder: "#8c9a85",
      edgeLabelBackground: "#ffffff",
      textColor: "#141a12",
    },
  },
} as const;

export async function drawMermaid(
  renderId: string,
  source: string,
  actors: DiagramActor[],
  palette: DiagramPalette,
): Promise<string> {
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", ...MERMAID_THEMES[palette] });
  let svg: string;
  try {
    ({ svg } = await mermaid.render(renderId, source));
  } catch (firstError) {
    const fallbackSource = classicFlowchartSource(source);
    if (!fallbackSource) throw firstError;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      ...(palette === "print" ? MERMAID_THEMES.print : { theme: "dark" as const }),
      flowchart: { defaultRenderer: "dagre-d3", htmlLabels: false },
    });
    ({ svg } = await mermaid.render(`${renderId}-classic`, fallbackSource));
  }
  const decorated = decorateMermaidSvg(svg, actors, palette);
  // Avoid injecting Mermaid's XML error document: Chromium otherwise
  // displays it as “This page contains the following errors”.
  if (!hasWellFormedSvg(decorated))
    throw new Error("Mermaid produced malformed SVG.");
  return decorated;
}

// Where the diagram's boxes and labels sit, in its own viewBox units, so page breaks can avoid them.
// The drawing is laid out off screen at its natural size and measured there.
export function measureDiagramBoxes(svg: string): DiagramBox[] {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none";
  host.innerHTML = svg;
  document.body.append(host);
  try {
    const root = host.querySelector("svg");
    const viewBox = root?.viewBox.baseVal;
    if (!root || !viewBox || !viewBox.width || !viewBox.height) return [];
    root.setAttribute("width", String(viewBox.width));
    root.setAttribute("height", String(viewBox.height));
    root.style.maxWidth = "none";
    const frame = root.getBoundingClientRect();
    const scaleX = viewBox.width / frame.width;
    const scaleY = viewBox.height / frame.height;
    return [
      ...root.querySelectorAll("g.node, g.edgeLabel, .cluster-label, .diagram-actor-legend-svg"),
    ].flatMap((element) => {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) return [];
      return [{
        x: viewBox.x + (box.left - frame.left) * scaleX,
        y: viewBox.y + (box.top - frame.top) * scaleY,
        width: box.width * scaleX,
        height: box.height * scaleY,
      }];
    });
  } finally {
    host.remove();
  }
}
