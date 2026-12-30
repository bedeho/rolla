// The way of one arrow between two boxes that stay where they are: around every other box, with few
// bends, and beside other arrows rather than on top of them. The layout (layout.ts) draws a whole chart
// and moves its boxes to do so; this is for when someone has put a box somewhere, and only its own
// arrows are to follow.
import type { Box, Direction, Point } from "./layout";

/** Room kept between an arrow and a box it passes. */
const ROOM = 14;
/** Two arrows closer than this look like one. */
const APART = 9;
const COST = { bend: 60, cross: 45, along: 6, side: 90, back: 260, off: 0.1 };
/** How far around both ends a way is looked for first. */
const AROUND = 260;

interface Side { axis: 0 | 1; out: 1 | -1 }
const SIDES: Side[] = [{ axis: 1, out: 1 }, { axis: 1, out: -1 }, { axis: 0, out: 1 }, { axis: 0, out: -1 }];
const low = (box: Box, axis: 0 | 1) => (axis ? box.y : box.x);
const size = (box: Box, axis: 0 | 1) => (axis ? box.h : box.w);

/** Where on a side an arrow may begin or end: in line with the other box when it can be, and off the middle for a second arrow. */
function ports(box: Box, other: Box, { axis, out }: Side): Point[] {
  const across = axis ? 0 : 1;
  const from = low(box, across);
  const length = size(box, across);
  const middle = low(other, across) + size(other, across) / 2;
  const inLine = Math.min(from + length * 0.85, Math.max(from + length * 0.15, middle));
  const edge = low(box, axis) + (out > 0 ? size(box, axis) : 0);
  return [...new Set([0.5, 0.3, 0.7].map((share) => Math.round(from + length * share)).concat(Math.round(inLine)))].map((at): Point => (axis ? [at, edge] : [edge, at]));
}

const sorted = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
const firstAtLeast = (values: number[], value: number) => {
  let [from, to] = [0, values.length];
  while (from < to) { const middle = (from + to) >> 1; if (values[middle] < value) from = middle + 1; else to = middle; }
  return from;
};

/** The smallest first. */
class Queue {
  private readonly items: number[] = [];
  private readonly costs: number[] = [];
  get empty(): boolean { return !this.items.length; }
  push(item: number, cost: number): void {
    let at = this.items.length;
    while (at) {
      const up = (at - 1) >> 1;
      if (this.costs[up] <= cost) break;
      this.items[at] = this.items[up]; this.costs[at] = this.costs[up];
      at = up;
    }
    this.items[at] = item; this.costs[at] = cost;
  }
  pop(): number {
    const first = this.items[0];
    const [item, cost] = [this.items.pop()!, this.costs.pop()!];
    const count = this.items.length;
    if (count) {
      let at = 0;
      for (let down = 1; down < count; down = 2 * at + 1) {
        if (down + 1 < count && this.costs[down + 1] < this.costs[down]) down++;
        if (this.costs[down] >= cost) break;
        this.items[at] = this.items[down]; this.costs[at] = this.costs[down];
        at = down;
      }
      this.items[at] = item; this.costs[at] = cost;
    }
    return first;
  }
}

function search(a: Box, b: Box, boxes: Box[], lines: Point[][], direction: Direction): Point[] | null {
  const forward = direction === "DOWN" ? 1 : 0;
  const ends = ([[a, b, true], [b, a, false]] as const).map(([box, other, leaves]) => SIDES.flatMap((side) => ports(box, other, side).map((port) => {
    const stub: Point = [port[0] + (side.axis ? 0 : side.out * ROOM), port[1] + (side.axis ? side.out * ROOM : 0)];
    // Out of the bottom and into the top, when the chart runs down.
    const usual = side.axis === forward && side.out === (leaves ? 1 : -1);
    // From the middle of its side, unless being off it saves a bend.
    const across = side.axis ? 0 : 1;
    const off = Math.abs(port[across] - low(box, across) - size(box, across) / 2) * COST.off;
    return { port, stub, axis: side.axis, cost: off + (usual ? 0 : side.axis === forward ? COST.back : COST.side) };
  })));
  const stretches = lines.flatMap((line) => line.slice(1).map((to, index) => [line[index], to] as const));
  const tracks = (axis: 0 | 1) => sorted([
    ...ends.flat().map(({ stub }) => stub[axis]),
    ...[a, b, ...boxes].flatMap((box) => [low(box, axis) - ROOM, low(box, axis) + size(box, axis) + ROOM]),
    ...stretches.flatMap(([from, to]) => (Math.abs(from[axis] - to[axis]) < 1 ? [from[axis] - APART - 3, from[axis] + APART + 3] : [])),
  ].map(Math.round));
  const [xs, ys] = [tracks(0), tracks(1)];
  const wide = xs.length;
  const count = wide * ys.length;
  // The stretch from each crossing to the next one right, and to the next one down: what it costs beside its length.
  const extra = [new Float64Array(count), new Float64Array(count)];
  for (const box of [a, b, ...boxes]) {
    const [x0, x1] = [firstAtLeast(xs, box.x - ROOM + 1), firstAtLeast(xs, box.x + box.w + ROOM)];
    const [y0, y1] = [firstAtLeast(ys, box.y - ROOM + 1), firstAtLeast(ys, box.y + box.h + ROOM)];
    for (let y = y0; y < y1; y++) for (let x = Math.max(0, x0 - 1); x < x1; x++) extra[0][y * wide + x] = Infinity;
    for (let y = Math.max(0, y0 - 1); y < y1; y++) for (let x = x0; x < x1; x++) extra[1][y * wide + x] = Infinity;
  }
  for (const [from, to] of stretches) {
    const upright = Math.abs(from[0] - to[0]) < 1;
    const [along, across] = upright ? [ys, xs] : [xs, ys];
    const [k, j] = upright ? [1, 0] : [0, 1];
    const [start, end] = [Math.min(from[k], to[k]), Math.max(from[k], to[k])];
    const [first, last] = [firstAtLeast(along, start), firstAtLeast(along, end)];
    const at = (i: number, line: number) => (upright ? i * wide + line : line * wide + i);
    for (let line = firstAtLeast(across, from[j] - APART + 1); line < across.length && across[line] < from[j] + APART; line++)
      for (let i = Math.max(0, first - 1); i < last && i < along.length - 1; i++) extra[upright ? 1 : 0][at(i, line)] += COST.along * (Math.min(end, along[i + 1]) - Math.max(start, along[i]));
    const before = firstAtLeast(across, from[j]) - 1;
    if (before >= 0 && before < across.length - 1) for (let i = first; i < along.length && along[i] <= end; i++) extra[upright ? 0 : 1][at(i, before)] += COST.cross;
  }

  // Each crossing twice: come to along x, and along y.
  const best = new Float64Array(count * 2).fill(Infinity);
  const came = new Int32Array(count * 2).fill(-1);
  const queue = new Queue();
  const place = ([x, y]: Point) => firstAtLeast(ys, y) * wide + firstAtLeast(xs, x);
  const goals = new Map<number, (typeof ends)[number]>();
  for (const end of ends[1]) { const at = place(end.stub); goals.set(at, [...(goals.get(at) ?? []), end]); }
  const goalBox = [Math.min(...ends[1].map(({ stub }) => stub[0])), Math.max(...ends[1].map(({ stub }) => stub[0])), Math.min(...ends[1].map(({ stub }) => stub[1])), Math.max(...ends[1].map(({ stub }) => stub[1]))];
  const guess = (at: number) => { const [x, y] = [xs[at % wide], ys[(at / wide) | 0]]; return Math.max(goalBox[0] - x, x - goalBox[1], 0) + Math.max(goalBox[2] - y, y - goalBox[3], 0); };
  const starts = new Map<number, Point>();
  for (const { port, stub, axis, cost } of ends[0]) {
    const at = place(stub) * 2 + axis;
    if (cost < best[at]) { best[at] = cost; starts.set(at, port); queue.push(at, cost + guess(at >> 1)); }
  }
  let end: { at: number; port: Point; cost: number } | null = null;
  const done = new Uint8Array(count * 2);
  while (!queue.empty) {
    const now = queue.pop();
    if (done[now]) continue;
    done[now] = 1;
    const at = now >> 1;
    const axis = now & 1;
    if (end && best[now] + guess(at) >= end.cost) break;
    for (const goal of goals.get(at) ?? []) { const cost = best[now] + goal.cost + (goal.axis === axis ? 0 : COST.bend); if (!end || cost < end.cost) end = { at: now, port: goal.port, cost }; }
    const [x, y] = [at % wide, (at / wide) | 0];
    for (const [next, k, length] of [
      [x + 1 < wide ? at + 1 : -1, 0, x + 1 < wide ? xs[x + 1] - xs[x] + extra[0][at] : 0], [x ? at - 1 : -1, 0, x ? xs[x] - xs[x - 1] + extra[0][at - 1] : 0],
      [y + 1 < ys.length ? at + wide : -1, 1, y + 1 < ys.length ? ys[y + 1] - ys[y] + extra[1][at] : 0], [y ? at - wide : -1, 1, y ? ys[y] - ys[y - 1] + extra[1][at - wide] : 0],
    ]) {
      if (next < 0 || length === Infinity) continue;
      const to = next * 2 + k;
      const cost = best[now] + length + (k === axis ? 0 : COST.bend);
      if (cost < best[to]) { best[to] = cost; came[to] = now; queue.push(to, cost + guess(next)); }
    }
  }
  if (!end) return null;
  const way: Point[] = [end.port];
  let at = end.at;
  for (; ; at = came[at]) { way.push([xs[(at >> 1) % wide], ys[((at >> 1) / wide) | 0]]); if (came[at] < 0) break; }
  way.push(starts.get(at)!);
  return way.reverse().filter((point, index, all) => !index || index === all.length - 1 || !([0, 1] as const).some((k) => all[index - 1][k] === point[k] && all[index + 1][k] === point[k]));
}

const touches = (box: Box, x0: number, y0: number, x1: number, y1: number) => box.x < x1 && box.x + box.w > x0 && box.y < y1 && box.y + box.h > y0;

/** Null when there is no way: a box stands on top of one of the ends. */
export function route(a: Box, b: Box, boxes: Box[], lines: Point[][], direction: Direction): Point[] | null {
  const [x0, y0, x1, y1] = [Math.min(a.x, b.x) - AROUND, Math.min(a.y, b.y) - AROUND, Math.max(a.x + a.w, b.x + b.w) + AROUND, Math.max(a.y + a.h, b.y + b.h) + AROUND];
  const near = search(a, b, boxes.filter((box) => touches(box, x0, y0, x1, y1)), lines.filter((line) => line.some(([x, y], index) => index > 0 && touches({ x: Math.min(x, line[index - 1][0]), y: Math.min(y, line[index - 1][1]), w: Math.abs(x - line[index - 1][0]) + 1, h: Math.abs(y - line[index - 1][1]) + 1 }, x0, y0, x1, y1))), direction);
  return near && near.every(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1) ? near : search(a, b, boxes, lines, direction) ?? near;
}

/** Whether a line runs through a box. */
export const runsThrough = (line: Point[], box: Box): boolean => line.some(([x, y], index) => {
  if (!index) return false;
  const [u, v] = line[index - 1];
  return Math.min(x, u) < box.x + box.w - 1 && Math.max(x, u) > box.x + 1 && Math.min(y, v) < box.y + box.h - 1 && Math.max(y, v) > box.y + 1;
});
