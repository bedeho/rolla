// The other way to lay a chart out, for comparing with ELK's: Dagre (https://github.com/dagrejs/dagre), in the
// version Mermaid uses. It sets boxes closer together and draws lines at a slant instead of around corners.
import { layout } from "dagre-d3-es/src/dagre/index.js";
import { Graph as Sheet } from "dagre-d3-es/src/graphlib/index.js";
import type { Contents } from "./boxes";
import type { Graph } from "./graph";
import { type Box, type Direction, FRAME_ROOM, type Placed, type Point } from "./layout";

interface Spot { x: number; y: number; width: number; height: number }

/** `first` are the positions to be drawn at the beginning. */
export function layOutWithDagre(graph: Graph, sizes: Contents, direction: Direction, first: ReadonlySet<string>): Placed {
  const sheet = new Sheet({ compound: true, multigraph: true });
  // From left to right, boxes in a row are one above the other, and a frame's name goes between them.
  sheet.setGraph({ rankdir: direction === "DOWN" ? "TB" : "LR", nodesep: direction === "DOWN" ? 34 : 56, edgesep: 16, ranksep: 46 });
  sheet.setDefaultEdgeLabel(() => ({}));
  // Lines that go back are turned around by the order boxes are added in, so the first ones stay on top.
  for (const { id } of [...graph.nodes].sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)))) { const { w, h } = sizes.nodes.get(id)!; sheet.setNode(id, { width: w, height: h }); }
  for (const { id } of graph.actions) { const { w, h } = sizes.actions.get(id)!; sheet.setNode(id, { width: w, height: h }); }
  const frameOf = new Map(graph.frames.flatMap((frame) => frame.members.map((member) => [member, frame.id] as const)));
  for (const frame of graph.frames) sheet.setNode(frame.id, {});
  for (const [member, frame] of frameOf) sheet.setParent(member, frame);
  for (const { id, from, to } of graph.actions) {
    const frame = frameOf.get(from);
    if (frame && frameOf.get(to) === frame) sheet.setParent(id, frame);
    sheet.setEdge(from, id, {}, `${id}:in`);
    sheet.setEdge(id, to, {}, `${id}:out`);
  }
  layout(sheet, {});
  const boxes = new Map<string, Box>();
  const place = (id: string) => { const { x, y, width, height } = sheet.node(id) as Spot; boxes.set(id, { x: Math.round(x - width / 2), y: Math.round(y - height / 2), w: width, h: height }); };
  for (const { id } of [...graph.nodes, ...graph.actions]) place(id);
  // Around what is in it, with room for its name, which Dagre knows nothing of.
  for (const frame of graph.frames) {
    const held = (sheet.children(frame.id) ?? []).map((id) => boxes.get(String(id))!);
    const [left, top] = [Math.min(...held.map((box) => box.x)) - FRAME_ROOM.side, Math.min(...held.map((box) => box.y)) - FRAME_ROOM.top];
    boxes.set(frame.id, { x: left, y: top, w: Math.max(...held.map((box) => box.x + box.w)) + FRAME_ROOM.side - left, h: Math.max(...held.map((box) => box.y + box.h)) + FRAME_ROOM.side - top });
  }
  const lines = new Map<string, Point[]>();
  for (const edge of sheet.edges()) lines.set(String(edge.name), (sheet.edge(edge).points as Array<{ x: number; y: number }>).map(({ x, y }): Point => [Math.round(x), Math.round(y)]));
  return { boxes, lines };
}
