import type { Citation } from "../../shared/types";
import { diagramActorFromText, type DiagramActor } from "../../shared/diagram-actors";
import { FOOT_MARK, INSIDE_CLASS, START_MARK, SYSTEM_ID, SYSTEM_MARK, YOURS_MARK } from "../../shared/flow-chart";
import { ACTOR_NAME, addFlowchartStartMarker, BAND_SPACER, namespaceCollidingMermaidSubgraphs } from "../../shared/mermaid";
import { time } from "./ui-helpers";

/** "screen" for the app's dark canvas; "print" for black on white paper. */
export type DiagramPalette = "screen" | "print";

export const ACTOR_PALETTES: Record<DiagramPalette, Record<DiagramActor, string>> = {
  screen: {
    you: "#4DB8FF",
    opponent: "#FF9A4D",
    both: "#C69BFF",
    result: "#C3CBD6",
  },
  // The same hues, dark enough to read on white and to stay apart when printed.
  print: {
    you: "#0B6BB0",
    opponent: "#C2560A",
    both: "#7340BD",
    result: "#555E6B",
  },
};

/** What sits on an actor's colour: the words in a transition's header band and in a junction. */
export const ON_ACTOR: Record<DiagramPalette, string> = { screen: "#101410", print: "#ffffff" };
// A transition's card under its header band: the same surface and words as a state.
const BAND_CARD: Record<DiagramPalette, { surface: string; text: string }> = {
  screen: { surface: "#121712", text: "#eff1ed" },
  print: { surface: "#ffffff", text: "#141a12" },
};

const LEGEND_TEXT: Record<DiagramPalette, string> = { screen: "#b9c3b5", print: "#3a4636" };

const ACTOR_LEGEND: Record<DiagramActor, string> = {
  you: "You move",
  opponent: "Opponent moves",
  both: "Contested",
  result: "Result",
};

const drawableEdgeSelector = "path, line, polyline";
const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

type ParsedSvg = { document: Document; root: SVGSVGElement };

export function parseDiagramSvg(svg: string): ParsedSvg | null {
  const parser = new DOMParser();
  const xml = parser.parseFromString(svg, "image/svg+xml");
  if (
    xml.documentElement.localName === "svg" &&
    !xml.querySelector("parsererror")
  )
    return {
      document: xml,
      root: xml.documentElement as unknown as SVGSVGElement,
    };
  const html = parser.parseFromString(svg, "text/html");
  const root = html.querySelector("svg");
  return root ? { document: html, root: root as SVGSVGElement } : null;
}

export const serializeDiagramSvg = ({ root }: ParsedSvg): string =>
  new XMLSerializer().serializeToString(root);

// Mermaid nodes contain both the visible container rect and, in some render
// modes, nested label/layout rects. Decorations must only change the direct
// child: altering a nested label rect makes the state text disappear while
// leaving the visible state boundary untouched.
function nodeContainerBox(node: Element): SVGRectElement | null {
  return (
    Array.from(node.children).find(
      (child): child is SVGRectElement => child.localName === "rect",
    ) ?? null
  );
}

function colorArrowMarker(
  svgDocument: Document,
  edge: Element,
  actor: DiagramActor,
  colors: Record<DiagramActor, string>,
): void {
  const markerEnd = edge.getAttribute("marker-end");
  const markerId = markerEnd?.match(/url\(#([^)]+)\)/)?.[1];
  if (!markerId) return;
  const marker = svgDocument.getElementById(markerId);
  if (!marker || !marker.parentElement) return;
  const coloredMarkerId = `${markerId}-rolla-${actor}`;
  if (!svgDocument.getElementById(coloredMarkerId)) {
    const coloredMarker = marker.cloneNode(true) as Element;
    coloredMarker.setAttribute("id", coloredMarkerId);
    for (const shape of coloredMarker.querySelectorAll<SVGElement>(
      "path, polygon, polyline",
    )) {
      shape.style.setProperty("fill", colors[actor], "important");
      shape.style.setProperty("stroke", colors[actor], "important");
    }
    marker.parentElement.append(coloredMarker);
  }
  edge.setAttribute("marker-end", `url(#${coloredMarkerId})`);
}


// A transition says who moves in a header band above what happens, and a decision is a one-line
// capsule. Both are written into the source before Mermaid lays the diagram out, so Mermaid makes
// room for them and routes its own arrows around them.
const BAND_LINE = new RegExp(`^\\s*(You|Opponent|Both|Result)\\s+${BAND_SPACER}\\s*$`);
// Drawn in a 24-unit box with a 2-unit line: a person, a shield, two crossing arrows, a flag.
const ACTOR_ICON: Record<DiagramActor, string> = {
  you: "M8 7a4 4 0 1 0 8 0a4 4 0 0 0-8 0M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2",
  opponent: "M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1-8.5 15a12 12 0 0 1-8.5-15a12 12 0 0 0 8.5-3",
  both: "M7 10h14l-4-4M17 14H3l4 4",
  result: "M5 21V4M5 5h13l-3 4l3 4H5",
};

/** Who moves, read from the first line a transition label was split into; null for any other label. */
function bandLine(label: Element): { actor: DiagramActor; paragraph: Element; name: Text; lineBreak: Element } | null {
  const paragraph = label.querySelector("foreignObject p");
  const name = paragraph?.firstChild;
  const lineBreak = name?.nextSibling as Element | null | undefined;
  if (!paragraph || !name || name.nodeType !== 3 || lineBreak?.localName !== "br") return null;
  const who = (name as Text).data.match(BAND_LINE)?.[1];
  const actor = who ? diagramActorFromText(`${who}:`) : null;
  return actor ? { actor, paragraph, name: name as Text, lineBreak } : null;
}

// The label becomes a small card: a band in the actor's colour with an icon and the actor's name,
// and under it what happens, in the diagram's ordinary text colour. The paddings here add up to the
// padding the label was laid out with (see the edge label rules in mermaid-draw.ts).
function buildActorBand(
  svgDocument: Document,
  label: Element,
  line: NonNullable<ReturnType<typeof bandLine>>,
  palette: DiagramPalette,
): void {
  const color = ACTOR_PALETTES[palette][line.actor];
  const card = BAND_CARD[palette];
  label.setAttribute("data-rolla-band", line.actor);
  for (const wrapper of label.querySelectorAll<HTMLElement>("foreignObject div, foreignObject span"))
    wrapper.style.setProperty("background-color", "transparent", "important");
  // The label was laid out a little wider than its words when the band needed the room; the card
  // takes that whole width, so it stays centred on its arrow.
  label.querySelector<HTMLElement>("foreignObject > div")?.style.setProperty("display", "block");
  const paragraph = line.paragraph as HTMLElement;
  paragraph.setAttribute(
    "style",
    `padding: 9px 10px; background-color: ${card.surface} !important; color: ${card.text} !important; border-radius: 8px; box-shadow: inset 0 0 0 1px ${color}; overflow: hidden; text-align: left;`,
  );
  const band = svgDocument.createElementNS(XHTML_NS, "span");
  band.setAttribute("class", "rolla-actor-band");
  band.setAttribute(
    "style",
    `display: flex; align-items: center; gap: 5px; margin: -9px -10px 5px; padding: 2px 10px; background-color: ${color} !important; color: ${ON_ACTOR[palette]} !important; font-weight: 700; white-space: nowrap;`,
  );
  const icon = svgDocument.createElementNS(SVG_NS, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "13");
  icon.setAttribute("height", "13");
  icon.setAttribute("aria-hidden", "true");
  // The page centres every svg in a diagram with auto margins; this one stays at the band's start.
  icon.setAttribute("style", "flex: none; margin: 0;");
  const shape = svgDocument.createElementNS(SVG_NS, "path");
  shape.setAttribute("d", ACTOR_ICON[line.actor]);
  shape.setAttribute(
    "style",
    `fill: none !important; stroke: ${ON_ACTOR[palette]} !important; stroke-width: 2px !important; stroke-linecap: round; stroke-linejoin: round;`,
  );
  icon.append(shape);
  band.append(icon, svgDocument.createTextNode(ACTOR_NAME[line.actor]));
  line.lineBreak.remove();
  paragraph.replaceChild(band, line.name);
}

const POSITION_TAG: Record<DiagramPalette, { start: string; onStart: string; foot: string; finish: string; unruled: string; unruledLine: string; surface: string; line: string }> = {
  screen: { start: "#d6ff62", onStart: "#16200d", foot: "#1d251e", finish: "#d6ff62", unruled: "#e8c66a", unruledLine: "#8a7434", surface: "#121712", line: "#4f5f51" },
  print: { start: "#141a12", onStart: "#ffffff", foot: "#eef1ec", finish: "#141a12", unruled: "#7a5a00", unruledLine: "#b08a2e", surface: "#ffffff", line: "#8c9a85" },
};
// Drawn like ACTOR_ICON: a flag, a question mark, a minus.
const FOOT_ICON = { finish: ACTOR_ICON.result, unruled: "M8 8.5a4 4 0 1 1 5.6 3.7c-1.1.5-1.6 1.2-1.6 2.6M12 19v.01", untaught: "M5 12h14" };
const FOOT_HEIGHT = 26;
/** What the reader added: outlined in dashes, with a pencil. The colours stay who moves. */
const YOURS: Record<DiagramPalette, { fill: string; edge: string; ink: string }> = {
  screen: { fill: "#eff1ed", edge: "#c8d3c6", ink: "#101410" },
  print: { fill: "#ffffff", edge: "#3a4636", ink: "#141a12" },
};
const PENCIL_ICON = "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z";
/** An arrow through a doorway, drawn like ACTOR_ICON. */
const WAY_IN_ICON = "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3";
/** How much of the cards under a folded system shows. */
const STACK_HEIGHT = 10;

/** On a system's frame: how far from its left edge its tab goes, where that is not the usual place (mermaid-routes.ts). */
export const SYSTEM_TAB_AT = "data-rolla-tab-at";
/** Where an open system's tab sits, from its frame's top left corner; about 7.4 units a letter. The screen's has a button in it. */
export function systemTab(title: string, palette: DiagramPalette): { x: number; y: number; width: number; height: number; lead: number } {
  const lead = palette === "screen" ? 28 : 12;
  return { x: 16, y: -13, width: Math.round(lead + title.length * 7.4 + 12), height: 26, lead };
}

/**
 * Marks what a chart built from data (src/shared/flow-chart.ts) says about its positions: a tag
 * where reading begins, and a strip along the foot of a card where a path stops or where no rule is
 * taught for choosing. The strip goes where a line was laid out for it, holding only the number of
 * its words in `feet`. A folded system is a card on a stack, with a button that goes inside it; an
 * open one is a frame with a tab. The tab of the system you are inside of leads back out.
 */
function decoratePositions(svg: string, palette: DiagramPalette, feet: string[]): string {
  if (![START_MARK, FOOT_MARK, SYSTEM_MARK, SYSTEM_ID, YOURS_MARK].some((mark) => svg.includes(mark))) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  const colors = POSITION_TAG[palette];
  const words = (x: number, y: number, size: number, fill: string, content: string) => {
    const text = svgDocument.createElementNS(SVG_NS, "text");
    text.setAttribute("x", String(x));
    text.setAttribute("y", String(y));
    text.setAttribute("style", `fill: ${fill} !important; font: 700 ${size}px Manrope, system-ui, sans-serif; text-anchor: start;`);
    text.textContent = content;
    return text;
  };
  const shape = (d: string, style: string, transform?: string) => {
    const path = svgDocument.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("style", style);
    if (transform) path.setAttribute("transform", transform);
    return path;
  };
  const line = (color: string, width: number) => `fill: none !important; stroke: ${color} !important; stroke-width: ${width}px !important; stroke-linecap: round; stroke-linejoin: round;`;
  const control = (element: Element, system: string, title: string, leave = false) => {
    element.setAttribute(leave ? "data-rolla-leave" : "data-rolla-system", system);
    element.setAttribute("role", "button");
    element.setAttribute("tabindex", "0");
    element.setAttribute("aria-label", `${leave ? "Leave" : "Go inside"} ${title}`);
  };
  const rounded = (width: number, height: number, radius: number) =>
    `M${radius} 0h${width - radius * 2}a${radius} ${radius} 0 0 1 ${radius} ${radius}v${height - radius * 2}a${radius} ${radius} 0 0 1-${radius} ${radius}h-${width - radius * 2}a${radius} ${radius} 0 0 1-${radius}-${radius}v-${height - radius * 2}a${radius} ${radius} 0 0 1 ${radius}-${radius}z`;
  /** The way in, at a folded system's top right corner: a small mark, and under the pointer a button that says so. */
  const wayIn = (right: number, top: number) => {
    const group = svgDocument.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "rolla-way-in");
    group.setAttribute("transform", `translate(${right} ${top})`);
    const quiet = svgDocument.createElementNS(SVG_NS, "g");
    quiet.setAttribute("class", "rolla-way-in-mark");
    quiet.append(
      shape(rounded(28, 24, 7), "fill: rgb(17 21 18 / 86%) !important; stroke: #71816d !important; stroke-width: 1px !important;", "translate(-28 0)"),
      shape(WAY_IN_ICON, line("#eff1ed", 2.4), "translate(-21.5 4.5) scale(0.62)"),
    );
    const full = svgDocument.createElementNS(SVG_NS, "g");
    full.setAttribute("class", "rolla-way-in-button");
    full.append(
      shape(rounded(94, 24, 7), "fill: #d6ff62 !important; stroke: none !important;", "translate(-94 0)"),
      words(-84, 16.5, 12, "#16200d", "Go inside"),
      shape(WAY_IN_ICON, line("#16200d", 2.6), "translate(-23 4.5) scale(0.62)"),
    );
    group.append(quiet, full);
    return group;
  };
  for (const node of svgDocument.querySelectorAll<SVGGElement>("g.node")) {
    const box = nodeContainerBox(node);
    const texts: Text[] = [];
    const walker = svgDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) texts.push(text as Text);
    const start = texts.find((text) => text.data.includes(START_MARK));
    const system = texts.find((text) => text.data.includes(SYSTEM_MARK));
    const foot = texts.find((text) => text.data.includes(FOOT_MARK));
    const yours = texts.find((text) => text.data.includes(YOURS_MARK));
    if (!box || (!start && !system && !foot && !yours)) continue;
    const [x, y, width, fullHeight] = ["x", "y", "width", "height"].map((name) => Number(box.getAttribute(name)));
    // The cards under a folded system show within its own outline, where arrows end.
    const height = fullHeight - (system ? STACK_HEIGHT : 0);
    if (start) {
      start.data = start.data.replace(START_MARK, "");
      const tag = svgDocument.createElementNS(SVG_NS, "g");
      tag.setAttribute("class", "rolla-start-tag");
      // Over the clip when there is one; otherwise across the card's top edge, clear of the name.
      tag.setAttribute("transform", `translate(${x + 10} ${node.classList.contains("rolla-has-clip") ? y + 10 : y - 10})`);
      tag.append(shape("M5 0h34a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5h-34a5 5 0 0 1-5-5v-10a5 5 0 0 1 5-5z", `fill: ${colors.start} !important; stroke: none !important;`), words(9, 14, 11, colors.onStart, "Start"));
      node.append(tag);
    }
    if (yours) {
      yours.data = yours.data.replace(YOURS_MARK, "");
      node.classList.add("rolla-yours");
      const tag = svgDocument.createElementNS(SVG_NS, "g");
      tag.setAttribute("class", "rolla-yours-tag");
      tag.setAttribute("transform", `translate(${x + 10 + (start ? 50 : 0)} ${node.classList.contains("rolla-has-clip") ? y + 10 : y - 10})`);
      tag.append(
        shape(rounded(60, 20, 5), `fill: ${YOURS[palette].fill} !important; stroke: ${YOURS[palette].edge} !important; stroke-width: 1px !important;`),
        shape(PENCIL_ICON, line(YOURS[palette].ink, 2.4), "translate(6 4) scale(0.5)"),
        words(23, 14, 11, YOURS[palette].ink, "Yours"),
      );
      box.style.setProperty("stroke", YOURS[palette].edge, "important");
      box.style.setProperty("stroke-dasharray", "5 4", "important");
      node.append(tag);
    }
    if (system) {
      system.data = system.data.replace(SYSTEM_MARK, "");
      const [, facts] = texts.slice(texts.indexOf(system)).filter((text) => text.data.trim());
      const last = texts.findLast((text) => text.data.trim());
      if (last) last.data = "\u00a0";
      if (facts?.parentNode) {
        const quiet = svgDocument.createElementNS(XHTML_NS, "span");
        quiet.setAttribute("style", `color: ${LEGEND_TEXT[palette]} !important; font-size: 12px; font-weight: 500;`);
        quiet.textContent = facts.data;
        facts.parentNode.replaceChild(quiet, facts);
      }
      box.setAttribute("height", String(height));
      const label = node.querySelector<SVGGElement>(":scope > g.label");
      label?.setAttribute("transform", `${label.getAttribute("transform") ?? ""} translate(0 5)`);
      label?.querySelector("p")?.setAttribute("style", "text-align: left;");
      for (const [drop, inset, sheet] of [[STACK_HEIGHT, 16, "far"], [STACK_HEIGHT / 2, 8, "near"]] as const) {
        const under = shape(`M${x + inset} ${y + height - 16}v${drop + 2}a14 14 0 0 0 14 14h${width - inset * 2 - 28}a14 14 0 0 0 14-14v-${drop + 2}z`, `fill: ${colors.surface} !important; stroke: ${colors.line} !important; stroke-width: 1px !important;`);
        under.setAttribute("class", `rolla-stack-${sheet}`);
        box.before(under);
      }
      node.classList.add("rolla-system");
      // Its pictures are of positions inside it, so it plays none of their clips itself.
      node.classList.remove("rolla-state-clip");
      for (const element of [node, ...node.querySelectorAll("[data-rolla-citation]")])
        for (const name of ["data-rolla-citation", "data-rolla-citation-token", "role", "tabindex"]) element.removeAttribute(name);
      control(node, node.id.match(new RegExp(`(${SYSTEM_ID}\\d+)`))?.[1] ?? "", system.data.trim());
      if (palette === "screen") node.append(wayIn(x + width - 9, y + 9));
    }
    if (foot) {
      const label = feet[Number(foot.data.replace(FOOT_MARK, ""))] ?? "";
      const kind = label === "Finish" ? "finish" : label.startsWith("No rule") ? "unruled" : "untaught";
      const color = kind === "finish" ? colors.finish : kind === "unruled" ? colors.unruled : LEGEND_TEXT[palette];
      const edge = kind === "unruled" ? colors.unruledLine : colors.line;
      if (kind === "unruled") box.style.setProperty("stroke", edge, "important");
      foot.data = "\u00a0";
      const footer = svgDocument.createElementNS(SVG_NS, "g");
      footer.setAttribute("class", `rolla-foot rolla-foot-${kind}`);
      footer.setAttribute("transform", `translate(${x} ${y + height - FOOT_HEIGHT})`);
      const inner = width - 1;
      footer.append(
        shape(`M0.5 0H${inner + 0.5}V${FOOT_HEIGHT - 14}a13.5 13.5 0 0 1-13.5 13.5H14a13.5 13.5 0 0 1-13.5-13.5z`, `fill: ${colors.foot} !important; stroke: ${edge} !important; stroke-width: 1px !important;`),
        shape(FOOT_ICON[kind], line(color, 2.4), "translate(13 6.5) scale(0.55)"),
        words(32, 17, 11.5, color, label),
      );
      node.append(footer);
    }
  }
  for (const frame of svgDocument.querySelectorAll<SVGGElement>(`g.cluster.${SYSTEM_ID}`)) {
    const box = nodeContainerBox(frame);
    const title = frame.querySelector(".cluster-label")?.textContent?.trim() ?? "";
    const system = frame.id.match(new RegExp(`(${SYSTEM_ID}\\d+)$`))?.[1];
    if (!box || !system) continue;
    // Drawn last, so arrows that enter the frame from above pass behind its tab.
    const tab = svgDocument.createElementNS(SVG_NS, "g");
    tab.setAttribute("class", "rolla-system-tab");
    const inside = frame.classList.contains(INSIDE_CLASS);
    frame.setAttribute("data-rolla-frame", system);
    const { x: usual, y, width, lead } = systemTab(title, palette);
    const x = Number(frame.getAttribute(SYSTEM_TAB_AT) ?? usual);
    tab.setAttribute("transform", `translate(${Number(box.getAttribute("x")) + x} ${Number(box.getAttribute("y")) + y})`);
    control(tab, system, title, inside);
    const lit = inside && palette === "screen";
    tab.append(
      shape(rounded(width, 26, 8), `fill: ${lit ? "#d6ff62" : colors.foot} !important; stroke: ${lit ? "#d6ff62" : colors.line} !important; stroke-width: 1px !important;`),
      ...(palette === "screen" ? [shape(inside ? "M19 12H5M11 18l-6-6 6-6" : WAY_IN_ICON, line(lit ? "#16200d" : LEGEND_TEXT[palette], 2.4), "translate(8 5.5) scale(0.62)")] : []),
      words(lead, 17.5, 12.5, lit ? "#16200d" : palette === "screen" ? "#eff1ed" : "#141a12", title),
    );
    (frame.closest("g.root") ?? parsed.root).append(tab);
  }
  return serializeDiagramSvg(parsed);
}

/**
 * Marks the moves the reader added: a pencil in the band, or before the move's own line when it
 * shares the arrow with moves from the instructional. True when the whole arrow is theirs.
 */
function markYourMoves(svgDocument: Document, label: Element, palette: DiagramPalette): boolean {
  const lines: Text[] = [];
  const walker = svgDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode())
    if ((text as Text).data.trim() && !text.parentElement?.closest(".rolla-actor-band")) lines.push(text as Text);
  const theirs = lines.filter((text) => text.data.includes(YOURS_MARK));
  if (!theirs.length) return false;
  const all = theirs.length === lines.length;
  for (const text of theirs) text.data = all ? text.data.replace(YOURS_MARK, "") : text.data.replace(new RegExp(`•?\\s*${YOURS_MARK}`), "✎ ");
  const band = label.querySelector(".rolla-actor-band");
  if (!all || !band) return all;
  const icon = svgDocument.createElementNS(SVG_NS, "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", width: "12", height: "12", "aria-label": "Added by you", style: "flex: none; margin: 0 0 0 auto;" })) icon.setAttribute(name, value);
  const pencil = svgDocument.createElementNS(SVG_NS, "path");
  pencil.setAttribute("d", PENCIL_ICON);
  pencil.setAttribute("style", `fill: none !important; stroke: ${ON_ACTOR[palette]} !important; stroke-width: 2.4px !important; stroke-linecap: round; stroke-linejoin: round;`);
  icon.append(pencil);
  band.append(icon);
  return true;
}

function decorateActorTransitions(svg: string, palette: DiagramPalette): string {
  const colors = ACTOR_PALETTES[palette];
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  let decorated = false;
  const labels = Array.from(
    svgDocument.querySelectorAll<SVGGElement>(".edgeLabel"),
  );
  // Mermaid's generated IDs differ between diagram types and releases. Keep
  // the ID lookup when it is available, but pair labels with edge paths by
  // render order as a reliable fallback. A missing ID must not stop label
  // colouring: that was making the whole ownership palette disappear.
  const edgePaths = Array.from(
    svgDocument.querySelectorAll<SVGElement>(".edgePath, .edgePaths > [id]"),
  );
  for (const [index, label] of labels.entries()) {
    const band = bandLine(label);
    const actor = band?.actor ?? diagramActorFromText(label.textContent ?? "");
    if (!actor) continue;
    decorated = true;
    label.setAttribute("data-rolla-actor", actor);
    if (band) buildActorBand(svgDocument, label, band, palette);
    // A label that was not split (the plain-text renderer, or an arrow written another way) keeps
    // its "Opponent: …" wording, coloured as a whole.
    else
      for (const text of label.querySelectorAll<SVGElement>(
        "text, tspan, foreignObject, foreignObject *",
      )) {
        text.style.setProperty("color", colors[actor], "important");
        text.style.setProperty("fill", colors[actor], "important");
      }
    const yours = markYourMoves(svgDocument, label, palette);
    // Mermaid stores the link identifier on the edge-label group itself. Older
    // versions put it on a descendant, so retain that fallback for saved SVGs.
    const edgeId =
      label.getAttribute("data-id") ??
      label.querySelector("[data-id]")?.getAttribute("data-id");
    const edge =
      (edgeId
        ? Array.from(
            svgDocument.querySelectorAll<SVGElement>("[id], [data-id]"),
          ).find(
            (element) =>
              element.getAttribute("id") === edgeId ||
              element.getAttribute("data-id") === edgeId,
          )
        : undefined) ?? edgePaths[index];
    if (!edge) continue;
    edge.setAttribute("data-rolla-actor", actor);
    const drawableEdges = edge.matches(drawableEdgeSelector)
      ? [edge]
      : Array.from(edge.querySelectorAll<SVGElement>(drawableEdgeSelector));
    for (const drawableEdge of drawableEdges) {
      drawableEdge.setAttribute("data-rolla-actor", actor);
      drawableEdge.style.setProperty(
        "stroke",
        colors[actor],
        "important",
      );
      drawableEdge.style.setProperty("stroke-width", "2px", "important");
      if (yours) drawableEdge.style.setProperty("stroke-dasharray", "6 6", "important");
      if (actor === "result")
        drawableEdge.style.setProperty("stroke-dasharray", "7 4", "important");
      colorArrowMarker(svgDocument, drawableEdge, actor, colors);
    }
  }
  return decorated ? serializeDiagramSvg(parsed) : svg;
}

/** What the lines in a chart mean, in the order they are explained. */
export function lineKey(actors: DiagramActor[], palette: DiagramPalette, yours: boolean): { words: string; color: string; dashes: string | null }[] {
  const items = actors.map((actor) => ({ words: ACTOR_LEGEND[actor], color: ACTOR_PALETTES[palette][actor], dashes: actor === "result" ? "5 4" : null }));
  return yours ? [...items, { words: "Added by you", color: YOURS[palette].edge, dashes: "5 4" }] : items;
}

// The key as part of the drawing, for paper: one quiet row under it, wrapped when it is narrow. On
// screen the key stays in the corner while the drawing moves (chart-key.tsx).
function embedActorLegend(svg: string, actors: DiagramActor[], palette: DiagramPalette, yours: boolean): string {
  if (!actors.length) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  const root = parsed.root;
  const namespace = "http://www.w3.org/2000/svg";
  const viewBox = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(/\s+/)
    .map(Number);
  if (viewBox.length !== 4 || viewBox.some((value) => !Number.isFinite(value)))
    return svg;
  const [x, y, width, height] = viewBox;
  const rowHeight = 22;
  const inset = 14;
  const legend = svgDocument.createElementNS(namespace, "g");
  legend.setAttribute("class", "diagram-actor-legend-svg");
  legend.setAttribute("aria-label", "What the arrow colours mean");
  let column = 0;
  let row = 0;
  for (const { words, color, dashes } of lineKey(actors, palette, yours)) {
    // About 6.4 units a letter at this size; close enough to keep items apart.
    const itemWidth = 26 + words.length * 6.4 + 22;
    if (column > 0 && column + itemWidth > width - inset * 2) {
      column = 0;
      row += 1;
    }
    const item = svgDocument.createElementNS(namespace, "g");
    item.setAttribute("transform", `translate(${column} ${row * rowHeight})`);
    const line = svgDocument.createElementNS(namespace, "line");
    line.setAttribute("x1", "0");
    line.setAttribute("x2", "18");
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", "2.5");
    line.setAttribute("stroke-linecap", "round");
    if (dashes) line.setAttribute("stroke-dasharray", dashes);
    const text = svgDocument.createElementNS(namespace, "text");
    text.setAttribute("x", "26");
    text.setAttribute("y", "4");
    text.setAttribute("fill", LEGEND_TEXT[palette]);
    text.setAttribute("font-size", "12");
    text.setAttribute("font-weight", "600");
    text.setAttribute("font-family", "Manrope, system-ui, sans-serif");
    text.textContent = words;
    item.append(line, text);
    legend.append(item);
    column += itemWidth;
  }
  const legendHeight = (row + 1) * rowHeight;
  legend.setAttribute("transform", `translate(${x + inset} ${y + height + 14})`);
  root.append(legend);
  root.setAttribute(
    "viewBox",
    `${x} ${y} ${width} ${height + legendHeight + 12}`,
  );
  return serializeDiagramSvg(parsed);
}

function decorateDiagramCitations(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  let decorated = false;
  const citationId = (value: string | null): string | null =>
    value?.match(/(?:citation:|CITATION_)([A-Za-z0-9_-]+)/i)?.[1] ?? null;

  // Mermaid normally preserves Markdown links as SVG anchors. Turn its custom
  // citation scheme into an explicit interaction target rather than navigating
  // to an inert URL.
  for (const link of svgDocument.querySelectorAll<SVGAElement>(
    "a[href], a[xlink\\:href]",
  )) {
    const id = citationId(
      link.getAttribute("href") ?? link.getAttribute("xlink:href"),
    );
    if (!id) continue;
    link.setAttribute("data-rolla-citation", id);
    link.setAttribute("role", "button");
    link.setAttribute("tabindex", "0");
    decorated = true;
  }

  // Some Mermaid label modes render raw citation text inside a foreignObject.
  // The surrounding element contains the *entire* state label, so replacing
  // its textContent with a play icon also deletes the state name. Mark the
  // label for interaction, while removing only the citation-token text node.
  const tokenPattern =
    /\s*(?:\[▶\]\(citation:[A-Za-z0-9_-]+\)|citation:[A-Za-z0-9_-]+|CITATION_[A-Za-z0-9_-]+)\s*/gi;
  for (const element of svgDocument.querySelectorAll<SVGElement>(
    "text, foreignObject *",
  )) {
    const id = citationId(element.textContent);
    if (!id || element.closest("[data-rolla-citation]")) continue;
    element.setAttribute("data-rolla-citation", id);
    element.setAttribute("data-rolla-citation-token", "true");
    element.setAttribute("role", "button");
    element.setAttribute("tabindex", "0");
    // A state with a clip plays it from anywhere on its card, not only from its text.
    const state = element.closest("g.node");
    if (state && !state.hasAttribute("data-rolla-citation")) {
      state.setAttribute("data-rolla-citation", id);
      state.setAttribute("role", "button");
      state.setAttribute("tabindex", "0");
      state.classList.add("rolla-state-clip");
      element.removeAttribute("role");
      element.removeAttribute("tabindex");
    }
    const textWalker = svgDocument.createTreeWalker(
      element,
      NodeFilter.SHOW_TEXT,
    );
    const textNodes: Text[] = [];
    for (let text = textWalker.nextNode(); text; text = textWalker.nextNode())
      textNodes.push(text as Text);
    for (const text of textNodes)
      text.data = text.data.replace(tokenPattern, " ");
    decorated = true;
  }
  return decorated ? serializeDiagramSvg(parsed) : svg;
}

function decorateDiagramNodeCopyButtons(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  const namespace = "http://www.w3.org/2000/svg";

  for (const node of svgDocument.querySelectorAll<SVGGElement>("g.node")) {
    const text =
      node.querySelector(".label")?.textContent?.replace(/\s+/g, " ").trim() ??
      node.textContent?.replace(/\s+/g, " ").trim();
    const box = nodeContainerBox(node);
    if (!text || !box || node.classList.contains("rollaJunction") || node.classList.contains("rolla-system") || node.querySelector("[data-rolla-copy-node]")) continue;

    const x = Number(box.getAttribute("x"));
    const y = Number(box.getAttribute("y"));
    const width = Number(box.getAttribute("width"));
    if (![x, y, width].every(Number.isFinite)) continue;

    const button = svgDocument.createElementNS(namespace, "g");
    button.setAttribute("class", "diagram-node-copy");
    button.setAttribute("data-rolla-copy-node", text);
    button.setAttribute("role", "button");
    button.setAttribute("tabindex", "0");
    button.setAttribute("aria-label", "Copy box content");
    button.setAttribute("transform", `translate(${x + width - 11} ${y + 11})`);
    const title = svgDocument.createElementNS(namespace, "title");
    title.textContent = "Copy box content";
    const background = svgDocument.createElementNS(namespace, "circle");
    background.setAttribute("r", "8");
    const icon = svgDocument.createElementNS(namespace, "path");
    // Two overlapping sheets: the front one whole, and only the top and left
    // edges of the one behind it.
    icon.setAttribute("d", "M-1.5-1.5h5.5v5.5h-5.5z M-1.5 1.5H-4V-4h5.5v2.5");
    button.append(title, background, icon);
    node.append(button);
  }
  return serializeDiagramSvg(parsed);
}

export function normalizeMermaidSource(source: string): string {
  // Model output occasionally serializes line breaks twice ("\\n"). Mermaid
  // then treats the entire diagram as one line and displays the escape text.
  // Markdown links in state-diagram edge labels can cause Mermaid to emit
  // malformed SVG. Keep the citation identifier as plain label text instead;
  // decorateDiagramCitations turns it into the same clickable play marker
  // after Mermaid has produced valid SVG.
  return addFlowchartStartMarker(
    namespaceCollidingMermaidSubgraphs(
      source
        .replace(/\\(?:r\\)?n/g, "\n")
        // Mermaid's state-diagram renderer can produce malformed SVG when labels
        // contain Markdown links. Keep a safe token, then restore the interaction
        // only after Mermaid has generated the SVG.
        // Match only the citation control itself. A broad Markdown-link matcher
        // can begin at Mermaid's node opener (`A["...") and consume the whole
        // node up to a nested citation link, leaving invalid Mermaid behind.
        .replace(/\[▶\]\(\s*citation:([A-Za-z0-9_-]+)\s*\)/gi, "CITATION_$1")
        .replace(/citation:([A-Za-z0-9_-]+)/gi, "CITATION_$1")
        // Mermaid link support differs by diagram type; retain the label but never
        // send Markdown link syntax to the renderer.
        .replace(/\[([^[]\]\r\n]*)\]\([^)\r\n]*\)/g, "$1"),
    ),
  );
}

// Mermaid lays the diagram out before the clips are put in. Each state with a clip is first drawn
// with invisible placeholder text above its name: seven words, each too long to share a line, so
// they take seven lines and stretch the state to its full width. The clip's frame then goes where
// that text was (measureStateMedia reads how tall it came out), which keeps neighbouring states,
// decisions and arrows clear of it. The first of the words is the state's clip marker, moved up
// from the end of its name so the name is laid out at its real length.
const PREVIEW_SPACER = "ROLLA_PREVIEW_SPACE";
const PREVIEW_LINES = 7;
/** Clear space between a state's clip and its name, in diagram units. */
const MEDIA_GAP = 11;
/** How far a card's name is moved left of where Mermaid put it, to sit 14 units from the edge. */
const LABEL_SHIFT = 10;
const CITATION_TOKEN = /CITATION_([A-Za-z0-9_-]+)/g;

export function reserveMermaidPreviewSpace(source: string): string {
  return source.replace(
    /(\b[A-Za-z][\w-]*\s*\[\s*")([^"\r\n]*CITATION_[A-Za-z0-9_-]+[^"\r\n]*)("\s*\])/g,
    (declaration, opener: string, label: string, closer: string) => {
      if (label.includes(PREVIEW_SPACER)) return declaration;
      const markers = label.match(CITATION_TOKEN) ?? [];
      const name = label.replace(CITATION_TOKEN, "").replace(/\s+/g, " ").trim();
      const spacers = Array.from({ length: Math.max(1, PREVIEW_LINES - markers.length) }, () => PREVIEW_SPACER);
      return `${opener}${[...markers, ...spacers].join(" ")}<br/>${name}${closer}`;
    },
  );
}

/**
 * Lays a drawing out off screen at its natural size, one viewBox unit to a pixel, so its parts can
 * be measured. `measure` gets the drawing and how many viewBox units a pixel is on each axis.
 */
export function withLaidOutSvg<T>(svg: string, fallback: T, measure: (root: SVGSVGElement, scaleX: number, scaleY: number) => T): T {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none";
  host.innerHTML = svg;
  document.body.append(host);
  try {
    const root = host.querySelector("svg");
    const viewBox = root?.viewBox.baseVal;
    if (!root || !viewBox || !viewBox.width || !viewBox.height) return fallback;
    root.setAttribute("width", String(viewBox.width));
    root.setAttribute("height", String(viewBox.height));
    root.style.maxWidth = "none";
    const frame = root.getBoundingClientRect();
    if (!frame.width || !frame.height) return fallback;
    return measure(root, viewBox.width / frame.width, viewBox.height / frame.height);
  } finally {
    host.remove();
  }
}

/**
 * Notes on each state how much room the placeholder text kept above its name (data-rolla-media,
 * in diagram units from the top of the state), for the clip that goes there. Run on a fresh
 * drawing, while the placeholder text is still in it.
 */
export function measureStateMedia(svg: string): string {
  if (!svg.includes(PREVIEW_SPACER)) return svg;
  // For each state: how far below its top edge the placeholder text ends, and how tall that text is.
  type Room = { below: number; tall: number };
  const rooms = withLaidOutSvg(svg, new Map<string, Room>(), (root, _scaleX, scaleY) => {
    const found = new Map<string, Room>();
    for (const node of root.querySelectorAll<SVGGElement>("g.node[id]")) {
      const box = nodeContainerBox(node);
      if (!box) continue;
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!(text as Text).data.includes(PREVIEW_SPACER)) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        const placeholder = range.getBoundingClientRect();
        const below = (placeholder.bottom - box.getBoundingClientRect().top) * scaleY;
        if (below > 24) found.set(node.id, { below: Math.round(below), tall: Math.round(placeholder.height * scaleY) });
        break;
      }
    }
    return found;
  });
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  for (const node of parsed.document.querySelectorAll("g.node[id]")) {
    if (!node.textContent?.includes(PREVIEW_SPACER)) continue;
    node.classList.add("rolla-has-clip");
    const room = rooms.get(node.getAttribute("id") ?? "");
    if (!room) continue;
    node.setAttribute("data-rolla-media", String(room.below));
    // Swap the placeholder text for an empty block of the same height. Taking the text away alone
    // would let its lines collapse and the name slide up under the clip.
    const walker = parsed.document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!(text as Text).data.includes(PREVIEW_SPACER)) continue;
      const parent = text.parentNode;
      if (!parent || (parent as Element).namespaceURI !== XHTML_NS) break;
      const block = parsed.document.createElementNS(XHTML_NS, "span");
      block.setAttribute("style", `display: block; height: ${room.tall}px;`);
      // The clip marker goes with the placeholder text, so the state is told here which clip
      // it plays. The whole card plays it.
      const [clip, ...more] = [...(text as Text).data.matchAll(CITATION_TOKEN)].map((token) => token[1]);
      // A folded system shows pictures of several positions in it.
      if (node.textContent?.includes(SYSTEM_MARK)) {
        if (clip) node.setAttribute("data-rolla-album", [clip, ...more].join(" "));
      } else if (clip) {
        node.setAttribute("data-rolla-citation", clip);
        node.setAttribute("role", "button");
        node.setAttribute("tabindex", "0");
        node.classList.add("rolla-state-clip");
      }
      const lineBreak = text.nextSibling;
      if (lineBreak && (lineBreak as Element).localName === "br") lineBreak.remove();
      parent.replaceChild(block, text);
      break;
    }
    // Mermaid pads a state twice as much at the sides as above and below. A card's name is set
    // from the left, so move it out to the same inset as the clip's caption.
    const label = node.querySelector(":scope > g.label");
    const shift = label?.getAttribute("transform")?.match(/^translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)$/);
    if (label && shift) label.setAttribute("transform", `translate(${Number(shift[1]) - LABEL_SHIFT}, ${shift[2]})`);
  }
  return serializeDiagramSvg(parsed);
}

function removeMermaidPreviewSpacers(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const walker = parsed.document.createTreeWalker(
    parsed.document,
    NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.data.includes(PREVIEW_SPACER))
      text.data = text.data.replaceAll(PREVIEW_SPACER, "");
  }
  return serializeDiagramSvg(parsed);
}

export function hasWellFormedSvg(svg: string): boolean {
  // Mermaid uses foreignObject labels in flowcharts. Chromium renders those
  // SVGs correctly, even when XML parsing reports a strictness issue, so
  // rejecting them here turns valid diagrams into a false render failure.
  // Its error documents do not begin with an SVG root.
  return /^\s*<svg(?:\s|>)/i.test(svg) && !/<parsererror\b/i.test(svg);
}

export function classicFlowchartSource(source: string): string | null {
  // Mermaid's newer flowchart renderer is more capable, but large generated
  // diagrams with many HTML labels can fail during layout in Chromium. Its
  // established `graph` renderer accepts the same flowchart syntax and is a
  // useful, deliberately conservative retry path.
  const classic = source.replace(
    /^(\s*)flowchart(\s+(?:TB|TD|BT|RL|LR)\b)/im,
    "$1graph$2",
  );
  return classic === source ? null : classic;
}

export function decorateMermaidSvg(
  svg: string,
  actors: DiagramActor[],
  palette: DiagramPalette = "screen",
  feet: string[] = [],
  withKey = palette === "print",
): string {
  // Decorations are conveniences, never a reason to hide a diagram that
  // Mermaid itself successfully rendered. Return the original SVG if an SVG
  // variation from Mermaid cannot be safely post-processed.
  try {
    const drawn = decorateDiagramNodeCopyButtons(
      decoratePositions(
        decorateDiagramCitations(
          decorateActorTransitions(
            removeMermaidPreviewSpacers(svg),
            palette,
          ),
        ),
        palette,
        feet,
      ),
    );
    const decorated = withKey ? embedActorLegend(drawn, actors, palette, svg.includes(YOURS_MARK)) : drawn;
    return hasWellFormedSvg(decorated) ? decorated : svg;
  } catch {
    return svg;
  }
}

type MermaidEvidenceReference = { citation: Citation; stateLabel: string };
export type MermaidStatePreview = { frameUrl: string };

export function mermaidEvidenceReferences(
  source: string,
  citationsById: Map<string, Citation>,
): MermaidEvidenceReference[] {
  const references: MermaidEvidenceReference[] = [];
  const seen = new Set<string>();
  // Match every explicit rectangle declaration, including nodes introduced on
  // a transition line (`A --> B["…"]`). The former line-start matcher skipped
  // exactly those states in large generated diagrams.
  for (const node of source.matchAll(
    /\b([A-Za-z][\w-]*)\s*\[\s*"([^"\r\n]*)"\s*\]/g,
  )) {
    const stateLabel = node[2]
      .replace(new RegExp(`${START_MARK}|${YOURS_MARK}|<br\\s*/?>\\s*${FOOT_MARK}.*$`, "g"), "")
      .replace(/<br\s*\/?>(?:\s*)/gi, " ")
      .replace(/CITATION_[A-Za-z0-9_-]+/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    for (const match of node[2].matchAll(/CITATION_([A-Za-z0-9_-]+)/gi)) {
      const citation = citationsById.get(match[1]);
      if (!citation) continue;
      const key = `${citation.videoId}:${citation.startMs}:${node[1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      references.push({ citation, stateLabel });
    }
  }
  return references;
}

/** Pictures of positions inside a folded system, side by side: one large, the others beside it. */
function embedAlbum(node: SVGGElement, frameUrls: Map<string, MermaidStatePreview>): void {
  const box = nodeContainerBox(node);
  const pictures = (node.getAttribute("data-rolla-album") ?? "").split(" ").flatMap((clip) => frameUrls.get(clip)?.frameUrl ?? []);
  const height = Number(node.getAttribute("data-rolla-media")) - MEDIA_GAP;
  if (!box || !pictures.length || !(height > 0)) return;
  const [x, y, width] = [Number(box.getAttribute("x")) + 1, Number(box.getAttribute("y")) + 1, Number(box.getAttribute("width")) - 2];
  const gap = 2;
  const large = pictures.length > 1 ? Math.round(width * 0.64) : width;
  const small = (height - gap * (pictures.length - 2)) / Math.max(1, pictures.length - 1);
  const media = node.ownerDocument.createElementNS(SVG_NS, "g");
  media.setAttribute("class", "rolla-state-media rolla-album");
  for (const [index, url] of pictures.entries()) {
    const image = node.ownerDocument.createElementNS(SVG_NS, "image");
    const place = index
      ? { x: x + large + gap, y: y + (index - 1) * (small + gap), width: width - large - gap, height: small }
      : { x, y, width: large, height };
    for (const [name, value] of Object.entries(place)) image.setAttribute(name, String(value));
    image.setAttribute("preserveAspectRatio", "xMidYMid slice");
    image.setAttribute("href", url);
    const corner = [index ? 0 : 13, index === 1 || pictures.length === 1 ? 13 : 0];
    image.setAttribute("style", `clip-path: inset(0 round ${corner[0]}px ${corner[1]}px 0 0)`);
    media.append(image);
  }
  box.after(media);
}

/**
 * Puts each state's clip in the top of its card: the frame edge to edge under the card's rounded
 * corners, and over its foot what to watch and where in the video it is. The whole card plays the
 * clip. A drawing made without room for clips is returned as it is.
 */
export function embedMermaidStateFrames(
  svg: string,
  references: MermaidEvidenceReference[],
  frameUrls: Map<string, MermaidStatePreview>,
): string {
  if (!references.length || !frameUrls.size) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  for (const node of svgDocument.querySelectorAll<SVGGElement>("g.node[data-rolla-album]")) embedAlbum(node, frameUrls);
  const claimedNodes = new Set<Element>();
  for (const reference of references) {
    const citationId = reference.citation.id;
    const resources = citationId ? frameUrls.get(citationId) : undefined;
    if (!citationId || !resources) continue;
    const node = [
      ...svgDocument.querySelectorAll<SVGGElement>("g.node[data-rolla-citation]"),
    ].find(
      (element) => element.getAttribute("data-rolla-citation") === citationId && !claimedNodes.has(element),
    );
    const box = node ? nodeContainerBox(node) : null;
    if (!node || !box || node.querySelector("[data-rolla-video-preview]")) continue;
    const x = Number(box.getAttribute("x"));
    const y = Number(box.getAttribute("y"));
    const width = Number(box.getAttribute("width"));
    const height = Number(box.getAttribute("height"));
    if (![x, y, width, height].every(Number.isFinite) || height < 60) continue;
    // The room measured for the clip; without a measurement, a 16:9 frame that leaves the name clear.
    const reserved = Number(node.getAttribute("data-rolla-media"));
    const mediaHeight = Math.max(
      40,
      Number.isFinite(reserved) && reserved > 0
        ? reserved - MEDIA_GAP
        : Math.min((width * 9) / 16, height - 56),
    );
    const title = reference.citation.label ?? reference.stateLabel;
    node.setAttribute("aria-label", `Play clip: ${title}`);
    const media = svgDocument.createElementNS(SVG_NS, "g");
    media.setAttribute("class", "rolla-state-media");
    // The card's outline is half a unit inside its edge; the frame stays inside that line.
    const inset = 1;
    const image = svgDocument.createElementNS(SVG_NS, "image");
    image.setAttribute("x", String(x + inset));
    image.setAttribute("y", String(y + inset));
    image.setAttribute("width", String(width - inset * 2));
    image.setAttribute("height", String(mediaHeight));
    image.setAttribute("preserveAspectRatio", "xMidYMid slice");
    image.setAttribute("href", resources.frameUrl);
    image.setAttribute("data-rolla-video-preview", citationId);
    image.setAttribute("style", "clip-path: inset(0 round 13px 13px 0 0)");
    // What to watch and when, over a shade at the foot of the frame. HTML, so a long title is cut
    // with an ellipsis instead of running out of the card.
    const captionHeight = 40;
    const caption = svgDocument.createElementNS(SVG_NS, "foreignObject");
    caption.setAttribute("class", "rolla-state-caption");
    caption.setAttribute("x", String(x + inset));
    caption.setAttribute("y", String(y + inset + mediaHeight - captionHeight));
    caption.setAttribute("width", String(width - inset * 2));
    caption.setAttribute("height", String(captionHeight));
    caption.setAttribute("style", "pointer-events: none");
    const strip = svgDocument.createElementNS(XHTML_NS, "div");
    strip.setAttribute(
      "style",
      'box-sizing: border-box; height: 100%; padding: 0 12px 8px 14px; display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; background: linear-gradient(rgb(17 21 18 / 0%), rgb(17 21 18 / 88%)); font: 400 11px/14px "DM Mono", ui-monospace, monospace; color: #eff1ed;',
    );
    const watch = svgDocument.createElementNS(XHTML_NS, "span");
    // The colour is set on each piece: the drawing's own rules colour every span in it.
    watch.setAttribute("style", "min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #eff1ed;");
    watch.textContent = title;
    const at = svgDocument.createElementNS(XHTML_NS, "span");
    at.setAttribute("style", "flex: none; color: #c8d3c6;");
    at.textContent = time(reference.citation.startMs);
    strip.append(watch, at);
    caption.append(strip);
    // A play mark that shows when the pointer is over the card (styled in styles.css).
    const play = svgDocument.createElementNS(SVG_NS, "g");
    play.setAttribute("class", "rolla-state-play");
    play.setAttribute("opacity", "0");
    play.setAttribute("transform", `translate(${x + width / 2} ${y + inset + mediaHeight / 2 - 4})`);
    const badge = svgDocument.createElementNS(SVG_NS, "circle");
    badge.setAttribute("r", "17");
    const triangle = svgDocument.createElementNS(SVG_NS, "path");
    triangle.setAttribute("d", "M-4.5-7 L7.5 0 L-4.5 7 Z");
    play.append(badge, triangle);
    media.append(image, caption, play);
    // Under the copy button and after the card's outline, so the outline's corners stay on top
    // of nothing and the button stays clickable.
    box.after(media);
    claimedNodes.add(node);
  }
  return serializeDiagramSvg(parsed);
}

/** The same drawing as pictures only, for where no clips play: nothing in it says or does "play". */
export function withoutClips(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  for (const mark of parsed.document.querySelectorAll(".rolla-state-play")) mark.remove();
  for (const element of parsed.document.querySelectorAll("[data-rolla-citation]")) {
    element.classList.remove("rolla-state-clip");
    for (const name of ["data-rolla-citation", "data-rolla-citation-token", "role", "tabindex", "aria-label"]) element.removeAttribute(name);
  }
  return serializeDiagramSvg(parsed);
}
