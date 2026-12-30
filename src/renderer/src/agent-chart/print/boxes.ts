// Every box on paper: what it says, in the lines it takes, and so how large it is.
import { createElement } from "react";
import { cue, FOOT } from "../boxes";
import { type DrawnAction, type DrawnNode, isDefault } from "../graph";
import { widthOf } from "../words";
import { LinkCard, Move, PageCard, PositionCard, Question, type StripWords } from "./cards";
import { codeOf, firstThatFits, fit, FONT, pagesOf, type PaperBox, type Spot, whereTo } from "./paper";

const CARD = 168;
const SHOT = 94;
const STEP = 156;
const LINK = 204;
const PAGE = 196;
const STRIP = 20;

/** Said of a position to begin at, or of the one the whole printout is about. */
export type Tag = "Start here" | "This position";
/** What stands above a position whose choices are on this page. */
export type Strip =
  /** What an arrow on another page can lead to, by its code, and the pages those are on. */
  | { of: "place"; spot: Spot; from: readonly number[]; start: Tag | null }
  | { of: "start"; says: Tag }
  /** More of a choice that is too large for one page. */
  | { of: "more"; spot: Spot };

function stripWords(strip: Strip): StripWords {
  if (strip.of !== "place") return { code: null, says: strip.of === "start" ? strip.says : `More from ${codeOf(strip.spot)}`, x: 10 };
  const { from, start } = strip;
  const code = codeOf(strip.spot);
  const x = 18 + widthOf(code, FONT.code);
  const said = !from.length ? [start ?? ""]
    : start === "Start here" ? [`Start here, or from ${pagesOf(from)}`, `Start, or from ${from.join(", ")}`, `Start, or from ${from.length} pages`]
      : [`from ${pagesOf(from)}`, `from ${from.length} pages`];
  return { code, says: firstThatFits(said, CARD - x - 8, FONT.tag), x };
}

/** A position. `more` are the pages its choice goes on on. */
export function cardBox({ name, mark, ways }: DrawnNode, picture: string | null, strip: Strip | null = null, more: readonly number[] = []): PaperBox {
  const width = CARD - 20;
  const lines = fit(name, width, FONT.name);
  const others = ways.length ? fit(`You also get here: ${ways.join(" · ")}`, width, FONT.note, 6) : [];
  const foot = mark && mark !== "start" ? FOOT[mark] : null;
  const onward = more.length ? firstThatFits([`More on ${pagesOf(more)}`, `More on ${more.length} pages`], width, FONT.tag) : null;
  const nameAt = (strip ? STRIP : 0) + (picture ? SHOT : 0) + 7;
  const waysAt = nameAt + lines.length * FONT.name.line + (others.length ? 2 : 0);
  const footAt = waysAt + others.length * FONT.note.line + 2;
  const moreAt = footAt + (foot ? FONT.tag.line : 0);
  const h = moreAt + (onward ? FONT.tag.line : 0) + (foot || onward ? 7 : 5);
  const begins = strip?.of === "start" || (strip?.of === "place" && strip.start !== null);
  return { w: CARD, h, drawing: createElement(PositionCard, {
    w: CARD, h, strip: strip && stripWords(strip), stripHeight: STRIP, picture, pictureHeight: SHOT,
    name: lines, nameAt, ways: others, waysAt, foot, footAt, more: onward, moreAt,
    mark: mark === "won" || mark === "lost" ? mark : begins ? "start" : null,
  }) };
}

/** Stands for a position on another page. */
export function linkBox({ name }: DrawnNode, spot: Spot): PaperBox {
  const lines = fit(name, LINK - 62, FONT.strong);
  const h = Math.max(44, 12 + FONT.tag.line + lines.length * FONT.strong.line);
  const where = firstThatFits([whereTo(spot), `Page ${spot.page}, position ${spot.letter}`], LINK - 54 - 15, FONT.tag);
  return { w: LINK, h, drawing: createElement(LinkCard, { w: LINK, h, code: codeOf(spot), where, name: lines }) };
}

/** A question. `notes` are said under it, when it has no position before it to say them. */
export function askBox({ name }: DrawnNode, notes: string[] = []): PaperBox {
  const lines = fit(name, STEP - 24, FONT.strong);
  const h = 18 + lines.length * FONT.strong.line + notes.length * FONT.tag.line;
  return { w: STEP, h, drawing: createElement(Question, { w: STEP, h, name: lines, notes }) };
}

export function stepBox(action: DrawnAction): PaperBox {
  const { by, when, does, calm } = action;
  const width = STEP - 18;
  const lines = fit(does, width, FONT.does);
  const [who, what] = when ? cue(when.text) : [calm ?? "", ""];
  const cues = what ? fit(what, width, FONT.does) : [];
  const split = who ? 5 + FONT.tag.line + cues.length * FONT.does.line + 4 : 0;
  const h = split + 5 + FONT.tag.line + lines.length * FONT.does.line + 6;
  return { w: STEP, h, drawing: createElement(Move, { w: STEP, h, split, who, about: when ? when.about : null, usual: isDefault(action), cues, by, does: lines }) };
}

/** A page on the map of all pages, with the positions on it. */
export function pageBox(number: number, positions: Array<{ letter: string; name: string; start: boolean }>): PaperBox {
  let y = 8;
  const rows = positions.map(({ letter, name, start }) => {
    const row = { y, letter, start, name: fit(name, PAGE - 80, start ? FONT.heavy : FONT.does) };
    y += row.name.length * FONT.does.line + 4;
    return row;
  });
  const h = Math.max(44, y + 5);
  return { w: PAGE, h, drawing: createElement(PageCard, { w: PAGE, h, number, rows }) };
}
