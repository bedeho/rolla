import type { Citation } from "../../shared/types";
import { diagramActorFromText, type DiagramActor } from "../../shared/diagram-actors";
import { addFlowchartStartMarker, namespaceCollidingMermaidSubgraphs } from "../../shared/mermaid";

/** "screen" for the app's dark canvas; "print" for black on white paper. */
export type DiagramPalette = "screen" | "print";

const ACTOR_PALETTES: Record<DiagramPalette, Record<DiagramActor, string>> = {
  screen: {
    you: "#4DB8FF",
    opponent: "#FF9A4D",
    both: "#C69BFF",
    result: "#B8C0CC",
  },
  // The same hues, dark enough to read on white and to stay apart when printed.
  print: {
    you: "#0B6BB0",
    opponent: "#C2560A",
    both: "#7340BD",
    result: "#555E6B",
  },
};

const LEGEND_COLORS: Record<DiagramPalette, { fill: string; stroke: string }> = {
  screen: { fill: "#172017", stroke: "#475445" },
  print: { fill: "#FFFFFF", stroke: "#9AA693" },
};

const ACTOR_LEGEND: Record<DiagramActor, string> = {
  you: "You initiate",
  opponent: "Opponent initiates",
  both: "Contested / simultaneous",
  result: "Result / automatic consequence",
};

const drawableEdgeSelector = "path, line, polyline";

type ParsedSvg = { document: Document; root: SVGSVGElement };

function parseDiagramSvg(svg: string): ParsedSvg | null {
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

const serializeDiagramSvg = ({ root }: ParsedSvg): string =>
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

function decorateActorTransitions(svg: string, colors: Record<DiagramActor, string>): string {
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
    const actor = diagramActorFromText(label.textContent ?? "");
    if (!actor) continue;
    decorated = true;
    label.setAttribute("data-rolla-actor", actor);
    for (const text of label.querySelectorAll<SVGElement>(
      "text, tspan, foreignObject, foreignObject *",
    )) {
      text.style.setProperty("color", colors[actor], "important");
      text.style.setProperty("fill", colors[actor], "important");
    }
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
      drawableEdge.style.setProperty("stroke-width", "2.7px", "important");
      if (actor === "result")
        drawableEdge.style.setProperty("stroke-dasharray", "7 4", "important");
      colorArrowMarker(svgDocument, drawableEdge, actor, colors);
    }
  }
  return decorated ? serializeDiagramSvg(parsed) : svg;
}

function embedActorLegend(svg: string, actors: DiagramActor[], palette: DiagramPalette): string {
  const colors = ACTOR_PALETTES[palette];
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
  const rowHeight = 20;
  const legendHeight = actors.length * rowHeight + 18;
  const legend = svgDocument.createElementNS(namespace, "g");
  legend.setAttribute("class", "diagram-actor-legend-svg");
  legend.setAttribute("aria-label", "Transition ownership legend");
  legend.setAttribute("transform", `translate(${x + 14} ${y + height + 12})`);
  const background = svgDocument.createElementNS(namespace, "rect");
  background.setAttribute("x", "-8");
  background.setAttribute("y", "-7");
  background.setAttribute("width", String(Math.max(160, width - 12)));
  background.setAttribute("height", String(legendHeight));
  background.setAttribute("rx", "5");
  background.setAttribute("fill", LEGEND_COLORS[palette].fill);
  background.setAttribute("stroke", LEGEND_COLORS[palette].stroke);
  legend.append(background);
  for (const [index, actor] of actors.entries()) {
    const item = svgDocument.createElementNS(namespace, "g");
    item.setAttribute("transform", `translate(0 ${index * rowHeight + 7})`);
    const line = svgDocument.createElementNS(namespace, "line");
    line.setAttribute("x1", "0");
    line.setAttribute("x2", "18");
    line.setAttribute("stroke", colors[actor]);
    line.setAttribute("stroke-width", "3");
    if (actor === "result") line.setAttribute("stroke-dasharray", "7 4");
    const text = svgDocument.createElementNS(namespace, "text");
    text.setAttribute("x", "25");
    text.setAttribute("y", "4");
    text.setAttribute("fill", colors[actor]);
    text.setAttribute("font-size", "13");
    text.setAttribute("font-family", "system-ui, sans-serif");
    text.textContent = ACTOR_LEGEND[actor];
    item.append(line, text);
    legend.append(item);
  }
  root.setAttribute(
    "viewBox",
    `${x} ${y} ${width} ${height + legendHeight + 8}`,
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
    link.style.setProperty("cursor", "pointer");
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
    element.style.setProperty("cursor", "pointer");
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
    if (!text || !box || node.querySelector("[data-rolla-copy-node]")) continue;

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

// Mermaid calculates node positions before we embed the media previews. Reserve
// a deliberately invisible label area first, then replace that area with the
// preview once the SVG exists. This keeps adjacent nodes, decision diamonds,
// and connectors outside the preview's footprint.
const PREVIEW_SPACER = "ROLLA_PREVIEW_SPACE";
const PREVIEW_SPACER_LINES = Array.from(
  { length: 10 },
  () => `<br/>${PREVIEW_SPACER}`,
).join("");

export function reserveMermaidPreviewSpace(source: string): string {
  return source.replace(
    /(\b[A-Za-z][\w-]*\s*\[\s*"[^"\r\n]*CITATION_[A-Za-z0-9_-]+[^"\r\n]*)("\s*\])/g,
    (declaration, label: string, closer: string) => {
      if (label.includes(PREVIEW_SPACER)) return declaration;
      return `${label}${PREVIEW_SPACER_LINES}${closer}`;
    },
  );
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
): string {
  // Decorations are conveniences, never a reason to hide a diagram that
  // Mermaid itself successfully rendered. Return the original SVG if an SVG
  // variation from Mermaid cannot be safely post-processed.
  try {
    const decorated = embedActorLegend(
      decorateDiagramNodeCopyButtons(
        decorateDiagramCitations(
          decorateActorTransitions(
            removeMermaidPreviewSpacers(svg),
            ACTOR_PALETTES[palette],
          ),
        ),
      ),
      actors,
      palette,
    );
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

export function embedMermaidStateFrames(
  svg: string,
  references: MermaidEvidenceReference[],
  frameUrls: Map<string, MermaidStatePreview>,
): string {
  if (!references.length || !frameUrls.size) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  const namespace = "http://www.w3.org/2000/svg";
  const claimedNodes = new Set<Element>();
  for (const reference of references) {
    const citationId = reference.citation.id;
    const resources = citationId ? frameUrls.get(citationId) : undefined;
    if (!citationId || !resources) continue;
    const marker = [
      ...svgDocument.querySelectorAll<SVGElement>("[data-rolla-citation]"),
    ].find(
      (element) => element.getAttribute("data-rolla-citation") === citationId,
    );
    const node = marker?.closest("g.node");
    const box = node ? nodeContainerBox(node) : null;
    if (
      !marker ||
      !node ||
      !box ||
      claimedNodes.has(node) ||
      node.querySelector("[data-rolla-video-preview]")
    )
      continue;
    const x = Number(box.getAttribute("x"));
    const y = Number(box.getAttribute("y"));
    const width = Number(box.getAttribute("width"));
    const height = Number(box.getAttribute("height"));
    if (![x, y, width, height].every(Number.isFinite) || height < 28) continue;
    const previewWidth = Math.max(30, width - 16);
    const previewHeight = Math.max(
      42,
      Math.min(previewWidth * (9 / 16), height - 20),
    );
    // Linked citation controls are distinct SVG anchors and would otherwise
    // duplicate the play affordance. Raw tokens were removed text-node by
    // text-node above, so never hide their parent label.
    if (!marker.hasAttribute("data-rolla-citation-token"))
      marker.style.setProperty("opacity", "0");
    const previewGroup = svgDocument.createElementNS(namespace, "g");
    previewGroup.setAttribute("class", "rolla-state-preview");
    const footer = svgDocument.createElementNS(namespace, "rect");
    footer.setAttribute("class", "rolla-state-preview-footer");
    const previewX = x + 8;
    const previewY = y + height - previewHeight - 8;
    footer.setAttribute("x", String(x + 7));
    footer.setAttribute("y", String(previewY - 4));
    footer.setAttribute("width", String(Math.max(0, width - 14)));
    footer.setAttribute("height", String(previewHeight + 8));
    footer.setAttribute("rx", "4");
    const divider = svgDocument.createElementNS(namespace, "line");
    divider.setAttribute("class", "rolla-state-preview-divider");
    divider.setAttribute("x1", String(x + 8));
    divider.setAttribute("x2", String(x + width - 8));
    divider.setAttribute("y1", String(previewY - 5));
    divider.setAttribute("y2", String(previewY - 5));
    const previewBorder = svgDocument.createElementNS(namespace, "rect");
    previewBorder.setAttribute("class", "rolla-state-preview-border");
    previewBorder.setAttribute("x", String(previewX - 1));
    previewBorder.setAttribute("y", String(previewY - 1));
    previewBorder.setAttribute("width", String(previewWidth + 2));
    previewBorder.setAttribute("height", String(previewHeight + 2));
    previewBorder.setAttribute("rx", "3");
    const image = svgDocument.createElementNS(namespace, "image");
    image.setAttribute("x", String(previewX));
    image.setAttribute("y", String(previewY));
    image.setAttribute("width", String(previewWidth));
    image.setAttribute("height", String(previewHeight));
    image.setAttribute("preserveAspectRatio", "xMidYMid meet");
    image.setAttribute("href", resources.frameUrl);
    image.setAttribute("data-rolla-video-preview", citationId);
    image.setAttribute("data-rolla-citation", citationId);
    image.setAttribute("role", "button");
    image.setAttribute("tabindex", "0");
    image.setAttribute(
      "aria-label",
      `Play clip: ${reference.citation.label ?? reference.stateLabel}`,
    );
    image.style.setProperty("cursor", "pointer");
    const play = svgDocument.createElementNS(namespace, "g");
    play.setAttribute("class", "rolla-state-preview-play");
    play.setAttribute("data-rolla-citation", citationId);
    play.setAttribute("role", "button");
    play.setAttribute("tabindex", "0");
    play.setAttribute(
      "aria-label",
      `Play clip: ${reference.citation.label ?? reference.stateLabel}`,
    );
    play.setAttribute(
      "transform",
      `translate(${previewX + previewWidth / 2} ${previewY + previewHeight / 2})`,
    );
    play.style.setProperty("cursor", "pointer");
    const title = svgDocument.createElementNS(namespace, "title");
    title.textContent = "Play video clip";
    const badge = svgDocument.createElementNS(namespace, "circle");
    badge.setAttribute("r", String(Math.max(7, previewHeight * 0.09)));
    const triangle = svgDocument.createElementNS(namespace, "path");
    triangle.setAttribute("d", "M-3.5-5.5 L6 0 L-3.5 5.5 Z");
    play.append(title, badge, triangle);
    previewGroup.append(footer, divider, previewBorder, image, play);
    node.append(previewGroup);
    claimedNodes.add(node);
  }
  return serializeDiagramSvg(parsed);
}
