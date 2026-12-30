import { diagramActorFromText, type DiagramActor } from "./diagram-actors";
import { START_MARK } from "./flow-chart";

/**
 * Mermaid accepts a subgraph and a node with the same identifier while
 * parsing, but its flowchart layout later treats them as the same graph item
 * and can fail without a useful error. Keep the author-facing source intact
 * and give colliding subgraphs private render-only identifiers instead.
 */
export function namespaceCollidingMermaidSubgraphs(source: string): string {
  const subgraphIds = [...source.matchAll(/^\s*subgraph\s+([A-Za-z][\w-]*)\b/gim)].map((match) => match[1]);
  if (!subgraphIds.length) return source;

  const headersRemoved = source.replace(/^\s*subgraph\s+[A-Za-z][\w-]*\b.*$/gim, "");
  const nodeIds = new Set(
    [...headersRemoved.matchAll(/(?:^|-->|==>|-.->|\s)([A-Za-z][\w-]*)\s*(?:\[|\{)/gim)].map((match) => match[1]),
  );
  const replacements = new Map<string, string>();
  for (const id of subgraphIds) {
    if (!nodeIds.has(id)) continue;
    let replacement = `subgraph_${id}`;
    let suffix = 2;
    while (nodeIds.has(replacement) || subgraphIds.includes(replacement)) {
      replacement = `subgraph_${id}_${suffix++}`;
    }
    replacements.set(id, replacement);
  }
  if (!replacements.size) return source;

  return source.replace(/^([\t ]*subgraph\s+)([A-Za-z][\w-]*)(\b)/gim, (_line, prefix, id, boundary) =>
    `${prefix}${replacements.get(id) ?? id}${boundary}`,
  );
}

/**
 * Give flowcharts a dependable visual entry point. Generated diagrams often
 * begin with a subgraph, which makes the first actionable state ambiguous.
 * A conventional filled circle is inserted before the first declared node and
 * styled independently of the rest of the diagram.
 */
export function addFlowchartStartMarker(source: string): string {
  const header = /^(\s*(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b[^\r\n]*)/im.exec(source);
  // A chart built from data marks its own starting positions.
  if (!header || /^\s*ROLLA_START\b/m.test(source) || source.includes(START_MARK)) return source;

  const firstNode = [...source.matchAll(/^\s*([A-Za-z][\w-]*)\s*[[{(]/gim)].find((match) =>
    !["class", "classDef", "click", "direction", "end", "linkStyle", "style", "subgraph"].includes(match[1]),
  )?.[1];
  if (!firstNode) return source;

  const marker = `\n    ROLLA_START((●))\n    ROLLA_START --> ${firstNode}\n    style ROLLA_START fill:#d6ff62,stroke:#f4ffe8,stroke-width:3px,color:#101610\n`;
  return `${source.slice(0, header.index! + header[0].length)}${marker}${source.slice(header.index! + header[0].length)}`;
}

/** Placeholder letters on a transition label's first line, about as wide as the band's icon. */
export const BAND_SPACER = "WW";
export const ACTOR_NAME: Record<DiagramActor, string> = { you: "You", opponent: "Opponent", both: "Both", result: "Result" };

/**
 * Splits each transition's "Opponent: …" into a first line naming who moves and the rest below it.
 * The first line carries placeholder letters as wide as the band's icon, so the label is laid out
 * wide enough for it; the renderer (mermaid-svg.ts) turns that line into the band.
 */
export function splitActorTransitionLabels(source: string): string {
  return source.replace(
    /\|\s*"?\s*(You|Opponent|Both|Result)\s*:\s*([^"|\r\n]*?)\s*"?\s*\|/gi,
    (label, who: string, words: string) => {
      const actor = diagramActorFromText(`${who}:`);
      // What happens now stands on its own line, so it starts with a capital.
      return actor && words ? `|"${ACTOR_NAME[actor]} ${BAND_SPACER}<br/>${words[0].toUpperCase()}${words.slice(1)}"|` : label;
    },
  );
}

/**
 * Turns each decision diamond into a capsule, classed by who decides: the opponent, you, or neither
 * alone. A diamond is several times taller than its one line of words; a capsule is not.
 */
export function capsuleDecisions(source: string): string {
  // Who moves on each arrow out of a node; "nobody" for an arrow that does not say.
  const movers = new Map<string, Set<DiagramActor | "nobody">>();
  for (const edge of source.matchAll(/(?:^|[\s;])([A-Za-z][\w-]*)(?:\{[^}\n]*\})?\s*[-=.]+>\s*(?:\|\s*"?\s*(You|Opponent|Both|Result)\s*:)?/gim)) {
    const actor = edge[2] ? diagramActorFromText(`${edge[2]}:`) : null;
    movers.set(edge[1], (movers.get(edge[1]) ?? new Set<DiagramActor | "nobody">()).add(actor ?? "nobody"));
  }
  const junctions = new Map<string, string>();
  const rewritten = source.replace(
    /\b([A-Za-z][\w-]*)\{\s*"?([^"{}\r\n]+?)"?\s*\}/g,
    (_declaration, id: string, label: string) => {
      const who = movers.get(id);
      const only = who?.size === 1 ? [...who][0] : null;
      junctions.set(id, only === "you" ? "rollaJunctionYou" : only === "opponent" ? "rollaJunctionOpponent" : "rollaJunctionOpen");
      return `${id}(["${label.trim()}"])`;
    },
  );
  if (!junctions.size) return source;
  const classes = [...junctions].map(([id, owner]) => `  class ${id} rollaJunction\n  class ${id} ${owner}`).join("\n");
  return `${rewritten.replace(/\s+$/, "")}\n${classes}\n`;
}
