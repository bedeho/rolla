// Linked pages: each page is a whole piece of the chart. A position is shown with its full choice in one
// place only; anywhere else an arrow reaches it, a green card says which page, and which position on it.
import type { PageTurn } from "../../../../shared/chart-pages";
import type { DrawnAction, DrawnGroup } from "../graph";
import type { Box, Placed } from "../layout";
import { widthOf } from "../words";
import { askBox, cardBox, linkBox, pageBox, stepBox, type Strip, type Tag } from "./boxes";
import { A4, codeOf, EDGE, type Engine, fit, FONT, letter, type Link, linksOf, pagesOf, type PaperBox, place, roomOf, roomOn, type Spot, TURNS } from "./paper";
import { endsOf, type Walk } from "./walk";

/** Smaller than this the words are hard to read on paper, so a page never holds more than fits. */
export const SMALLEST = 0.94;
const LARGEST = 1.12;

/** A position with all that can happen from it, or a part of that when it is too much for one page. */
export interface Piece { id: string; part: number; of: number; actions: DrawnAction[] }
/** The first part is what arrows lead to. The others are boxes of their own. */
const boxKey = ({ id, part }: Piece): string => (part > 1 ? `${id}~${part}` : id);

interface View {
  walk: Walk;
  starts: readonly string[];
  tag: (id: string) => Tag | null;
  /** Null without pictures. */
  pictures: ReadonlyMap<string, string> | null;
  /** The positions that have a page to turn to, in the order they are met. */
  homes: readonly string[];
  /** The pages each position is reached from, or null while they are not known. */
  spots: Map<string, { spot: Spot; from: number[]; more: number[] }> | null;
}
/** Boxes and arrows laid out for a page, with the room they take and the size they are drawn at. */
interface Drawn { boxes: Map<string, PaperBox>; placed: Placed; room: Box; turn: PageTurn; scale: number }
export interface Fitted extends Drawn { pieces: Piece[]; actions: DrawnAction[]; /** What the page is called. */ name: string }

export interface LinkedLayout {
  /** The first page of several: all the others, and where to begin. */
  map: PageMap | null;
  /** The rest, in order. */
  pages: Fitted[];
  spots: ReadonlyMap<string, Spot>;
  title: string;
  over: string;
  /** Over each page when there are several, which have names of their own. */
  across: string;
}
export interface PageMap extends Drawn { /** Where to begin, in a sentence of its own in as many lines when it is long. */ begin: string; lines: string[] }

// Until the pages are known a card is drawn with these: they take the same room as the real ones.
const SOMEWHERE = { spot: { page: 10, letter: "A" }, from: [10], more: [10] };

/** What stands on a page that holds these pieces. */
function partsOf(pieces: Piece[], { walk, starts, tag, pictures, homes, spots }: View): { boxes: Map<string, PaperBox>; actions: DrawnAction[] } {
  const boxes = new Map<string, PaperBox>();
  const actions = new Map<string, DrawnAction>();
  /** All of a position's choice is on this page. */
  const whole = new Set(pieces.filter(({ of }) => of === 1).map(({ id }) => id));
  for (const piece of pieces) {
    const { id, part, of } = piece;
    const node = walk.nodes.get(id)!;
    const start = tag(id);
    const at = spots?.get(id) ?? SOMEWHERE;
    const more = part === 1 && of > 1 ? at.more : [];
    // While the pages are not known: whether another page may lead here.
    const named = spots ? at.spot.letter !== "" : starts.includes(id) || of > 1 || homes.some((other) => !whole.has(other) && endsOf(walk, walk.choiceOf(other)).includes(id));
    const strip: Strip | null = part > 1 ? { of: "more", spot: at.spot } : named ? { of: "place", spot: at.spot, from: at.from, start } : start ? { of: "start", says: start } : null;
    boxes.set(boxKey(piece), node.kind === "junction"
      ? askBox(node, part > 1 ? [`More from ${codeOf(at.spot)}`] : [...(start ? [named ? `${codeOf(at.spot)}: ${start.toLowerCase()}` : start] : []), ...(more.length ? [`More on ${pagesOf(more)}`] : [])])
      : cardBox(node, pictures?.get(id) ?? null, strip, more));
    for (const action of piece.actions) actions.set(action.id, action.from === id ? { ...action, from: boxKey(piece) } : action);
  }
  for (const { to } of actions.values()) {
    if (boxes.has(to)) continue;
    const node = walk.nodes.get(to)!;
    boxes.set(to, walk.isQuestion(to) ? askBox(node) : homes.includes(to) ? linkBox(node, (spots?.get(to) ?? SOMEWHERE).spot) : cardBox(node, pictures?.get(to) ?? null));
  }
  for (const action of actions.values()) boxes.set(action.id, stepBox(action));
  return { boxes, actions: [...actions.values()] };
}

/** The largest these can be drawn on one A4 page, with `above` left free at its top. */
async function largest(elk: Engine, boxes: Map<string, PaperBox>, links: Link[], { most, above = 0, first }: { most: number; above?: number; first?: ReadonlySet<string> }): Promise<Drawn> {
  let best: Drawn | null = null;
  for (const direction of ["DOWN", "RIGHT"] as const) {
    const placed = await place(elk, boxes, links, direction, first);
    const room = roomOf(placed);
    for (const turn of TURNS) {
      const paper = roomOn(turn);
      const scale = Math.min(paper.w / room.w, (paper.h - above) / room.h, most);
      if (!best || scale > best.scale + 0.02) best = { boxes, placed, room, turn, scale };
    }
  }
  return best!;
}
const firstOf = (pieces: Piece[], { starts }: View): Set<string> => new Set(pieces.filter(({ id }) => starts.includes(id)).slice(0, 1).map(boxKey));

/** Whether these can be read on one page. */
async function readable(elk: Engine, pieces: Piece[], view: View): Promise<boolean> {
  const { boxes, actions } = partsOf(pieces, view);
  const papers = TURNS.map(roomOn);
  // The boxes alone may already be too much.
  if ([...boxes.values()].reduce((sum, { w, h }) => sum + w * h, 0) * SMALLEST ** 2 > papers[0].w * papers[0].h) return false;
  for (const direction of ["DOWN", "RIGHT"] as const) {
    const room = roomOf(await place(elk, boxes, linksOf(actions), direction, firstOf(pieces, view)));
    if (papers.some((paper) => room.w * SMALLEST <= paper.w && room.h * SMALLEST <= paper.h)) return true;
  }
  return false;
}

/** Shares the chart out over pages. Pieces are joined for as long as their page can be read, the ones with most arrows between them first. */
async function split(elk: Engine, view: View, groups: readonly DrawnGroup[]): Promise<Piece[][]> {
  const { walk, homes } = view;
  const at = ({ id, part }: Piece) => homes.indexOf(id) + part / 1000;
  const sorted = (pieces: Piece[]) => [...pieces].sort((a, b) => at(a) - at(b));
  const known = new Map<string, boolean>();
  const fits = async (pieces: Piece[]): Promise<boolean> => {
    const key = JSON.stringify(sorted(pieces).map((piece) => [boxKey(piece), piece.actions.map((action) => action.id)]));
    let answer = known.get(key);
    if (answer === undefined) known.set(key, (answer = await readable(elk, sorted(pieces), view)));
    return answer;
  };

  /** A position's choice, in as few parts as it takes. */
  const cut = async (id: string): Promise<Piece[]> => {
    const whole: Piece = { id, part: 1, of: 1, actions: walk.choiceOf(id) };
    const ways = walk.waysOut(id);
    if (ways.length < 2 || await fits([whole])) return [whole];
    const inParts = (shares: number[]): Piece[] => {
      let end = 0;
      return shares.map((share, index) => ({ id, part: index + 1, of: shares.length, actions: [...new Set(ways.slice(end, (end += share)).flat())] }));
    };
    // As much on each page as fits.
    const shares: number[] = [];
    for (let left = ways.length; left; left -= shares.at(-1)!) {
      let [least, most] = [1, left];
      while (least < most) {
        const many = Math.ceil((least + most) / 2);
        if (await fits([inParts([...shares, many, ways.length])[shares.length]])) least = many; else most = many - 1;
      }
      shares.push(least);
    }
    // Rather the same on each, where that fits too: one move alone on the last page looks lost.
    const even = inParts(shares.map((_, index) => Math.floor(((index + 1) * ways.length) / shares.length) - Math.floor((index * ways.length) / shares.length)));
    for (const part of even) if (!(await fits([part]))) return inParts(shares);
    return even;
  };

  let pages: Piece[][] = [];
  for (const id of homes) pages.push(...(await cut(id)).map((piece) => [piece]));
  const leads = new Map(pages.flat().map((piece) => [piece, endsOf(walk, piece.actions)]));
  const endsIn = (page: Piece[]) => new Set(page.flatMap((piece) => leads.get(piece)!));
  const leadTo = (a: Piece[], b: Piece[]) => a.flatMap((piece) => leads.get(piece)!).filter((id) => b.some((piece) => piece.part === 1 && piece.id === id)).length;
  const together = (a: Piece[], b: Piece[]) => groups.some(({ members }) => [...a, ...b].every(({ id }) => members.includes(id)));
  // First only positions that lead to each other. Then what is left over and ends in the same places.
  for (const joined of [true, false]) for (let again = true; again;) {
    again = false;
    const pairs = pages.flatMap((a, index) => pages.slice(index + 1).map((b) => {
      const links = leadTo(a, b) + leadTo(b, a);
      const others = endsIn(b);
      const shared = [...endsIn(a)].filter((id) => others.has(id)).length;
      return { a, b, links, shared, worth: links * 3 + shared + (together(a, b) ? 1.5 : 0) - (a.length + b.length) * 0.4 };
    })).filter(({ a, b, links, shared }) => (joined ? links : shared) && !a.some(({ id }) => b.some((piece) => piece.id === id))).sort((p, q) => q.worth - p.worth);
    for (const { a, b } of pairs) if (await fits([...a, ...b])) { pages = [...pages.filter((page) => page !== a && page !== b), [...a, ...b]]; again = true; break; }
  }
  return pages.map(sorted).sort((a, b) => at(a[0]) - at(b[0]));
}

export async function layLinked(elk: Engine, { walk, starts, tag, pictures, groups, title, over, across }: { walk: Walk; starts: readonly string[]; tag: View["tag"]; pictures: View["pictures"]; groups: readonly DrawnGroup[]; title: string; over: string; across: string }): Promise<LinkedLayout> {
  const homes = walk.reachable(starts).filter((id) => starts.includes(id) || tag(id) !== null || walk.choiceOf(id).length > 0);
  const view: View = { walk, starts, tag, pictures, homes, spots: null };
  const shares = await split(elk, view, groups);
  // The map of the pages comes first, unless there is only one.
  const before = shares.length > 1 ? 2 : 1;
  const count = shares.length + before - 1;
  const spots = new Map<string, { spot: Spot; from: number[]; more: number[] }>();
  shares.forEach((pieces, index) => {
    const page = index + before;
    let next = 0;
    for (const { id, part } of pieces) if (part === 1) {
      const pagesWith = (is: (piece: Piece) => boolean) => shares.flatMap((other, at) => (at !== index && other.some(is) ? [at + before] : []));
      const from = pagesWith((piece) => endsOf(walk, piece.actions).includes(id));
      const more = pagesWith((piece) => piece.id === id);
      // Only what is turned to from somewhere needs a letter to be found by.
      const named = from.length > 0 || more.length > 0 || (starts.includes(id) && count > 1);
      spots.set(id, { spot: { page, letter: named ? letter(next++) : "" }, from, more });
    }
  });
  const places = new Map([...spots].map(([id, { spot }]) => [id, spot]));

  const pages: Fitted[] = [];
  for (const pieces of shares) {
    const { boxes, actions } = partsOf(pieces, { ...view, spots });
    const drawn = await largest(elk, boxes, linksOf(actions), { most: LARGEST, first: firstOf(pieces, view) });
    const [{ id, part }] = pieces;
    pages.push({ ...drawn, pieces, actions, name: `${walk.nodes.get(id)!.name}${part > 1 ? " (more)" : ""}` });
  }
  return { map: before > 1 ? await layMap(elk, walk, homes.filter((id) => tag(id)), shares, places) : null, pages, spots: places, title, over, across };
}

/** Every page as a card, with arrows between the pages that lead to each other. */
async function layMap(elk: Engine, walk: Walk, starts: readonly string[], shares: Piece[][], spots: ReadonlyMap<string, Spot>): Promise<PageMap> {
  const boxes = new Map<string, PaperBox>();
  const links = new Map<string, Link>();
  const link = (from: number, to: number) => { if (from !== to) links.set(`${from}-${to}`, [`${from}-${to}`, String(from), String(to)]); };
  shares.forEach((pieces, index) => {
    const number = index + 2;
    boxes.set(String(number), pageBox(number, pieces.map(({ id, part }) => part > 1
      ? { letter: "", name: `${walk.nodes.get(id)!.name} (more)`, start: false }
      : { letter: spots.get(id)!.letter, name: walk.nodes.get(id)!.name, start: starts.includes(id) })));
    for (const { id, part, actions } of pieces) {
      for (const end of endsOf(walk, actions)) { const to = spots.get(end); if (to) link(number, to.page); }
      if (part > 1) link(spots.get(id)!.page, number);
    }
  });
  // Where to begin has lines of its own when there are many starts.
  const begin = `Start at ${starts.map((id) => codeOf(spots.get(id)!)).join(", ")}.`;
  const wide = A4.portrait[0] - 2 * EDGE;
  const lines = widthOf(`${begin} ${HOW}`, FONT.begin) > wide ? fit(begin, wide, FONT.begin) : [];
  return { ...await largest(elk, boxes, [...links.values()], { most: 1.15, above: MAP_TOP + lines.length * FONT.begin.line }), begin, lines };
}
export const HOW = "A green card names the page to turn to, and the letter of the position to go on from there.";
/** From the top of the map page to its drawing. */
export const MAP_TOP = 40;
