// The pages of the big sheet, as they are laid out in tiled.ts.
import type { ReactElement } from "react";
import { WEBSITE_NAME } from "../../../../shared/app-config";
import { INK } from "../colours";
import type { Box } from "../layout";
import type { Font } from "../words";
import { Drawing, Logo, PageFoot, PageHead, Sheet } from "./page-parts";
import { A4, EDGE, FONT, FOOTER, HEAD, MM, PT, shrink } from "./paper";
import { type Mark, SIDE, type Tile, type TiledLayout, TOP, turnOfPlan } from "./tiled";

const SHAPES: Array<(r: number) => ReactElement> = [
  (r) => <circle r={r} />,
  (r) => <path d={`M0 ${-r * 1.2}L${r * 1.2} 0 0 ${r * 1.2} ${-r * 1.2} 0z`} />,
  (r) => <rect x={-r} y={-r} width={2 * r} height={2 * r} />,
  (r) => <path d={`M0 ${-r * 1.15}L${r * 1.1} ${-r * 0.35} ${r * 0.68} ${r}H${-r * 0.68}L${-r * 1.1} ${-r * 0.35}z`} />,
  (r) => <path d={`M${-r * 0.6} ${-r}H${r * 0.6}L${r * 1.15} 0 ${r * 0.6} ${r}H${-r * 0.6}L${-r * 1.15} 0z`} />,
];
export const Shape = ({ index, r }: { index: number; r: number }): ReactElement => SHAPES[index % SHAPES.length](r);

/** A shape across an edge, with the edge's own number on either half. */
function SeamMark({ mark: { down, x, y }, index }: { mark: Mark; index: number }): ReactElement {
  const number = index + 1;
  return (
    <g transform={`translate(${x} ${y})`} data-seam={number}>
      <g fill={INK.lime} stroke={INK.ink} strokeWidth="1.5"><Shape index={index} r={15} /></g>
      <g fontSize={number > 9 ? 9.5 : 11} fontWeight="800" textAnchor="middle" fill={INK.ink}>
        {down ? <><text x="-7" y="4">{number}</text><text x="7.5" y="4">{number}</text></> : <><text y="-3">{number}</text><text y="11.5">{number}</text></>}
      </g>
    </g>
  );
}

/** The one drawing that all sheets show their own part of. */
const Whole = ({ layout: { placed, boxes, actions, marks }, area, marks: marked = true }: { layout: TiledLayout; area?: Box; marks?: boolean }): ReactElement => <>
  <Drawing placed={placed} boxes={boxes} actions={actions} area={area} />
  {marked && marks.map((mark, index) => <SeamMark key={index} mark={mark} index={index} />)}
</>;

/** Where a sheet goes among the others, at the right of `x`. */
function MiniMap({ layout: { xs, ys, turn, tiles }, here, x, y, w, h }: { layout: TiledLayout; here: string } & Box): ReactElement {
  const [columns, rows] = [xs.length - 1, ys.length - 1];
  const scale = Math.min(w / (columns * A4[turn][0]), h / (rows * A4[turn][1]));
  const [wide, high] = [A4[turn][0] * scale, A4[turn][1] * scale];
  return <>{Array.from({ length: rows * columns }, (_, index) => {
    const [r, c] = [Math.floor(index / columns), index % columns];
    const tile = tiles.find((one) => one.r === r && one.c === c);
    return <rect key={index} x={x + w - wide * (columns - c)} y={y + r * high} width={wide} height={high} fill={tile?.code === here ? INK.ink : tile ? "#fff" : "#dfe4db"} stroke={INK.ink} strokeWidth=".9" />;
  })}</>;
}

const BIG: Font = { size: 11 * PT, weight: 800, line: 14 * PT };

/** A sheet as it comes out of the printer. */
export function TilePage({ tile, layout, number, count }: { tile: Tile; layout: TiledLayout; number: number; count: number }): ReactElement {
  const { r, c, code } = tile;
  const { turn, over: [title, from] } = layout;
  const at = (row: number, column: number) => layout.tiles.find((one) => one.r === row && one.c === column);
  const [left, above, right, below] = [at(r, c - 1), at(r - 1, c), at(r, c + 1), at(r + 1, c)];
  const [x2, y2] = [SIDE + tile.w, TOP + tile.h];
  const end = right ? x2 : A4[turn][0] - SIDE;
  const [y0, size] = [8 * MM, 12.5 * MM];
  const alone = count === 1;
  const x = alone ? SIDE : SIDE + size * 1.25 + 12;
  // A sheet can be cut short at the right, and then its words are too.
  const room = end - (alone ? 100 : 190) - x;
  const small = { textAnchor: "middle" as const, fontSize: 7.5 * PT, fontWeight: 700, fill: INK.soft };
  const said = [`Page ${number} of ${count}`, WEBSITE_NAME, ...(above ? [`this strip goes under ${above.code}`] : [])].join("   ·   ");
  return (
    <Sheet turn={turn} name={`sheet-${code}`} from={[SIDE - tile.x, TOP - tile.y]}>
      <defs><clipPath id={`sheet-${code}-cut`}><rect x={SIDE} y={TOP} width={tile.w} height={tile.h} /></clipPath></defs>
      <g clipPath={`url(#sheet-${code}-cut)`}><g transform={`translate(${SIDE - tile.x} ${TOP - tile.y})`}><Whole layout={layout} area={tile} /></g></g>
      {!alone && <>
        <rect x={SIDE} y={y0} width={size * 1.25} height={size} rx="8" fill={INK.lime} />
        <text x={SIDE + size * 0.625} y={y0 + size / 2 + 9} fontSize={code.length > 3 ? 19 : 26} fontWeight="800" textAnchor="middle" fill={INK.ink}>{code}</text>
        <MiniMap layout={layout} here={code} x={end - 80} y={y0 - 2} w={76} h={size + 6} />
      </>}
      {[
        { ...shrink(title, room, BIG), weight: BIG.weight, fill: INK.ink },
        ...(from ? [{ ...shrink(from, room, FONT.small), weight: 600, fill: INK.ink }] : []),
        { ...shrink(said, room, FONT.small), weight: 600, fill: INK.soft },
      ].map(({ text, size: fontSize, weight, fill }, line) => <text key={line} x={x} y={y0 + (from ? [13, 29, 45] : [18, 38])[line]} fontSize={fontSize} fontWeight={weight} fill={fill}>{text}</text>)}
      <Logo x={end - (alone ? 90 : 180)} y={y0 + 7} h={30} />
      {left && <text transform={`translate(${SIDE - 13} ${TOP + tile.h / 2}) rotate(-90)`} {...small}>This margin goes under {left.code}</text>}
      {right && <><path d={`M${x2} ${TOP}V${y2}`} stroke={INK.soft} strokeDasharray="5 4" /><text transform={`translate(${x2 + 13} ${TOP + tile.h / 2}) rotate(90)`} {...small}>Cut or fold back here, then lay on {right.code}</text></>}
      {below && <><path d={`M${SIDE} ${y2}H${x2}`} stroke={INK.soft} strokeDasharray="5 4" /><text x={SIDE + tile.w / 2} y={y2 + 17} {...small}>Cut or fold back here, then lay on {below.code}</text></>}
    </Sheet>
  );
}

const STEPS = ["Cut or fold back the right and bottom margins along the dashed lines.", "Lay the sheets out by their letter and number: A1 at the top left.", "Slide each sheet’s edge over the next until the green shapes are whole, and tape."];

/** The first page: the whole chart small, with the sheets on it, and how to lay them. */
export function PlanPage({ layout, count }: { layout: TiledLayout; count: number }): ReactElement {
  const { xs, ys, tiles, over } = layout;
  const turn = turnOfPlan(layout);
  const [x0, y0, wide, high] = [xs[0], ys[0], xs.at(-1)! - xs[0], ys.at(-1)! - ys[0]];
  const [w, h] = A4[turn];
  const room = { w: w - 2 * EDGE, h: h - 2 * EDGE - HEAD - FOOTER - 104 };
  const scale = Math.min(room.w / wide, room.h / high, 1);
  const by = (size: number) => size / scale;
  return (
    <Sheet turn={turn} name="plan">
      <PageHead turn={turn} number={1} over={over.join("  ·  ")} title="How to lay it out" note={`${xs.length - 1} across, ${ys.length - 1} down`} />
      <PageFoot turn={turn} number={1} count={count} />
      {STEPS.map((step, index) => (
        <g key={step} transform={`translate(${EDGE} ${EDGE + HEAD + 4 + index * 26})`}>
          <circle cx="9" cy="8" r="9" fill={INK.ink} /><text x="9" y="12" textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff">{index + 1}</text>
          <text x="26" y="12.5" fontSize={9.5 * PT} fontWeight="600" fill={INK.text}>{step}</text>
        </g>
      ))}
      <g transform={`translate(${EDGE + (room.w - wide * scale) / 2} ${EDGE + HEAD + 100}) scale(${scale}) translate(${-x0} ${-y0})`}>
        <Whole layout={layout} marks={false} />
        {tiles.map(({ x, y, w: across, h: down, code }) => (
          <g key={code} transform={`translate(${x} ${y})`} stroke={INK.ink}>
            <rect width={across} height={down} fill="none" strokeWidth={by(1.4)} />
            <rect x={by(5)} y={by(5)} width={by(32)} height={by(20)} rx={by(4)} fill={INK.lime} strokeWidth={by(1)} />
            <text x={by(21)} y={by(20)} textAnchor="middle" fontSize={by(13)} fontWeight="800" fill={INK.ink} stroke="none">{code}</text>
          </g>
        ))}
      </g>
    </Sheet>
  );
}
