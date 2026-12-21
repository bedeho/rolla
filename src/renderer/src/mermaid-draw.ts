import mermaid from "mermaid";
import type { DiagramActor } from "../../shared/diagram-actors";
import type { DiagramBox } from "../../shared/diagram-pdf";
import { capsuleDecisions, splitActorTransitionLabels } from "../../shared/mermaid";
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
  groupBorder: string;
  text: string;
  textMuted: string;
  groupTitle: string;
  line: string;
};
const COLORS: Record<DiagramPalette, DiagramColors> = {
  screen: {
    ground: "#101410",
    state: "#151a16",
    stateBorder: "#303831",
    decision: "#263027",
    group: "#131813",
    groupBorder: "#293129",
    text: "#eff1ed",
    textMuted: "#aeb7ad",
    groupTitle: "#93a37f",
    line: "#71816d",
  },
  print: {
    ground: "#ffffff",
    state: "#ffffff",
    stateBorder: "#8c9a85",
    decision: "#e8eee4",
    group: "#f7f8f6",
    groupBorder: "#c7d0c4",
    text: "#141a12",
    textMuted: "#3a4636",
    groupTitle: "#51604e",
    line: "#3a4636",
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
    .cluster rect { rx: 14px; ry: 14px; stroke-width: 1px; }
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
const FLOWCHART = { padding: 12, nodeSpacing: 40, rankSpacing: 56, wrappingWidth: STATE_TEXT_WIDTH, diagramPadding: 14 };

/** Mermaid measures each label as it draws, so the fonts it sets them in have to be there first. */
async function fontsReady(): Promise<void> {
  try {
    await Promise.all([document.fonts.load(`700 14px ${FONT}`), document.fonts.load(`600 12.5px ${FONT}`), document.fonts.load(`500 11px ${MONO}`)]);
  } catch {
    // Drawn with whatever font is there; the labels may sit a little off-centre.
  }
}

export async function drawMermaid(
  renderId: string,
  source: string,
  actors: DiagramActor[],
  palette: DiagramPalette,
): Promise<string> {
  await fontsReady();
  mermaid.initialize({ ...mermaidConfig(palette), flowchart: FLOWCHART });
  const capsuled = capsuleDecisions(source);
  let svg: string;
  try {
    ({ svg } = await mermaid.render(renderId, splitActorTransitionLabels(capsuled)));
  } catch (firstError) {
    // The plain-text renderer cannot draw header bands, so its labels keep their "Opponent: …" wording.
    const fallbackSource = classicFlowchartSource(capsuled);
    if (!fallbackSource) throw firstError;
    mermaid.initialize({
      ...mermaidConfig(palette),
      flowchart: { ...FLOWCHART, defaultRenderer: "dagre-d3", htmlLabels: false },
    });
    ({ svg } = await mermaid.render(`${renderId}-classic`, fallbackSource));
  }
  // Where each state's clip goes is read from the drawing while its placeholder text is still
  // there; the decorations then take that text out.
  const decorated = decorateMermaidSvg(measureStateMedia(svg), actors, palette);
  // Avoid injecting Mermaid's XML error document: Chromium otherwise
  // displays it as “This page contains the following errors”.
  if (!hasWellFormedSvg(decorated))
    throw new Error("Mermaid produced malformed SVG.");
  return decorated;
}

// Where the diagram's boxes and labels sit, in its own viewBox units, so page breaks can avoid them.
// The drawing is laid out off screen at its natural size and measured there.
export function measureDiagramBoxes(svg: string): DiagramBox[] {
  return withLaidOutSvg<DiagramBox[]>(svg, [], (root, scaleX, scaleY) => {
    const viewBox = root.viewBox.baseVal;
    const frame = root.getBoundingClientRect();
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
  });
}
