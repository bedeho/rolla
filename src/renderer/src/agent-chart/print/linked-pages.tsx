// The pages of the linked printout, as they are laid out in linked.ts.
import type { ReactElement } from "react";
import { INK } from "../colours";
import { Lines } from "../scene";
import { type Fitted, HOW, type LinkedLayout, MAP_TOP, type PageMap } from "./linked";
import { Arrow, Drawing, PageFoot, PageHead, Sheet } from "./page-parts";
import { A4, EDGE, FONT, HEAD, roomOn } from "./paper";

/** A page with positions and their choices. */
export function LinkedPage({ page: { pieces, boxes, actions, placed, room, turn, scale, name }, number, count, about: { title, over, across } }: { page: Fitted; number: number; count: number; about: LinkedLayout }): ReactElement {
  const paper = roomOn(turn);
  const [x, y] = [EDGE + (paper.w - room.w * scale) / 2, EDGE + HEAD + Math.min(24, (paper.h - room.h * scale) / 2)];
  const others = pieces.length - 1;
  // A chart on one page needs no name for the page.
  const [above, main] = count > 1 ? [across, name] : over === title ? ["", title] : [over, title];
  return (
    <Sheet turn={turn} name={`page-${number}`}>
      <PageHead turn={turn} number={number} over={above} title={main} note={count > 1 && others ? `and ${others} more position${others > 1 ? "s" : ""}` : undefined} />
      <PageFoot turn={turn} number={number} count={count} linked={count > 1} />
      <g transform={`translate(${x} ${y}) scale(${scale}) translate(${-room.x} ${-room.y})`}><Drawing placed={placed} boxes={boxes} actions={actions} /></g>
    </Sheet>
  );
}

/** The first page: every other page as a card, with where to begin and which pages lead where. */
export function MapPage({ map: { boxes, placed, room, turn, scale, begin, lines }, count, over }: { map: PageMap; count: number; over: string }): ReactElement {
  const [x, y] = [EDGE, EDGE + HEAD + lines.length * FONT.begin.line];
  return (
    <Sheet turn={turn} name="page-1">
      <PageHead turn={turn} number={1} over={over} title="Where everything is" />
      <PageFoot turn={turn} number={1} count={count} linked />
      <Lines lines={lines} font={FONT.begin} x={x} y={EDGE + HEAD} fill={INK.text} />
      <text x={x} y={y + 12} fontSize={FONT.begin.size} fontWeight="600" fill={INK.text}>{!lines.length && <tspan fontWeight="800">{`${begin} `}</tspan>}{HOW}</text>
      <g transform={`translate(${(A4[turn][0] - room.w * scale) / 2} ${y + MAP_TOP}) scale(${scale}) translate(${-room.x} ${-room.y})`}>
        {[...placed.lines].map(([id, points]) => <Arrow key={id} points={points} color={INK.edge} />)}
        {[...boxes].map(([id, box]) => { const { x: left, y: top } = placed.boxes.get(id)!; return <g key={id} transform={`translate(${left} ${top})`} data-page={id}>{box.drawing}</g>; })}
      </g>
    </Sheet>
  );
}
