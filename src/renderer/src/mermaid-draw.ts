import elkLayouts from "@mermaid-js/layout-elk";
import mermaid from "mermaid";
import type { DiagramActor } from "../../shared/diagram-actors";
import type { DiagramBox } from "../../shared/diagram-pdf";
import { FOOT_MARK, SYSTEM_MARK } from "../../shared/flow-chart";
import { capsuleDecisions, splitActorTransitionLabels } from "../../shared/mermaid";
import type { ChartLayout } from "./chart-layout";
import { clearCrossedArrows, clearSystemTabs } from "./mermaid-routes";
import { ACTOR_PALETTES, classicFlowchartSource, type DiagramPalette, decorateMermaidSvg, hasWellFormedSvg, measureStateMedia, ON_ACTOR, withLaidOutSvg } from "./mermaid-svg";

const FONT = "Manrope, system-ui, sans-serif";
const MONO = '"DM Mono", ui-monospace, monospace';

// What a diagram is drawn with, on the app's dark canvas and in black on white for printing.
// Names follow the brand tokens: ground, surfaces, lines, text, and moss for the arrows.
type DiagramColors = {
  ground: string;
  state: string;
  stateBorder: string;
  decision: string;
  group: string;
  /** What a group's frame is filled with: `group` as a tint, so the watermark on the ground shows through. */
  groupTint: string;
  groupBorder: string;
  text: string;
  textMuted: string;
  groupTitle: string;
  line: string;
  /** The frame of the system the reader is inside of. */
  insideTint: string;
  insideBorder: string;
};
const COLORS: Record<DiagramPalette, DiagramColors> = {
  // The ground is a step lighter than the conversation and the website around it, and the same as
  // --chart-canvas in answers.css; the cards on it are darker, so they stand out.
  screen: {
    ground: "#212a23",
    state: "#121712",
    stateBorder: "#4f5f51",
    decision: "#3d4b3f",
    group: "#28322a",
    groupTint: "rgb(239 241 237 / 3.6%)",
    groupBorder: "#46554a",
    text: "#eff1ed",
    textMuted: "#b9c3b5",
    groupTitle: "#b3c2ab",
    line: "#a3b39c",
    insideTint: "rgb(239 241 237 / 2%)",
    insideBorder: "#d6ff62",
  },
  print: {
    ground: "#ffffff",
    state: "#ffffff",
    stateBorder: "#8c9a85",
    decision: "#e8eee4",
    group: "#f7f8f6",
    groupTint: "rgb(20 26 18 / 3.5%)",
    groupBorder: "#c7d0c4",
    text: "#141a12",
    textMuted: "#3a4636",
    groupTitle: "#51604e",
    line: "#3a4636",
    insideTint: "none",
    insideBorder: "#3a4636",
  },
};

// States are cards: rounded, with their name in bold. A decision is a one-line capsule, filled in
// the colour of whoever decides. Arrows are thin. An arrow label that names who moves is a small
// card with a header band (the band itself is built in mermaid-svg.ts; the padding it needs is kept
// here, on any label with a line break); other arrow labels sit on the canvas without a box. These
// rules go into the drawing itself, so the PDF copy carries them too.
function themeCss(colors: DiagramColors, palette: DiagramPalette): string {
  const actors = ACTOR_PALETTES[palette];
  const onActor = ON_ACTOR[palette];
  return `
    .node rect, .node .label-container { rx: 14px; ry: 14px; stroke-width: 1px; }
    .node .nodeLabel, .node .nodeLabel p { font-weight: 700; letter-spacing: -0.005em; }
    .node polygon { fill: ${colors.decision}; stroke: none; }
    .rolla-has-clip .nodeLabel, .rolla-has-clip .nodeLabel p { text-align: left; }
    .flowchart-link { stroke-width: 2px; stroke-linecap: round; }
    .edgeLabel, .edgeLabel p, .edgeLabel span { font-size: 12.5px; font-weight: 600; color: ${colors.textMuted}; background-color: ${colors.ground}; }
    .edgeLabel p { padding: 1px 6px; border-radius: 6px; }
    .edgeLabel p:has(br) { padding: 9px 10px; }
    .node.rollaJunction rect, .node.rollaJunction .label-container path { rx: 999px; ry: 999px; fill: ${colors.decision}; stroke: none; }
    .node.rollaJunction .nodeLabel, .node.rollaJunction .nodeLabel p { font-size: 12.5px; font-weight: 700; }
    .node.rollaJunctionYou rect, .node.rollaJunctionYou .label-container path { fill: ${actors.you}; }
    .node.rollaJunctionOpponent rect, .node.rollaJunctionOpponent .label-container path { fill: ${actors.opponent}; }
    .node.rollaJunctionYou .nodeLabel, .node.rollaJunctionYou .nodeLabel p, .node.rollaJunctionOpponent .nodeLabel, .node.rollaJunctionOpponent .nodeLabel p { color: ${onActor}; }
    .node.rollaJunctionYou text, .node.rollaJunctionOpponent text { fill: ${onActor}; }
    .cluster rect { rx: 14px; ry: 14px; fill: ${colors.groupTint}; stroke-width: 1px; }
    .cluster.rollaSystem rect { fill: none; stroke: ${colors.stateBorder}; stroke-dasharray: 6 5; }
    .cluster.rollaSystem .cluster-label { display: none; }
    .cluster.rollaInside rect { fill: ${colors.insideTint}; stroke: ${colors.insideBorder}; stroke-width: 1.5px; stroke-dasharray: none; }
    .cluster-label .nodeLabel, .cluster-label .nodeLabel p, .cluster-label span { font-family: ${MONO}; font-size: 11px; font-weight: 500; letter-spacing: 0.08em; text-transform: uppercase; color: ${colors.groupTitle}; }
    [id*="flowchart-ROLLA_START"] circle { transform-box: fill-box; transform-origin: center; transform: scale(0.5); }
    [id*="flowchart-ROLLA_START"] .label { display: none; }
  `;
}

function mermaidConfig(palette: DiagramPalette) {
  const colors = COLORS[palette];
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    theme: "base" as const,
    fontFamily: FONT,
    themeVariables: {
      fontFamily: FONT,
      fontSize: "14px",
      background: colors.ground,
      primaryColor: colors.state,
      primaryTextColor: colors.text,
      primaryBorderColor: colors.stateBorder,
      lineColor: colors.line,
      secondaryColor: colors.decision,
      tertiaryColor: colors.group,
      clusterBkg: colors.group,
      clusterBorder: colors.groupBorder,
      edgeLabelBackground: colors.ground,
      textColor: colors.text,
      titleColor: colors.groupTitle,
    },
    themeCSS: themeCss(colors, palette),
  };
}

// The widest a state's name runs before it wraps. A state with a clip is always this wide, so
// every clip in a diagram has the same frame.
const STATE_TEXT_WIDTH = 208;
// ELK itself is loaded by the first drawing that uses it. Mermaid lists a chart's systems last one
// first, and ELK would stack them that way round, so they are put back in the order they are written in.
mermaid.registerLayoutLoaders(elkLayouts.filter(({ name }) => name === "elk").map((elk) => ({
  ...elk,
  loader: async () => {
    const { render } = await elk.loader();
    return {
      render: (chart, ...rest) => {
        chart.nodes = [...chart.nodes.filter((node) => node.isGroup).reverse(), ...chart.nodes.filter((node) => !node.isGroup)];
        return render(chart, ...rest);
      },
    };
  },
})));
// ELK is told to keep the order the chart is written in. Left to itself it may put a later system on top.
const ELK = { layout: "elk", elk: { considerModelOrder: "NODES_AND_EDGES", cycleBreakingStrategy: "MODEL_ORDER" } } as const;

const FLOWCHART = { padding: 12, nodeSpacing: 40, rankSpacing: 56, wrappingWidth: STATE_TEXT_WIDTH, diagramPadding: 14 };

/** Mermaid measures each label as it draws, so the fonts it sets them in have to be there first. */
async function fontsReady(): Promise<void> {
  try {
    await Promise.all([document.fonts.load(`700 14px ${FONT}`), document.fonts.load(`600 12.5px ${FONT}`), document.fonts.load(`500 11px ${MONO}`)]);
  } catch {
    // Drawn with whatever font is there; the labels may sit a little off-centre.
  }
}

let nextDrawing = 0;

// Mermaid has one configuration for the whole page and reads it all through a drawing, so each drawing
// sets its own and finishes before the next one starts.
let lastDrawing: Promise<unknown> = Promise.resolve();
function inTurn<T>(draw: () => Promise<T>): Promise<T> {
  const drawing = lastDrawing.then(draw);
  lastDrawing = drawing.catch(() => undefined);
  return drawing;
}

/**
 * Draws a diagram. `diagramId` is the id the finished drawing, and the ids inside it, carry.
 * `withKey` puts what the lines mean under the drawing, where nothing around it says so.
 * `layout` is what places the boxes and leads the arrows between them.
 */
export async function drawMermaid(
  diagramId: string,
  source: string,
  actors: DiagramActor[],
  palette: DiagramPalette,
  withKey = palette === "print",
  layout: ChartLayout = "dagre",
): Promise<string> {
  // Mermaid finds the drawing it is working on by its id in the page. The diagram's own id is taken
  // by the copies already on show (two of them in the full-screen view): Mermaid would remove one
  // and draw, unfinished, into the other. So each drawing is made under an id of its own.
  const drawingId = `${diagramId}-drawing-${nextDrawing++}-`;
  await fontsReady();
  // Arrows that only ever run down the page stay clear of the states and labels beside them.
  const curve = /^\s*(?:flowchart|graph)\s+(?:TB|TD)\b/im.test(source) ? "monotoneY" as const : "basis" as const;
  // The words on a card's foot go on a strip as wide as the card, so they are laid out as a number, on one line.
  const feet: string[] = [];
  const laidOut = source
    .replace(new RegExp(`${FOOT_MARK}([^"<\\r\\n]*)`, "g"), (_line, words: string) => `${FOOT_MARK}${feet.push(words.trim()) - 1}`)
    // Room beside a folded system's title for the button that opens it, and a last line, taken out later, for the cards under it.
    .replace(new RegExp(`${SYSTEM_MARK}([^"<\\r\\n]*)([^"\\r\\n]*)`, "g"), (_label, title: string, rest: string) => `${SYSTEM_MARK}${title}\u2003\u2003${rest}<br/>W`);
  const capsuled = capsuleDecisions(laidOut);
  const render = async (by: ChartLayout): Promise<string> => {
    mermaid.initialize({ ...mermaidConfig(palette), ...(by === "elk" ? ELK : {}), flowchart: { ...FLOWCHART, curve } });
    const { svg } = await mermaid.render(drawingId, splitActorTransitionLabels(capsuled));
    // ELK leads its arrows around the boxes by itself, and the repair would only make them cross more.
    return by === "elk" ? clearSystemTabs(svg) : clearCrossedArrows(svg);
  };
  const svg = await inTurn(async () => {
    if (layout === "elk") {
      try {
        return await render("elk");
      } catch (elkError) {
        console.warn("ELK couldn’t lay out this diagram, so Dagre does", elkError);
      }
    }
    try {
      return await render("dagre");
    } catch (firstError) {
      // The plain-text renderer cannot draw header bands, so its labels keep their "Opponent: …" wording.
      const fallbackSource = classicFlowchartSource(capsuled);
      if (!fallbackSource) throw firstError;
      mermaid.initialize({
        ...mermaidConfig(palette),
        flowchart: { ...FLOWCHART, defaultRenderer: "dagre-d3", htmlLabels: false },
      });
      return clearCrossedArrows((await mermaid.render(`${drawingId}classic`, fallbackSource)).svg);
    }
  });
  // Where each state's clip goes is read from the drawing while its placeholder text is still
  // there; the decorations then take that text out.
  const decorated = decorateMermaidSvg(measureStateMedia(svg), actors, palette, feet, withKey);
  // Avoid injecting Mermaid's XML error document: Chromium otherwise
  // displays it as “This page contains the following errors”.
  if (!hasWellFormedSvg(decorated))
    throw new Error("Mermaid produced malformed SVG.");
  return decorated.replaceAll(`${drawingId}classic`, diagramId).replaceAll(drawingId, diagramId);
}

// Where the diagram's boxes and labels sit, in its own viewBox units, so page breaks can avoid them.
// The drawing is laid out off screen at its natural size and measured there.
export function measureDiagramBoxes(svg: string): DiagramBox[] {
  return withLaidOutSvg<DiagramBox[]>(svg, [], (root, scaleX, scaleY) => {
    const viewBox = root.viewBox.baseVal;
    const frame = root.getBoundingClientRect();
    return [
      ...root.querySelectorAll("g.node, g.edgeLabel, .cluster-label, .rolla-system-tab, .diagram-actor-legend-svg"),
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
  });
}
