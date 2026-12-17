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
  if (!header || /^\s*ROLLA_START\b/m.test(source)) return source;

  const firstNode = [...source.matchAll(/^\s*([A-Za-z][\w-]*)\s*[[{(]/gim)].find((match) =>
    !["class", "classDef", "click", "direction", "end", "linkStyle", "style", "subgraph"].includes(match[1]),
  )?.[1];
  if (!firstNode) return source;

  const marker = `\n    ROLLA_START((●))\n    ROLLA_START --> ${firstNode}\n    style ROLLA_START fill:#d6ff62,stroke:#f4ffe8,stroke-width:3px,color:#101610\n`;
  return `${source.slice(0, header.index! + header[0].length)}${marker}${source.slice(header.index! + header[0].length)}`;
}
