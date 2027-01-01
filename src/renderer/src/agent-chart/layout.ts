// Where every box and line goes, worked out by ELK (https://eclipse.dev/elk) or by Dagre (dagre.ts), and how
// lines follow a box that is dragged somewhere else.
import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import type { Contents, Size } from "./boxes";
import type { Graph } from "./graph";
import { clearTabPlace } from "./tab-place";
import type { Font } from "./words";

export type Point = [x: number, y: number];
export interface Box { x: number; y: number; w: number; h: number }
export type Direction = "DOWN" | "RIGHT";
export type Engine = "elk" | "dagre";
export interface Placed {
  boxes: Map<string, Box>;
  /** Two for each action: "a-1:in" leads to its words, "a-1:out" on to where it ends. */
  lines: Map<string, Point[]>;
  /** Over each topic, when there are several. */
  heads?: Head[];
}
/** A topic's name and how much is in it, along the bottom of this box and right over the topic. */
export interface Head extends Box { id: string; name: string; note: string }

/** How much thicker lines are drawn from this far away, so that they can still be seen. */
export const thickness = (z: number): number => Math.max(1, 0.55 / z);
/** Names of topics grow with the lines, so that they can be read from any distance. */
export const HEAD_FONTS = { name: { size: 47, weight: 800, line: 58 }, note: { size: 27, weight: 600, line: 34 } } satisfies Record<string, Font>;
/** The room for one over its topic, at the same size. */
export const HEAD_ROOM = 112;

export const SETTINGS = {
  "elk.algorithm": "layered",
  "elk.hierarchyHandling": "INCLUDE_CHILDREN",
  "elk.edgeRouting": "ORTHOGONAL",
  "elk.spacing.nodeNode": "34",
  "elk.layered.spacing.nodeNodeBetweenLayers": "52",
  "elk.spacing.edgeNode": "20",
  "elk.spacing.edgeEdge": "13",
  "elk.layered.spacing.edgeNodeBetweenLayers": "20",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
  "elk.layered.thoroughness": "30",
  "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST",
};
export const FRAME_ROOM = { top: 52, side: 24 };
const FRAME = { "elk.padding": `[top=${FRAME_ROOM.top},left=${FRAME_ROOM.side},bottom=${FRAME_ROOM.side},right=${FRAME_ROOM.side}]` };
const FIRST = { "elk.layered.layering.layerConstraint": "FIRST" };

/** `first` are the positions to be drawn at the beginning. */
export async function layOut(elk: Pick<ELK, "layout">, graph: Graph, sizes: Contents, direction: Direction, first: ReadonlySet<string>): Promise<Placed> {
  const frameOf = new Map(graph.frames.flatMap((frame) => frame.members.map((member) => [member, frame.id] as const)));
  const box = (id: string, { w, h }: Size): ElkNode => ({ id, width: w, height: h });
  // Every action is a box of its own: as ELK's labels on lines, they overlapped.
  const home = (action: Graph["actions"][number]) => { const frame = frameOf.get(action.from); return frame && frameOf.get(action.to) === frame ? frame : null; };
  const actions = (frame: string | null) => graph.actions.filter((action) => home(action) === frame).map((action) => box(action.id, sizes.actions.get(action.id)!));
  const nodes = graph.nodes.filter((node) => !frameOf.has(node.id)).sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)));
  const out = await elk.layout({
    id: "root",
    layoutOptions: { ...SETTINGS, "elk.direction": direction },
    children: [
      ...graph.frames.map((frame) => ({ id: frame.id, layoutOptions: FRAME, children: [...frame.members.map((member) => box(member, sizes.nodes.get(member)!)), ...actions(frame.id)] })),
      ...nodes.map((node) => ({ ...box(node.id, sizes.nodes.get(node.id)!), ...(first.has(node.id) ? { layoutOptions: FIRST } : {}) })),
      ...actions(null),
    ],
    edges: graph.actions.flatMap((action): ElkExtendedEdge[] => [
      { id: `${action.id}:in`, sources: [action.from], targets: [action.id] },
      { id: `${action.id}:out`, sources: [action.id], targets: [action.to] },
    ]),
  });
  const boxes = new Map<string, Box>();
  const corners = new Map<string, Point>([["root", [0, 0]]]);
  const find = (node: ElkNode, x: number, y: number) => {
    for (const child of node.children ?? []) {
      const at: Box = { x: Math.round(x + (child.x ?? 0)), y: Math.round(y + (child.y ?? 0)), w: child.width ?? 0, h: child.height ?? 0 };
      boxes.set(child.id, at);
      corners.set(child.id, [at.x, at.y]);
      find(child, at.x, at.y);
    }
  };
  find(out, 0, 0);
  const lines = new Map<string, Point[]>();
  const trace = (node: ElkNode) => {
    for (const edge of (node.edges ?? []) as Array<ElkExtendedEdge & { container?: string }>) {
      const [x, y] = corners.get(edge.container ?? node.id) ?? [0, 0];
      const section = edge.sections?.[0];
      if (section) lines.set(edge.id, withoutStraight([section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((point): Point => [Math.round(point.x + x), Math.round(point.y + y)])));
    }
    node.children?.forEach(trace);
  };
  trace(out);
  return { boxes, lines };
}

/** Without the points that lie on a straight stretch. */
const withoutStraight = (line: Point[]) => line.filter((point, index) => !index || index === line.length - 1 || ![0, 1].some((k) => Math.abs(line[index - 1][k] - point[k]) < 2 && Math.abs(line[index + 1][k] - point[k]) < 2));

export type Moves = Readonly<Record<string, Point>>;

/** The drawing with some boxes dragged this far from where they were laid out. What does not move stays the same object. */
export function moved(laid: Placed, graph: Graph, moves: Moves): Placed {
  if (!Object.keys(moves).length) return laid;
  const boxes = new Map(laid.boxes);
  for (const [id, [dx, dy]] of Object.entries(moves)) { const box = laid.boxes.get(id); if (box) boxes.set(id, { ...box, x: box.x + dx, y: box.y + dy }); }
  const lines = new Map(laid.lines);
  for (const action of graph.actions) for (const [end, from, to] of [["in", action.from, action.id], ["out", action.id, action.to]]) {
    const line = laid.lines.get(`${action.id}:${end}`);
    if (line && (moves[from] || moves[to])) lines.set(`${action.id}:${end}`, bent(line, laid.boxes.get(from)!, laid.boxes.get(to)!, boxes.get(from)!, boxes.get(to)!));
  }
  // A frame grows with what is dragged out of it.
  for (const frame of graph.frames) {
    const inside = new Set(frame.members);
    const held = [...inside, ...graph.actions.filter((action) => inside.has(action.from) && inside.has(action.to)).map((action) => action.id)].flatMap((id) => boxes.get(id) ?? []);
    const { x, y, w, h } = laid.boxes.get(frame.id)!;
    const left = Math.min(x, ...held.map((box) => box.x - FRAME_ROOM.side));
    const top = Math.min(y, ...held.map((box) => box.y - FRAME_ROOM.top));
    boxes.set(frame.id, { x: left, y: top, w: Math.max(x + w, ...held.map((box) => box.x + box.w + FRAME_ROOM.side)) - left, h: Math.max(y + h, ...held.map((box) => box.y + box.h + FRAME_ROOM.side)) - top });
  }
  return { ...laid, boxes, lines };
}

/** A line between two boxes that moved. It keeps its shape while it can, and is drawn afresh once a box has passed its last bend. */
function bent(line: Point[], wasA: Box, wasB: Box, a: Box, b: Box): Point[] {
  const byA: Point = [a.x - wasA.x, a.y - wasA.y];
  const byB: Point = [b.x - wasB.x, b.y - wasB.y];
  if (byA[0] === byB[0] && byA[1] === byB[1]) return line.map(([x, y]) => [x + byA[0], y + byA[1]]);
  const last = line.length - 1;
  /** The axis a stretch of the line runs along. */
  const axis = (from: number, to: number): 0 | 1 => Math.abs(line[from][0] - line[to][0]) < Math.abs(line[from][1] - line[to][1]) ? 1 : 0;
  if (last > 2) {
    const next = line.map((point): Point => [...point]);
    for (const [end, beside, by] of [[0, 1, byA], [last, last - 1, byB]] as const) {
      const across = axis(end, beside) ? 0 : 1;
      next[end][0] += by[0]; next[end][1] += by[1];
      next[beside][across] += by[across];
    }
    const whole = ([[0, 1], [last, last - 1]] as const).every(([end, beside]) => {
      const along = axis(end, beside);
      const before = line[beside][along] - line[end][along];
      const now = next[beside][along] - next[end][along];
      return before * now > 0 && Math.abs(now) >= Math.min(12, Math.abs(before));
    });
    if (whole) return next;
  }
  /** Where along the side of its box the line begins, kept away from the corners. */
  const share = (box: Box, point: Point, k: 0 | 1) => Math.min(0.88, Math.max(0.12, (point[k] - (k ? box.y : box.x)) / (k ? box.h : box.w)));
  const at = (box: Box, part: number, k: 0 | 1) => (k ? box.y + box.h * part : box.x + box.w * part);
  const shareA = share(wasA, line[0], axis(0, 1) ? 0 : 1);
  const shareB = share(wasB, line[last], axis(last, last - 1) ? 0 : 1);
  const GAP = 16;
  if (b.y >= a.y + a.h + GAP || a.y >= b.y + b.h + GAP) {
    const below = b.y > a.y;
    const [y0, y1] = below ? [a.y + a.h, b.y] : [a.y, b.y + b.h];
    const [x0, x1, middle] = [at(a, shareA, 0), at(b, shareB, 0), (y0 + y1) / 2];
    return Math.abs(x0 - x1) < 1 ? [[x0, y0], [x0, y1]] : [[x0, y0], [x0, middle], [x1, middle], [x1, y1]];
  }
  const right = b.x + b.w / 2 > a.x + a.w / 2;
  const [x0, x1] = right ? [a.x + a.w, b.x] : [a.x, b.x + b.w];
  const [y0, y1, middle] = [at(a, shareA, 1), at(b, shareB, 1), (x0 + x1) / 2];
  return Math.abs(y0 - y1) < 1 ? [[x0, y0], [x1, y0]] : [[x0, y0], [middle, y0], [middle, y1], [x1, y1]];
}

/** The room the whole drawing takes. */
export function extent({ boxes, lines, heads = [] }: Placed): Box {
  const all: Box[] = [...boxes.values(), ...heads, ...[...lines.values()].flat().map(([x, y]) => ({ x, y, w: 0, h: 0 }))];
  if (!all.length) return { x: 0, y: 0, w: 1, h: 1 };
  const edge = (of: (box: Box) => number, pick: typeof Math.min) => all.reduce((so, box) => pick(so, of(box)), of(all[0]));
  const [x, y] = [edge((box) => box.x, Math.min), edge((box) => box.y, Math.min)];
  return { x, y, w: edge((box) => box.x + box.w, Math.max) - x, h: edge((box) => box.y + box.h, Math.max) - y };
}

/** The line closest to a point, if one is within `reach`. */
export function nearestLine(lines: Placed["lines"], x: number, y: number, reach: number): string | null {
  let best: string | null = null;
  let least = reach;
  for (const [id, points] of lines) for (let index = 1; index < points.length; index++) {
    const [[a, b], [c, d]] = [points[index - 1], points[index]];
    const [u, v] = [c - a, d - b];
    const part = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v || 1)));
    const away = Math.hypot(x - a - part * u, y - b - part * v);
    if (away < least) { least = away; best = id; }
  }
  return best;
}

/** Where a group's name goes on its frame, and how large it is. */
export const TAB = { x: 18, y: 11, h: 30 };
/** From far away the name is drawn this much larger, and higher up (agent-chart.css). */
const FAR_TAB = { size: 2.5, up: 34 };

/**
 * How far along its frame a group's name goes, so that no arrow runs through it, or, where that can't
 * be, the fewest do: `near` as it is, and `far` as it is drawn from far away.
 */
export function tabPlaces(frame: Box, width: number, lines: Placed["lines"]): { near: number; far: number } {
  const place = (top: number, height: number, wide: number, room: number) => {
    const [low, high] = [frame.y + top, frame.y + top + height];
    const crossed = [...lines.values()].flatMap((points) => points.slice(1).flatMap((to, index): Array<[number, number]> => {
      const from = points[index];
      return Math.max(from[1], to[1]) > low && Math.min(from[1], to[1]) < high ? [[Math.min(from[0], to[0]) - room, Math.max(from[0], to[0]) + room]] : [];
    }));
    return clearTabPlace(frame.x + TAB.x, frame.x + frame.w - TAB.x, wide, crossed) - frame.x;
  };
  // An arrow's head is wider than its line, and more so from far away.
  return { near: place(TAB.y, TAB.h, width, 4), far: place(TAB.y - FAR_TAB.up, TAB.h * FAR_TAB.size, width * FAR_TAB.size, 14) };
}

/** The line as a path with rounded corners. */
export const pathOf = (points: Point[]): string => points.map((point, index) => {
  if (!index) return `M${point}`;
  const after = points[index + 1];
  if (!after) return `L${point}`;
  const towards = (to: Point) => { const length = Math.hypot(to[0] - point[0], to[1] - point[1]) || 1; const by = Math.min(9, length / 2) / length; return [point[0] + (to[0] - point[0]) * by, point[1] + (to[1] - point[1]) * by]; };
  return `L${towards(points[index - 1])}Q${point} ${towards(after)}`;
}).join("");

/** The arrow heads along a line: where, and which way (in radians). `at` says which are for near and far views. */
export function heads(points: Point[]): Array<{ x: number; y: number; turn: number; at: "end" | "near" | "far" | "along" }> {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point[0] - points[index][0], point[1] - points[index][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const place = (distance: number, at: "end" | "near" | "far" | "along") => {
    let left = distance;
    let index = 0;
    while (index < lengths.length - 1 && left > lengths[index]) left -= lengths[index++];
    const [from, to] = [points[index], points[index + 1]];
    const part = lengths[index] ? Math.min(1, left / lengths[index]) : 0;
    return { x: from[0] + (to[0] - from[0]) * part, y: from[1] + (to[1] - from[1]) * part, turn: Math.atan2(to[1] - from[1], to[0] - from[0]), at };
  };
  const many = total > 95 ? Math.max(1, Math.round(total / 900)) : 0;
  return [
    place(total, "end"),
    ...(total > 70 ? [place(Math.min(26, total * 0.21), "near")] : []),
    ...(total > 190 ? [place(66, "far")] : []),
    ...Array.from({ length: many }, (_, index) => place((total * (index + 1)) / (many + 1), "along")),
  ];
}
