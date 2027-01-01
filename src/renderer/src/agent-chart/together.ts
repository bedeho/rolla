// A chart with several topics: each is laid out on its own, and they stand beside or under each other with
// their names over them, in whichever way lets everything be drawn largest.
import type { Contents } from "./boxes";
import type { Graph } from "./graph";
import { type Box, extent, type Head, HEAD_FONTS, HEAD_ROOM, type Placed, type Point, thickness } from "./layout";
import { filled, LARGEST, type Room } from "./spread";
import type { Topic } from "./topics";
import { widthOf } from "./words";

export interface LaidTopic { topic: Topic; graph: Graph; contents: Contents; placed: Placed }

/** Between two topics, on the screen. */
const GAP = 64;
/** The same in a small picture of the chart, in the layout's own measures. */
const STILL_GAP = 260;

/** Everything in them as one drawing's. No two topics have a box in common. */
export const allOf = (list: readonly LaidTopic[]): { graph: Graph; contents: Contents } => ({
  graph: { nodes: list.flatMap(({ graph }) => graph.nodes), actions: list.flatMap(({ graph }) => graph.actions), frames: list.flatMap(({ graph }) => graph.frames), stands: new Map(list.flatMap(({ graph }) => [...graph.stands])) },
  contents: { nodes: new Map(list.flatMap(({ contents }) => [...contents.nodes])), actions: new Map(list.flatMap(({ contents }) => [...contents.actions])) },
});

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const noteOf = ({ chart }: Topic) => `${chart.states.length} position${chart.states.length === 1 ? "" : "s"}`;

/** Sets drawings down with their top left corners here. */
function setDown(list: ReadonlyArray<{ placed: Placed; at: Point }>): Placed {
  const boxes = new Map<string, Box>();
  const lines = new Map<string, Point[]>();
  for (const { placed, at } of list) {
    const room = extent(placed);
    const [dx, dy] = [Math.round(at[0] - room.x), Math.round(at[1] - room.y)];
    for (const [id, box] of placed.boxes) boxes.set(id, { ...box, x: box.x + dx, y: box.y + dy });
    for (const [id, line] of placed.lines) lines.set(id, line.map(([x, y]): Point => [x + dx, y + dy]));
  }
  return { boxes, lines };
}

/** The topics in one drawing that has the shape of this room. Without one they stand in a row without their names, for a small picture. */
export function together(list: readonly LaidTopic[], room: Room | null): Placed {
  const sizes = list.map(({ placed }) => extent(placed));
  if (!room || room.w <= 0 || room.h <= 0) {
    let x = 0;
    return setDown(list.map(({ placed }, index) => { const at: Point = [x, 0]; x += sizes[index].w + STILL_GAP; return { placed, at }; }));
  }
  const notes = list.map(({ topic }) => noteOf(topic));
  // A name is as large on the screen however small the chart is drawn, so a small topic still gets the room for its own.
  const names = list.map(({ topic }, index) => widthOf(topic.name, HEAD_FONTS.name) + HEAD_FONTS.note.size + widthOf(notes[index], HEAD_FONTS.note));
  const widthAt = (index: number, z: number) => Math.max(sizes[index].w, names[index] * thickness(z));
  const headAt = (z: number) => HEAD_ROOM * thickness(z);

  let best: { z: number; rows: number[][] } | null = null;
  for (let across = 1; across <= list.length; across++) {
    const rows: number[][] = [];
    list.forEach((_, index) => { if (index % across) rows[rows.length - 1].push(index); else rows.push([index]); });
    const fits = (z: number) => rows.every((row) => sum(row.map((index) => widthAt(index, z))) * z + (row.length - 1) * GAP <= room.w)
      && sum(rows.map((row) => Math.max(...row.map((index) => sizes[index].h)) + headAt(z))) * z + (rows.length - 1) * GAP <= room.h;
    let [low, high] = [0.01, LARGEST];
    if (fits(high)) low = high;
    else for (let step = 0; step < 24; step++) { const middle = (low + high) / 2; if (fits(middle)) low = middle; else high = middle; }
    if (!best || low >= best.z) best = { z: low, rows };
  }

  // What is left over is shared out, so that all of the room is used.
  const { z, rows } = best!;
  const [wide, high, gap, head] = [room.w / z, room.h / z, GAP / z, headAt(z)];
  const tall = rows.map((row) => Math.max(...row.map((index) => sizes[index].h)));
  const taller = Math.max(1, (high - gap * (rows.length - 1) - head * rows.length) / sum(tall));
  const down: Array<{ placed: Placed; at: Point }> = [];
  const heads: Head[] = [];
  let y = 0;
  rows.forEach((row, line) => {
    const widths = row.map((index) => widthAt(index, z));
    const wider = Math.max(1, (wide - gap * (row.length - 1)) / sum(widths));
    const h = tall[line] * taller;
    let x = 0;
    row.forEach((index, place) => {
      const { topic, graph, placed } = list[index];
      const w = widths[place] * wider;
      const drawn = filled(placed, graph, [w, h]);
      heads.push({ id: topic.id, name: topic.name, note: notes[index], x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(head) });
      down.push({ placed: drawn, at: [x + (w - extent(drawn).w) / 2, y + head] });
      x += w + gap;
    });
    y += head + h + gap;
  });
  return { ...setDown(down), heads };
}
