// What both printouts share: the paper, how words are fitted to it, and how boxes and arrows are laid out.
// All of it is in CSS pixels on paper, 96 to the inch.
import type { ReactElement } from "react";
import type { ELK, ElkExtendedEdge } from "elkjs/lib/elk-api";
import type { PageTurn } from "../../../../shared/chart-pages";
import type { DrawnAction } from "../graph";
import { type Box, extent, type Placed, type Point, SETTINGS } from "../layout";
import { type Font, widthOf, wrap } from "../words";

export const PT = 96 / 72;
export const MM = 96 / 25.4;
export const A4: Record<PageTurn, [w: number, h: number]> = { portrait: [210 * MM, 297 * MM], landscape: [297 * MM, 210 * MM] };
export const TURNS: PageTurn[] = ["portrait", "landscape"];
/** White around a page, which most printers can't print on. */
export const EDGE = 10 * MM;

const font = (points: number, weight: number, line: number): Font => ({ size: points * PT, weight, line: line * PT });
export const FONT = {
  name: font(9.5, 700, 12),
  does: font(8.5, 500, 10.5),
  strong: font(8.5, 700, 10.5),
  heavy: font(8.5, 800, 10.5),
  tag: font(7.5, 700, 9.5),
  note: font(7.5, 500, 9.5),
  title: font(13, 800, 16),
  over: font(8.5, 600, 11),
  small: font(8, 600, 10),
  begin: font(9.5, 800, 13),
  /** Codes such as "7B". */
  code: font(11, 800, 12),
};

// ---------- Words ----------

/** A box never takes more lines than this, so it is always smaller than a sheet of paper. */
const MOST_LINES = 18;
/** The text in lines that are never wider than `width`, not even for one long word. */
export function fit(text: string, width: number, of: Font, most = MOST_LINES): string[] {
  const words = text.split(/\s+/).flatMap((word) => {
    if (widthOf(word, of) <= width) return [word];
    const parts = [""];
    for (const letter of word) if (widthOf(parts.at(-1)! + letter, of) > width) parts.push(letter); else parts[parts.length - 1] += letter;
    return parts.filter(Boolean);
  });
  const lines = wrap(words.join(" "), width, of);
  return lines.length > most ? [...lines.slice(0, most - 1), `${lines[most - 1].slice(0, -1)}…`] : lines;
}
/** On one line, cut short where it has to be. */
export function shorten(text: string, width: number, of: Font): string {
  if (widthOf(text, of) <= width) return text;
  let end = text.length;
  while (end > 1 && widthOf(`${text.slice(0, end).trimEnd()}…`, of) > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}
/** The first of these that fits on a line. */
export const firstThatFits = (options: string[], width: number, of: Font): string => options.find((option) => widthOf(option, of) <= width) ?? shorten(options.at(-1)!, width, of);
export const pagesOf = (pages: readonly number[]) => `page${pages.length > 1 ? "s" : ""} ${pages.join(", ")}`;
/** 0 is A, 26 is AA. */
export const letter = (index: number): string => (index < 26 ? "" : letter(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

/** Where a position is among the pages: "7B" is position B on page 7. */
export interface Spot { page: number; letter: string }
export const codeOf = ({ page, letter: at }: Spot): string => `${page}${at}`;
export const whereTo = ({ page, letter: at }: Spot): string => `Go to page ${page}, position ${at}`;

// ---------- Layout ----------

/** Something on the page, drawn from its top left corner. */
export interface PaperBox { w: number; h: number; drawing: ReactElement }

export type Engine = Pick<ELK, "layout">;
const CLOSER = {
  ...SETTINGS,
  // There are no boxes inside others, and parts of a chart that are not joined are set side by side.
  "elk.hierarchyHandling": "SEPARATE_CHILDREN",
  "elk.spacing.nodeNode": "14",
  "elk.layered.spacing.nodeNodeBetweenLayers": "26",
  "elk.spacing.edgeNode": "11",
  "elk.spacing.edgeEdge": "9",
  "elk.layered.spacing.edgeNodeBetweenLayers": "12",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "9",
  "elk.layered.thoroughness": "20",
};
export type Link = [id: string, from: string, to: string];
/** An action is a box of its own, with an arrow to it and one from it. */
export const linksOf = (actions: Iterable<DrawnAction>): Link[] => [...actions].flatMap(({ id, from, to }): Link[] => [[`${id}:in`, from, id], [`${id}:out`, id, to]]);

/** `first` are drawn at the beginning. */
export async function place(elk: Engine, boxes: ReadonlyMap<string, PaperBox>, links: Link[], direction: "DOWN" | "RIGHT", first: ReadonlySet<string> = new Set()): Promise<Placed> {
  const out = await elk.layout({
    id: "root",
    layoutOptions: { ...CLOSER, "elk.direction": direction },
    children: [...boxes].map(([id, { w, h }]) => ({ id, width: w, height: h, ...(first.has(id) ? { layoutOptions: { "elk.layered.layering.layerConstraint": "FIRST" } } : {}) })),
    edges: links.map(([id, from, to]) => ({ id, sources: [from], targets: [to] })),
  });
  return {
    boxes: new Map((out.children ?? []).map(({ id, x = 0, y = 0, width: w = 0, height: h = 0 }): [string, Box] => [id, { x, y, w, h }])),
    lines: new Map(((out.edges ?? []) as ElkExtendedEdge[]).flatMap(({ id, sections }): Array<[string, Point[]]> => (sections?.[0] ? [[id, [sections[0].startPoint, ...(sections[0].bendPoints ?? []), sections[0].endPoint].map(({ x, y }): Point => [x, y])]] : []))),
  };
}
/** The room a drawing takes, with its strokes. */
export const roomOf = (placed: Placed): Box => { const { x, y, w, h } = extent(placed); return { x: x - 3, y: y - 3, w: w + 6, h: h + 6 }; };

// ---------- The page ----------

/** What a chart is called at the top of every page: its title, and the instructional it came from. One line when they are the same. */
export function overlines(title: string, credit: string): string[] {
  const from = credit.replace(/^From /, "");
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return !from ? [title] : plain(from).includes(plain(title)) ? [from] : [title, credit];
}
/** In a somewhat smaller font where that is what it takes to say all of it. */
export function shrink(text: string, width: number, of: Font): { text: string; size: number } {
  const size = of.size * Math.max(0.78, Math.min(1, width / widthOf(text, of)));
  return { text: shorten(text, width, { ...of, size }), size };
}

export const HEAD = 17 * MM;
export const FOOTER = 8 * MM;
/** The room for a drawing between the top and the foot of a page. */
export const roomOn = (turn: PageTurn) => ({ w: A4[turn][0] - 2 * EDGE, h: A4[turn][1] - 2 * EDGE - HEAD - FOOTER });
