// One big sheet: the whole chart in one drawing, cut into A4 sheets that are laid in a grid. The strip at
// the top of a sheet and its left margin slide under its neighbours, so that the drawing runs on without a
// gap. Shapes that lie across every edge are whole when two sheets lie right.
import type { PageTurn } from "../../../../shared/chart-pages";
import type { DrawnAction } from "../graph";
import type { Box, Placed, Point } from "../layout";
import { askBox, cardBox, stepBox, type Tag } from "./boxes";
import { A4, type Engine, letter, type Link, linksOf, MM, type PaperBox, place, TURNS } from "./paper";
import type { Walk } from "./walk";

/** What each sheet leaves free: a strip at the top, and the other three margins. */
export const TOP = 24 * MM;
export const SIDE = 10 * MM;
export const sheetRoom = (turn: PageTurn) => ({ w: A4[turn][0] - 2 * SIDE, h: A4[turn][1] - TOP - SIDE });

type Axis = 0 | 1;
const KEYS = [["x", "w"], ["y", "h"]] as const;
const edges = ({ boxes, lines }: Placed, axis: Axis): [number, number] => {
  const [at, size] = KEYS[axis];
  const points = [...lines.values()].flat().map((point) => point[axis]);
  return [Math.min(...[...boxes.values()].map((box) => box[at]), ...points) - 3, Math.max(...[...boxes.values()].map((box) => box[at] + box[size]), ...points) + 3];
};

/** Nothing stands closer to a cut than this, so that no box is ever cut in two. */
const CLEAR = 10;
/**
 * Cuts the drawing along one axis into pieces no longer than `room`. The boxes a cut would run through are
 * pushed past it, with everything beyond them, and the arrows follow. That always works, as every box is
 * smaller than a sheet (paper.tsx). A sheet is filled at least to `fill`. Gives the drawing as it then is,
 * and where the cuts are.
 */
export function cutBetweenBoxes(whole: Placed, links: readonly Link[], axis: Axis, room: number, fill: number): { placed: Placed; cuts: number[] } {
  const [at, size] = KEYS[axis];
  let placed = whole;
  const cuts = [edges(placed, axis)[0]];
  while (edges(placed, axis)[1] > cuts.at(-1)! + room) {
    const start = cuts.at(-1)!;
    const boxes = [...placed.boxes.values()];
    // Where lines run along the cut.
    const along = [...placed.lines.values()].flatMap((line) => line.slice(1).flatMap((point, index) => (point[axis] === line[index][axis] ? [point[axis]] : [])));
    let best: { cut: number; push: number; cost: number } | null = null;
    for (let cut = start + room; cut >= start + room * fill; cut -= 3) {
      const beyond = boxes.filter((box) => box[at] + box[size] > cut - CLEAR);
      const push = beyond.length ? Math.max(0, cut + CLEAR - Math.min(...beyond.map((box) => box[at]))) : 0;
      const cost = push + (along.some((line) => Math.abs(line + (line > cut - CLEAR ? push : 0) - cut) < 3) ? 12 : 0) + (start + room - cut) * 0.05;
      if (!best || cost < best.cost) best = { cut, push, cost };
    }
    const { cut, push } = best!;
    if (push) {
      const beyond = new Set([...placed.boxes].filter(([, box]) => box[at] + box[size] > cut - CLEAR).map(([id]) => id));
      const moved = new Map([...placed.boxes].map(([id, box]): [string, Box] => [id, beyond.has(id) ? { ...box, [at]: box[at] + push } : box]));
      const ends = new Map(links.map(([id, from, to]) => [id, [beyond.has(from), beyond.has(to)] as const]));
      placed = { boxes: moved, lines: new Map([...placed.lines].map(([id, line]) => [id, pushLine(line, axis, cut - CLEAR, push, ends.get(id)!, [...moved.values()])])) };
    }
    cuts.push(cut);
  }
  return { placed, cuts: [...cuts, edges(placed, axis)[1]] };
}

/** An arrow after a push. A stretch along the cut moves when it is beyond it, and the two ends go with their boxes. */
function pushLine(line: Point[], axis: Axis, edge: number, push: number, [first, last]: readonly [boolean, boolean], boxes: Box[]): Point[] {
  const moved = line.map((point) => point[axis] > edge);
  const end = line.length - 1;
  const runsAlong = (index: number) => line[index][axis] === line[index + 1][axis];
  if (end === 1 && runsAlong(0) && first !== last) {
    // Straight from a box that moved to one that did not, or the other way: now it needs a step on the way.
    const across = (1 - axis) as Axis;
    const [a, b] = line;
    const near = [a[axis] + (first ? push : 0), b[axis] + (last ? push : 0)];
    const [low, high] = [Math.min(...near), Math.max(...near)];
    const way = Math.sign(b[across] - a[across]);
    const [[at, size], [beside, deep]] = [KEYS[axis], KEYS[across]];
    let step = (a[across] + b[across]) / 2;
    for (let far = 12; far < Math.abs(b[across] - a[across]) - 6; far += 4) {
      const here = b[across] - way * far;
      if (!boxes.some((box) => box[at] < high + 4 && box[at] + box[size] > low - 4 && box[beside] < here + 4 && box[beside] + box[deep] > here - 4)) { step = here; break; }
    }
    const point = (on: number, off: number): Point => (axis ? [off, on] : [on, off]);
    return [point(near[0], a[across]), point(near[0], step), point(near[1], step), point(near[1], b[across])];
  }
  moved[0] = first;
  moved[end] = last;
  if (end > 1 && runsAlong(0)) moved[1] = first;
  if (end > 1 && runsAlong(end - 1)) moved[end - 1] = last;
  return line.map((point, index): Point => (moved[index] ? (axis ? [point[0], point[1] + push] : [point[0] + push, point[1]]) : point));
}

/** One sheet's part of the drawing, by its row and column. */
export interface Tile extends Box { r: number; c: number; code: string }
interface Cut { placed: Placed; turn: PageTurn; /** Where it is cut, with both ends. */ xs: number[]; ys: number[]; tiles: Tile[]; segments: Array<[Point, Point]> }
/** A shape across the edge between two sheets, by its middle. */
export interface Mark { /** Between two sheets side by side, rather than one above the other. */ down: boolean; x: number; y: number }
export interface TiledLayout extends Cut { boxes: Map<string, PaperBox>; actions: DrawnAction[]; links: Link[]; marks: Mark[]; over: string[] }

export async function layTiled(elk: Engine, { walk, starts, tag, pictures, over }: { walk: Walk; starts: readonly string[]; tag: (id: string) => Tag | null; pictures: ReadonlyMap<string, string> | null; over: string[] }): Promise<TiledLayout> {
  const met = walk.reachable(starts);
  const actions = [...new Set(met.flatMap(walk.choiceOf))];
  const boxes = new Map<string, PaperBox>();
  for (const id of met) {
    const says = tag(id);
    boxes.set(id, walk.isQuestion(id) ? askBox(walk.nodes.get(id)!, says ? [says] : []) : cardBox(walk.nodes.get(id)!, pictures?.get(id) ?? null, says && { of: "start", says }));
  }
  for (const { to } of actions) if (!boxes.has(to)) boxes.set(to, askBox(walk.nodes.get(to)!));
  for (const action of actions) boxes.set(action.id, stepBox(action));
  const links = linksOf(actions);

  let best: (Cut & { score: number }) | null = null;
  for (const direction of ["DOWN", "RIGHT"] as const) {
    const whole = await place(elk, boxes, links, direction, new Set(starts));
    for (const turn of TURNS) for (const fill of [0.55, 0.75, 0.92]) {
      const room = sheetRoom(turn);
      const wide = cutBetweenBoxes(whole, links, 0, room.w, fill);
      const { placed, cuts: ys } = cutBetweenBoxes(wide.placed, links, 1, room.h, fill);
      const xs = wide.cuts;
      const segments = [...placed.lines.values()].flatMap((line) => line.slice(1).map((to, index): [Point, Point] => [line[index], to]));
      const holds = (x: number, y: number, w: number, h: number) => [...placed.boxes.values()].some((box) => box.x < x + w && box.x + box.w > x && box.y < y + h && box.y + box.h > y)
        || segments.some(([p, q]) => Math.min(p[0], q[0]) < x + w && Math.max(p[0], q[0]) > x && Math.min(p[1], q[1]) < y + h && Math.max(p[1], q[1]) > y);
      const tiles = ys.slice(1).flatMap((bottom, r) => xs.slice(1).flatMap((right, c): Tile[] => {
        const tile = { r, c, x: xs[c], y: ys[r], w: right - xs[c], h: bottom - ys[r], code: `${letter(r)}${c + 1}` };
        return holds(tile.x, tile.y, tile.w, tile.h) ? [tile] : [];
      }));
      // How often an arrow runs on to another sheet.
      const crossings = segments.reduce((sum, [p, q]) => sum + [xs, ys].reduce((many, cuts, k) => many + cuts.slice(1, -1).filter((cut) => Math.min(p[k], q[k]) < cut && Math.max(p[k], q[k]) > cut).length, 0), 0);
      const score = tiles.length + crossings * 0.02;
      if (!best || score < best.score) best = { placed, turn, xs, ys, tiles, segments, score };
    }
  }
  const cut = best!;
  // A shape across every edge that two sheets share.
  const has = (r: number, c: number) => cut.tiles.some((tile) => tile.r === r && tile.c === c);
  const marks = cut.tiles.flatMap(({ r, c, x, y, w, h }): Mark[] => [
    ...(has(r, c + 1) ? [markOn(cut, true, x + w, y, y + h)] : []),
    ...(has(r + 1, c) ? [markOn(cut, false, y + h, x, x + w)] : []),
  ]);
  return { ...cut, boxes, actions, links, marks, over };
}

/** The mark on an edge, where least else is drawn, and rather near the middle. */
function markOn({ placed, segments }: Cut, down: boolean, on: number, from: number, to: number): Mark {
  const free = (x: number, y: number) => Math.min(26,
    ...[...placed.boxes.values()].map((box) => Math.hypot(Math.max(box.x - x, 0, x - box.x - box.w), Math.max(box.y - y, 0, y - box.y - box.h))),
    ...segments.map(([p, q]) => Math.hypot(Math.max(Math.min(p[0], q[0]) - x, 0, x - Math.max(p[0], q[0])), Math.max(Math.min(p[1], q[1]) - y, 0, y - Math.max(p[1], q[1])))));
  const middle = (from + to) / 2;
  const at = (spot: number) => (down ? { x: on, y: spot } : { x: spot, y: on });
  let best = { room: -Infinity, spot: middle };
  for (let spot = from + 30; spot <= to - 30; spot += 6) {
    const { x, y } = at(spot);
    const room = free(x, y) - Math.abs(spot - middle) / (to - from) * 4;
    if (room > best.room) best = { room, spot };
  }
  return { down, ...at(best.spot) };
}

/** The page that shows the whole of it lies the way it is shaped. */
export const turnOfPlan = ({ xs, ys }: TiledLayout): PageTurn => (xs.at(-1)! - xs[0] > (ys.at(-1)! - ys[0]) * 1.15 ? "landscape" : "portrait");
