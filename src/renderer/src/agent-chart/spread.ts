// A chart spread out until it has the shape of the window: the boxes keep their size, and the room between them grows.
import type { Graph } from "./graph";
import { type Box, extent, FRAME_ROOM, type Placed, type Point } from "./layout";

/** Room for a drawing, on the screen. */
export interface Room { w: number; h: number }
/** The room for a drawing in the canvas. The key is over the top left corner, and what can be done along the bottom. */
export const EDGES = { top: 62, bottom: 44, side: 16 };
export const STILL_EDGES = { top: 8, bottom: 8, side: 16 };
export const roomIn = ({ clientWidth, clientHeight }: Element, { still = false, aside = false }: { still?: boolean; aside?: boolean }): Room => {
  const { top, bottom, side } = still ? STILL_EDGES : EDGES;
  return { w: clientWidth - 2 * side - (aside && clientWidth > 820 ? 345 : 0), h: clientHeight - top - bottom };
};

/** Boxes are drawn no larger than this when all of the chart is fitted in. */
export const LARGEST = 1.4;
/** Further apart than this, what belongs together no longer looks it. */
const MOST = 8;

/** The drawing with the middles of its boxes this many times as far from each other. */
function apart(laid: Placed, graph: Graph, by: Point): Placed {
  const frames = new Set(graph.frames.map((frame) => frame.id));
  const shift = ({ x, y, w, h }: Box): Point => [Math.round((x + w / 2) * (by[0] - 1)), Math.round((y + h / 2) * (by[1] - 1))];
  const shifts = new Map([...laid.boxes].filter(([id]) => !frames.has(id)).map(([id, box]) => [id, shift(box)]));
  const boxes = new Map([...laid.boxes].map(([id, box]): [string, Box] => { const [dx, dy] = shifts.get(id) ?? [0, 0]; return [id, { ...box, x: box.x + dx, y: box.y + dy }]; }));
  const lines = new Map<string, Point[]>();
  for (const { id, from, to } of graph.actions) for (const [name, a, b] of [[`${id}:in`, from, id], [`${id}:out`, id, to]]) {
    const line = laid.lines.get(name);
    if (line) lines.set(name, stretched(line, by, shifts.get(a)!, shifts.get(b)!));
  }
  for (const frame of graph.frames) {
    const inside = new Set(frame.members);
    const inner = graph.actions.filter((action) => inside.has(action.from) && inside.has(action.to)).map((action) => action.id);
    const held = [...inside, ...inner].map((id) => boxes.get(id)!);
    const points = inner.flatMap((id) => [...(lines.get(`${id}:in`) ?? []), ...(lines.get(`${id}:out`) ?? [])]);
    const left = Math.min(...held.map((box) => box.x - FRAME_ROOM.side), ...points.map(([x]) => x - 12));
    const top = Math.min(...held.map((box) => box.y - FRAME_ROOM.top), ...points.map(([, y]) => y - 12));
    boxes.set(frame.id, {
      x: left, y: top,
      w: Math.max(...held.map((box) => box.x + box.w + FRAME_ROOM.side), ...points.map(([x]) => x + 12)) - left,
      h: Math.max(...held.map((box) => box.y + box.h + FRAME_ROOM.side), ...points.map(([, y]) => y + 12)) - top,
    });
  }
  return { boxes, lines };
}

/** Its ends stay where they are on their boxes, and every stretch that ran straight still does. */
function stretched(line: Point[], by: Point, a: Point, b: Point): Point[] {
  const last = line.length - 1;
  const next = line.map(([x, y]): Point => [Math.round(x * by[0]), Math.round(y * by[1])]);
  for (const k of [0, 1] as const) {
    const level = (one: number, other: number) => Math.abs(line[one][k] - line[other][k]) < 2;
    let start = 0;
    while (start < last && level(start, start + 1)) start++;
    let end = last;
    while (end > 0 && level(end, end - 1)) end--;
    for (let index = 0; index <= start; index++) next[index][k] = line[index][k] + a[k];
    for (let index = Math.max(end, start + 1); index <= last; index++) next[index][k] = line[index][k] + b[k];
    // Straight from box to box, and no longer opposite each other: it steps aside halfway.
    if (last === 1 && start === last && a[k] !== b[k]) {
      const along = 1 - k;
      const middle = Math.round((line[0][along] + a[along] + line[1][along] + b[along]) / 2);
      const [from, to]: Point[] = [[0, 0], [0, 0]];
      from[k] = line[0][k] + a[k]; from[along] = line[0][along] + a[along];
      to[k] = line[1][k] + b[k]; to[along] = line[1][along] + b[along];
      const turn = (point: Point): Point => { const corner: Point = [...point]; corner[along] = middle; return corner; };
      return [from, turn(from), turn(to), to];
    }
  }
  return next;
}

/** The drawing spread out until it is this wide and this high, where it is smaller. */
export function filled(laid: Placed, graph: Graph, size: Point): Placed {
  const by = ([0, 1] as const).map((k) => {
    const wanted = size[k];
    const sizeAt = (times: number) => { const { w, h } = extent(apart(laid, graph, k ? [1, times] : [times, 1])); return k ? h : w; };
    if (sizeAt(1) >= wanted - 1) return 1;
    let [low, high] = [1, MOST];
    for (let step = 0; step < 14; step++) { const middle = (low + high) / 2; if (sizeAt(middle) > wanted) high = middle; else low = middle; }
    return low;
  }) as Point;
  return by[0] === 1 && by[1] === 1 ? laid : apart(laid, graph, by);
}

/** The drawing spread out, in the direction that has room to spare, until it fills this room. */
export function spread(laid: Placed, graph: Graph, room: Room | null): Placed {
  if (!room || room.w <= 0 || room.h <= 0 || !laid.boxes.size) return laid;
  const { w, h } = extent(laid);
  const z = Math.min(LARGEST, room.w / w, room.h / h);
  return filled(laid, graph, [room.w / z, room.h / z]);
}
