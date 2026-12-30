// A chart whose boxes stay where someone put them. An arrow stays too for as long as it still fits: when
// one of its boxes has moved, or another now stands in its way, it alone is led around them again.
import type { ELK } from "elkjs/lib/elk-api";
import type { ChartDrawing, ShownChart } from "../../../shared/agent-chart";
import { type Contents, contentsOf } from "./boxes";
import { type Graph, graphOf } from "./graph";
import { type Box, FRAME_ROOM, layOut, type Moves, type Placed, type Point } from "./layout";
import { route, runsThrough } from "./route";

/** Room left between boxes when one is put down: enough for an arrow to pass. */
const GAP = 28;
const STEP = 20;
const overlap = (a: Box, b: Box) => a.x < b.x + b.w + GAP && a.x + a.w + GAP > b.x && a.y < b.y + b.h + GAP && a.y + a.h + GAP > b.y;

/** The shortest way to move these boxes together so that they stand on none of the others. */
export function freeOffset(boxes: Box[], others: Box[]): Point {
  const free = ([dx, dy]: Point) => !boxes.some((box) => others.some((other) => overlap({ ...box, x: box.x + dx, y: box.y + dy }, other)));
  if (free([0, 0])) return [0, 0];
  for (let ring = 1; ring <= 150; ring++) {
    const spots: Point[] = [];
    for (let at = -ring; at <= ring; at++) spots.push([at, -ring], [at, ring], [-ring, at], [ring, at]);
    const found = spots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b)).find(([x, y]) => free([x * STEP, y * STEP]));
    if (found) return [found[0] * STEP, found[1] * STEP];
  }
  return [0, 0];
}

/** Every position, with its groups open: how a chart is edited, and shown where its boxes were put. */
export const wholeGraph = (shown: ShownChart): Graph => graphOf(shown.chart, { part: { of: "all" }, closed: false, turned: new Set(), loops: true });

const middle = (box: Box): Point => [box.x + box.w / 2, box.y + box.h / 2];
const meets = ([x, y]: Point, box: Box) => x >= box.x - 2 && x <= box.x + box.w + 2 && y >= box.y - 2 && y <= box.y + box.h + 2
  && (Math.abs(x - box.x) <= 2 || Math.abs(x - box.x - box.w) <= 2 || Math.abs(y - box.y) <= 2 || Math.abs(y - box.y - box.h) <= 2);
/** For two boxes with no way between them, as when one stands on the other. */
const straight = (a: Box, b: Box): Point[] => { const [from, to] = [middle(a), middle(b)]; return [from, [from[0], to[1]], to].map(([x, y]): Point => [Math.round(x), Math.round(y)]); };

export interface Arranged { shown: ShownChart & { drawing: ChartDrawing }; graph: Graph; contents: Contents; placed: Placed }

/** Where everything is, with a place for what has none yet. */
export function arrange(shown: ShownChart): Arranged {
  const graph = wholeGraph(shown);
  const contents = contentsOf(graph, true);
  const { direction, boxes: spots, lines: before }: ChartDrawing = shown.drawing ?? { direction: "DOWN", boxes: {}, lines: {} };
  const solid = new Map<string, Box>();
  const put = (id: string, { w, h }: { w: number; h: number }, at: () => Point) => {
    const spot = spots[id];
    if (spot) { solid.set(id, { x: spot[0], y: spot[1], w, h }); return; }
    const [x, y] = at();
    const box: Box = { x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h };
    const [dx, dy] = freeOffset([box], [...solid.values()]);
    solid.set(id, { ...box, x: box.x + dx, y: box.y + dy });
  };
  // What has a place first, so that nothing new is put on top of it.
  const placedFirst = <T extends { id: string }>(list: T[]) => [...list].sort((a, b) => Number(b.id in spots) - Number(a.id in spots));
  for (const { id } of placedFirst([...graph.nodes, ...graph.actions]).filter((item) => item.id in spots)) put(id, (contents.nodes.get(id) ?? contents.actions.get(id))!, () => [0, 0]);
  for (const { id } of graph.nodes) if (!solid.has(id)) put(id, contents.nodes.get(id)!, () => [0, 0]);
  for (const { id, from, to } of graph.actions) if (!solid.has(id)) put(id, contents.actions.get(id)!, () => {
    const [a, b] = [solid.get(from)!, solid.get(to)!];
    const [[ax, ay], [bx, by]] = [middle(a), middle(b)];
    return from === to ? [a.x + a.w + 200, ay] : [(ax + bx) / 2, (ay + by) / 2];
  });

  const all = [...solid];
  const lines = new Map<string, Point[]>();
  const wanted = graph.actions.flatMap((action) => [[`${action.id}:in`, action.from, action.id], [`${action.id}:out`, action.id, action.to]] as const);
  const lost: Array<(typeof wanted)[number]> = [];
  for (const line of wanted) {
    const [id, from, to] = line;
    const points = before[id];
    const fits = points?.length > 1 && meets(points[0], solid.get(from)!) && meets(points[points.length - 1], solid.get(to)!) && !all.some(([, box]) => runsThrough(points, box));
    if (fits) lines.set(id, points); else lost.push(line);
  }
  for (const [id, from, to] of lost) {
    const [a, b] = [solid.get(from)!, solid.get(to)!];
    lines.set(id, route(a, b, all.filter(([other]) => other !== from && other !== to).map(([, box]) => box), [...lines.values()], direction) ?? straight(a, b));
  }

  const boxes = new Map(solid);
  for (const frame of graph.frames) {
    const inside = new Set(frame.members);
    const held = [...inside, ...graph.actions.filter((action) => inside.has(action.from) && inside.has(action.to)).map((action) => action.id)].map((id) => solid.get(id)!);
    const [x, y] = [Math.min(...held.map((box) => box.x)) - FRAME_ROOM.side, Math.min(...held.map((box) => box.y)) - FRAME_ROOM.top];
    boxes.set(frame.id, { x, y, w: Math.max(...held.map((box) => box.x + box.w)) + FRAME_ROOM.side - x, h: Math.max(...held.map((box) => box.y + box.h)) + FRAME_ROOM.side - y });
  }
  const drawing: ChartDrawing = { direction, boxes: Object.fromEntries(all.map(([id, { x, y }]): [string, Point] => [id, [x, y]])), lines: Object.fromEntries(wanted.map(([id]): [string, Point[]] => [id, lines.get(id)!])) };
  return { shown: { ...shown, drawing }, graph, contents, placed: { boxes, lines } };
}

/** The chart laid out afresh, with none of its boxes where they were. */
export async function tidied(elk: Pick<ELK, "layout">, shown: ShownChart, direction: ChartDrawing["direction"]): Promise<ShownChart> {
  const graph = wholeGraph(shown);
  const { boxes, lines } = await layOut(elk, graph, contentsOf(graph, true), direction, new Set(graph.nodes.filter((node) => node.mark === "start").map((node) => node.id)));
  const frames = new Set(graph.frames.map((frame) => frame.id));
  return { ...shown, drawing: { direction, boxes: Object.fromEntries([...boxes].filter(([id]) => !frames.has(id)).map(([id, { x, y }]): [string, Point] => [id, [x, y]])), lines: Object.fromEntries(lines) } };
}

/**
 * What moves when these are dragged: they themselves, the actions between two of them, and by half as
 * much an action with one end among them, so that its words stay between its boxes.
 */
export function movesOf(graph: Graph, ids: ReadonlySet<string>, by: Point): Moves {
  const moves: Record<string, Point> = {};
  for (const id of ids) moves[id] = by;
  for (const { id, from, to } of graph.actions) {
    if (ids.has(id)) continue;
    const ends = Number(ids.has(from)) + Number(ids.has(to));
    if (ends) moves[id] = ends === 2 ? by : [Math.round(by[0] / 2), Math.round(by[1] / 2)];
  }
  return moves;
}

/** Where they end up: where they were let go, or as near to it as there is room. */
export function landed({ graph, placed }: Pick<Arranged, "graph" | "placed">, ids: ReadonlySet<string>, by: Point): Record<string, Point> {
  const moves = movesOf(graph, ids, by);
  const at = (id: string): Box => { const box = placed.boxes.get(id)!; const [dx, dy] = moves[id] ?? [0, 0]; return { ...box, x: box.x + dx, y: box.y + dy }; };
  const things = [...graph.nodes, ...graph.actions].map((item) => item.id);
  const whole = things.filter((id) => moves[id] === by);
  const words = things.filter((id) => moves[id] && moves[id] !== by);
  const still = things.filter((id) => !moves[id]).map(at);
  const [dx, dy] = freeOffset(whole.map(at), still);
  const settled = new Map<string, Box>(whole.map((id) => { const box = at(id); return [id, { ...box, x: box.x + dx, y: box.y + dy }]; }));
  for (const id of words) {
    const box = at(id);
    const [x, y] = freeOffset([box], [...still, ...settled.values()]);
    settled.set(id, { ...box, x: box.x + x, y: box.y + y });
  }
  return Object.fromEntries([...settled].map(([id, { x, y }]): [string, Point] => [id, [x, y]]));
}
