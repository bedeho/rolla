// What is on the pages of both printouts: the paper with its watermark, the top and the foot, and the drawing.
import type { ReactElement, ReactNode } from "react";
import lockupDark from "../../../../../resources/brand/rolla-lockup-dark.svg?raw";
import lockup from "../../../../../resources/brand/rolla-lockup-light.svg?raw";
import watermark from "../../../../../resources/brand/rolla-watermark-light.svg?raw";
import { WEBSITE_NAME } from "../../../../shared/app-config";
import type { PageTurn } from "../../../../shared/chart-pages";
import { INK } from "../colours";
import type { DrawnAction } from "../graph";
import { type Box, pathOf, type Placed, type Point } from "../layout";
import { widthOf } from "../words";
import { A4, EDGE, FONT, MM, type PaperBox, PT, shorten, shrink } from "./paper";

export function Arrow({ points, color, head = 8 }: { points: Point[]; color: string; head?: number }): ReactElement {
  const [before, tip] = points.slice(-2);
  const turn = Math.atan2(tip[1] - before[1], tip[0] - before[0]);
  const end: Point = [tip[0] - Math.cos(turn) * head * 0.7, tip[1] - Math.sin(turn) * head * 0.7];
  return <>
    <path d={pathOf([...points.slice(0, -1), end])} fill="none" stroke={color} strokeWidth="1.5" />
    <path d={`M0 0L${-head} ${-head * 0.55}V${head * 0.55}z`} fill={color} transform={`translate(${tip}) rotate(${(turn * 180) / Math.PI})`} />
  </>;
}

/** Whether the line to an action's words tells of something they do, as on screen. */
const theyBegin = ({ when, by }: DrawnAction): boolean => (when ? when.about !== "you" : by === "they");

const NEAR = 10;
const touches = (area: Box | undefined, x1: number, y1: number, x2: number, y2: number) => !area || (x1 < area.x + area.w + NEAR && x2 > area.x - NEAR && y1 < area.y + area.h + NEAR && y2 > area.y - NEAR);
/** Everything that was laid out, or only what can be seen in `area`. */
export function Drawing({ placed, boxes, actions, area }: { placed: Placed; boxes: ReadonlyMap<string, PaperBox>; actions: readonly DrawnAction[]; area?: Box }): ReactElement {
  return <>
    {actions.flatMap((action) => ([["in", theyBegin(action), 6.5], ["out", action.by === "they", 8]] as const).map(([end, they, head]) => {
      const line = placed.lines.get(`${action.id}:${end}`);
      const [xs, ys] = [0, 1].map((k) => line?.map((point) => point[k]) ?? []);
      return line && touches(area, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)) && <Arrow key={`${action.id}:${end}`} points={line} color={INK[they ? "they-line" : "you-line"]} head={head} />;
    }))}
    {[...boxes].map(([id, box]) => {
      const { x, y, w, h } = placed.boxes.get(id)!;
      return touches(area, x, y, x + w, y + h) && <g key={id} transform={`translate(${x} ${y})`} data-id={id}>{box.drawing}</g>;
    })}
  </>;
}

/** What is inside an SVG file, to be drawn in another. */
const inside = (svg: string) => ({ __html: svg.slice(svg.indexOf(">", svg.indexOf("<svg")) + 1, svg.lastIndexOf("</svg>")).replace(/<title>.*?<\/title>/, "") });
const [LOGO, ON_DARK, WATERMARK] = [inside(lockup), inside(lockupDark), inside(watermark)];
export const Logo = ({ x, y, h, onDark }: { x: number; y: number; h: number; onDark?: boolean }): ReactElement => <svg x={x} y={y} width={h * 3} height={h} viewBox="0 0 300 100" dangerouslySetInnerHTML={onDark ? ON_DARK : LOGO} />;

/** An A4 page as an SVG. `from` is where the watermark starts, so that it can run on over several sheets. */
export function Sheet({ turn, name, from = [0, 0], children }: { turn: PageTurn; /** Its own in the file, for what is referred to in it. */ name: string; from?: Point; children: ReactNode }): ReactElement {
  const [w, h] = A4[turn];
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className={`a4 ${turn}`} viewBox={`0 0 ${w.toFixed(2)} ${h.toFixed(2)}`} fontFamily="Manrope, system-ui, sans-serif">
      <defs><pattern id={`${name}-ground`} width="340" height="192" patternUnits="userSpaceOnUse" patternTransform={`translate(${from})`} dangerouslySetInnerHTML={WATERMARK} /></defs>
      <rect width="100%" height="100%" fill="#fff" />
      <rect width="100%" height="100%" fill={`url(#${name}-ground)`} />
      {children}
    </svg>
  );
}

export function PageHead({ turn, number, over, title, note }: { turn: PageTurn; number: number; over: string; title: string; note?: string }): ReactElement {
  const size = 13 * MM;
  const x = EDGE + size + 12;
  const room = A4[turn][0] - EDGE - 90 - 14 - x;
  const shown = shorten(title, room, FONT.title);
  const above = shrink(over, room, FONT.over);
  const after = widthOf(shown, FONT.title) + 9;
  return <>
    <rect x={EDGE} y={EDGE} width={size} height={size} rx="8" fill={INK.lime} />
    <text x={EDGE + size / 2} y={EDGE + size / 2 + 9.5} fontSize={number > 99 ? 20 : 27} fontWeight="800" textAnchor="middle" fill={INK.ink}>{number}</text>
    <text x={x} y={EDGE + 16} fontSize={above.size} fontWeight={FONT.over.weight} fill={INK.soft}>{above.text}</text>
    <text x={x} y={EDGE + 40} fontSize={FONT.title.size} fontWeight={FONT.title.weight} fill={INK.ink}>{shown}</text>
    {note && after + widthOf(note, FONT.name) < room && <text x={x + after} y={EDGE + 40} fontSize={9 * PT} fontWeight="500" fill={INK.soft}>{note}</text>}
    <Logo x={A4[turn][0] - EDGE - 90} y={EDGE + 6} h={30} />
  </>;
}
export function PageFoot({ turn, number, count, linked }: { turn: PageTurn; number: number; count: number; /** Whether to explain what the green codes mean. */ linked?: boolean }): ReactElement {
  const [w, h] = A4[turn];
  const y = h - EDGE - 3;
  return <>
    <path d={`M${EDGE} ${y - 17}H${w - EDGE}`} stroke={INK["action-edge"]} />
    <g fontSize={FONT.small.size} fontWeight={FONT.small.weight} fill={INK.soft}>
      <path d={`M${EDGE} ${y - 4}h16`} stroke={INK["you-line"]} strokeWidth="3" /><text x={EDGE + 22} y={y}>What you do</text>
      <path d={`M${EDGE + 108} ${y - 4}h16`} stroke={INK["they-line"]} strokeWidth="3" /><text x={EDGE + 130} y={y}>What they do</text>
      {linked && <><rect x={EDGE + 222} y={y - 11} width="26" height="15" rx="3" fill={INK.lime} /><text x={EDGE + 235} y={y} textAnchor="middle" fill={INK.ink}>5A</text><text x={EDGE + 254} y={y}>Page 5, position A</text></>}
      <text x={w - EDGE} y={y} textAnchor="end">{`${WEBSITE_NAME}   ·   Page ${number} of ${count}`}</text>
    </g>
  </>;
}
