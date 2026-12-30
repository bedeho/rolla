// The boxes on paper. How large each is, and what it says, is worked out in boxes.ts.
import type { ReactElement } from "react";
import { INK } from "../colours";
import type { DrawnAction } from "../graph";
import { Lines } from "../scene";
import type { Font } from "../words";
import { FONT, PT } from "./paper";

const LARGE: Font = { size: 15 * PT, weight: 800, line: 18 * PT };
const LARGER: Font = { size: 17 * PT, weight: 800, line: 20 * PT };

/** The strip above a position: green with the code it is found by, or dark. */
export interface StripWords { code: string | null; says: string; /** Where the words begin, after the code. */ x: number }
export interface PositionWords {
  w: number; h: number; strip: StripWords | null; stripHeight: number; picture: string | null; pictureHeight: number;
  name: string[]; nameAt: number; ways: string[]; waysAt: number; foot: string | null; footAt: number; more: string | null; moreAt: number;
  mark: "won" | "lost" | "start" | null;
}
export function PositionCard({ w, h, strip, stripHeight, picture, pictureHeight, name, nameAt, ways, waysAt, foot, footAt, more, moreAt, mark }: PositionWords): ReactElement {
  const color = mark === "lost" ? INK.they : mark ? INK["accent-text"] : INK.edge;
  return <>
    <rect width={w} height={h} rx="8" fill="#fff" />
    {strip && <>
      <path d={`M0 ${stripHeight}V8a8 8 0 0 1 8-8H${w - 8}a8 8 0 0 1 8 8V${stripHeight}z`} fill={strip.code ? INK.lime : INK.ink} />
      {strip.code && <Lines lines={[strip.code]} font={FONT.code} x={10} y={2} fill={INK.ink} />}
      <Lines lines={[strip.says]} font={FONT.tag} x={strip.x} y={4} fill={strip.code ? INK.ink : "#fff"} />
    </>}
    {picture && <image href={picture} y={strip ? stripHeight : 0} width={w} height={pictureHeight} preserveAspectRatio="xMidYMid slice" style={strip ? undefined : { clipPath: "inset(0 round 8px 8px 0 0)" }} />}
    <Lines lines={name} font={FONT.name} x={10} y={nameAt} fill={INK.text} />
    <Lines lines={ways} font={FONT.note} x={10} y={waysAt} fill={INK.soft} />
    {foot && <Lines lines={[foot]} font={FONT.tag} x={10} y={footAt} fill={mark === "lost" || mark === "won" ? color : INK.soft} />}
    {more && <Lines lines={[more]} font={FONT.tag} x={10} y={moreAt} fill={INK.ink} />}
    <rect width={w} height={h} rx="8" fill="none" stroke={color} strokeWidth={mark ? 2 : 1.4} />
  </>;
}

/** Stands for a position on another page. */
export function LinkCard({ w, h, code, where, name }: { w: number; h: number; code: string; where: string; name: string[] }): ReactElement {
  const outline = `M8 0H${w - 13}L${w} 13V${h - 8}a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8z`;
  const font = code.length > 3 ? FONT.code : LARGE;
  return <>
    <path d={outline} fill="#fff" />
    <path d={`M46 0V${h}H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8z`} fill={INK.lime} />
    <path d={`${outline}M${w - 13} 0V13H${w}`} fill="none" stroke={INK.ink} strokeWidth="1.4" strokeLinejoin="round" />
    <Lines lines={[code]} font={font} x={23} y={(h - font.line) / 2} middle fill={INK.ink} />
    <Lines lines={[where]} font={FONT.tag} x={54} y={5} fill={INK.soft} />
    <Lines lines={name} font={FONT.strong} x={54} y={6 + FONT.tag.line} fill={INK.text} />
  </>;
}

export function Question({ w, h, name, notes }: { w: number; h: number; name: string[]; notes: string[] }): ReactElement {
  return <>
    <rect width={w} height={h} rx={Math.min(18, h / 2)} fill={INK.junction} stroke={INK.edge} />
    <Lines lines={name} font={FONT.strong} x={w / 2} y={9} middle fill={INK.text} />
    <Lines lines={notes} font={FONT.tag} x={w / 2} y={9 + name.length * FONT.strong.line} middle fill={INK.soft} />
  </>;
}

/** `split` is the height of what comes before the move, when there is anything. */
export function Move({ w, h, split, who, about, usual, cues, by, does }: { w: number; h: number; split: number; who: string; about: string | null; /** What is done by default. */ usual: boolean; cues: string[]; by: DrawnAction["by"]; does: string[] }): ReactElement {
  const color = by === "you" ? INK.you : INK.they;
  return <>
    <rect width={w} height={h} rx="6" fill={INK.action} stroke={usual ? color : INK["action-edge"]} strokeWidth={usual ? 1.6 : 1} />
    {usual && <>
      <path d={`M0 ${split}V6a6 6 0 0 1 6-6H${w - 6}a6 6 0 0 1 6 6V${split}z`} fill={color} />
      <Lines lines={[who]} font={FONT.tag} x={9} y={(split - FONT.tag.line) / 2} fill={INK["on-title"]} />
    </>}
    {!usual && split > 0 && <>
      <Lines lines={[who]} font={FONT.tag} x={9} y={5} fill={!about ? INK.soft : about === "you" ? INK.you : INK.they} />
      <Lines lines={cues} font={FONT.does} x={9} y={5 + FONT.tag.line} fill={INK.text} />
      <path d={`M9 ${split}H${w - 9}`} stroke={INK["action-edge"]} />
    </>}
    <Lines lines={[by === "you" ? "You" : "They"]} font={FONT.tag} x={9} y={split + 5} fill={by === "you" ? INK.you : INK.they} />
    <Lines lines={does} font={FONT.does} x={9} y={split + 5 + FONT.tag.line} fill={INK.text} />
  </>;
}

export interface PageRow { y: number; letter: string; name: string[]; start: boolean }
/** A page on the map of all pages. */
export function PageCard({ w, h, number, rows }: { w: number; h: number; number: number; rows: PageRow[] }): ReactElement {
  return <>
    <rect width={w} height={h} rx="8" fill="#fff" />
    <path d={`M44 0V${h}H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8z`} fill={INK.lime} />
    <rect width={w} height={h} rx="8" fill="none" stroke={INK.ink} strokeWidth={rows.some((row) => row.start) ? 2.4 : 1.2} />
    <Lines lines={[String(number)]} font={LARGER} x={22} y={(h - LARGER.line) / 2} middle fill={INK.ink} />
    {rows.map(({ y, letter, name, start }) => <g key={y}>
      <Lines lines={[letter]} font={FONT.heavy} x={52} y={y} fill={INK.text} />
      <Lines lines={name} font={start ? FONT.heavy : FONT.does} x={72} y={y} fill={INK.text} />
    </g>)}
  </>;
}
