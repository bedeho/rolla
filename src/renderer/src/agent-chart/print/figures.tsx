// The drawings in the export dialog: what each choice gives. They show a small made-up chart, the same
// whichever chart is exported.
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { COLOURS, INK, type Palette } from "../colours";
import type { Point } from "../layout";
import { Arrow, Logo } from "./page-parts";
import { Shape } from "./tiled-pages";

const MAT = { blue: "#2f5fae", band: "#e27a3f", light: "#f3f5f1", navy: "#16265a", skin: "#e2b48f" };
const FAMILY = "Manrope, system-ui, sans-serif";

function Figure({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return <svg viewBox="0 0 480 290" fontFamily={FAMILY} role="img" aria-label={label}>{children}</svg>;
}
/** A sheet of paper with its shadow. */
function Paper({ w, h, at, children }: { w: number; h: number; at: string; children: ReactNode }): ReactElement {
  return <g transform={at}><rect x="4" y="6" width={w} height={h} rx="2" fill="#0b0f0b" opacity=".45" /><rect width={w} height={h} rx="2" fill="#fff" />{children}</g>;
}
const Way = ({ points, they, palette = "print" }: { points: Point[]; they?: boolean; palette?: Palette }): ReactElement => <Arrow points={points} color={COLOURS[palette][they ? "they-line" : "you-line"]} head={6} />;

// ---------- With pictures, or names only ----------

/** Two people in a position, in a picture 108 wide and 58 high. Light is you. */
const POSES = {
  guard: <>
    <g stroke={MAT.navy}><path d="M74 21 79 40M79 42 68 50H88M75 24 60 33" /></g><circle cx="71" cy="12" r="5.6" fill={MAT.skin} stroke="none" />
    <g stroke={MAT.light}><path d="M30 48H56M56 47 66 35 86 32M36 45 52 36" /></g><circle cx="20" cy="46" r="5.6" fill={MAT.skin} stroke="none" />
  </>,
  mount: <>
    <g stroke={MAT.navy}><path d="M32 49H70M70 49 82 36 90 50" /></g><circle cx="21" cy="47" r="5.6" fill={MAT.skin} stroke="none" />
    <g stroke={MAT.light}><path d="M56 18 60 36M60 38 47 45 62 50M55 21 40 38" /></g><circle cx="53" cy="9" r="5.6" fill={MAT.skin} stroke="none" />
  </>,
  back: <>
    <g stroke={MAT.light}><path d="M40 22 36 44M37 45 58 36 72 47" /></g><circle cx="42" cy="12" r="5.6" fill={MAT.skin} stroke="none" />
    <g stroke={MAT.navy}><path d="M57 25 53 46M54 48 76 37 88 50" /></g><circle cx="59" cy="15" r="5.6" fill={MAT.skin} stroke="none" />
    <path d="M42 25 62 29" stroke={MAT.light} />
  </>,
};

/** A page of a chart that anyone on the mat knows. */
export function ExampleFigure({ pictures }: { pictures: boolean }): ReactElement {
  const [W, S, SHOT] = [108, 106, pictures ? 58 : 0];
  const H = SHOT + 26;
  const card = (x: number, y: number, name: string, pose: keyof typeof POSES, start = false) => (
    <g transform={`translate(${x} ${y - H / 2})`}>
      <rect width={W} height={H} rx="7" fill="#fff" />
      {pictures && <svg width={W} height={SHOT} viewBox={`0 0 ${W} ${SHOT}`}>
        <path d={`M0 ${SHOT + 9}V7a7 7 0 0 1 7-7H${W - 7}a7 7 0 0 1 7 7V${SHOT + 9}z`} fill={MAT.blue} /><path d={`M0 26H${W}V41H0z`} fill={MAT.band} />
        <g fill="none" strokeWidth="8.5" strokeLinecap="round" strokeLinejoin="round">{POSES[pose]}</g>
      </svg>}
      <text x="10" y={SHOT + 17.4} fontSize="12.5" fontWeight="800" fill={INK.ink}>{name}</text>
      <rect width={W} height={H} rx="7" fill="none" stroke={start ? INK.ink : INK.edge} strokeWidth={start ? 2 : 1.3} />
    </g>
  );
  const step = (x: number, y: number, words: string) => (
    <g transform={`translate(${x} ${y - 19})`}>
      <rect width={S} height="38" rx="6" fill={INK.action} stroke={INK["action-edge"]} />
      <text x="9" y="15" fontSize="10" fontWeight="700" fill={INK.you}>You</text><text x="9" y="29" fontSize="11.5" fontWeight="600" fill={INK.text}>{words}</text>
    </g>
  );
  const [a, b, c, middle] = [14, 151, 286, 138];
  const rows = pictures ? [84, 192] : [106, 170];
  return (
    <Figure label={pictures ? "A page where every position has a picture above its name." : "The same page with only the names of the positions."}>
      <Paper w={408} h={250} at={pictures ? "translate(34 26) rotate(-1.6)" : "translate(38 14) rotate(1.6)"}>
        <path d="M14 18H82M14 27H58" stroke={INK["action-edge"]} strokeWidth="3.6" strokeLinecap="round" /><Logo x={353} y={13} h={14} />
        {rows.map((y) => { const from = middle + Math.sign(y - middle) * 7; return <g key={y}><Way points={[[a + W, from], [137, from], [137, y], [b, y]]} /><Way points={[[b + S, y], [c, y]]} /></g>; })}
        {card(a, middle, "Closed guard", "guard", true)}
        {step(b, rows[0], "Hip bump sweep")}{card(c, rows[0], "Mount", "mount")}
        {step(b, rows[1], "Arm drag")}{card(c, rows[1], "Back control", "back")}
      </Paper>
    </Figure>
  );
}

// ---------- The chart in small ----------

/** A position in small: two people on the mat, and lines for its name. `code` puts the green strip on top. */
function TinyCard({ x, y, code, w = 58, lean = 0, palette = "print" }: { x: number; y: number; code?: string; w?: number; lean?: number; palette?: Palette }): ReactElement {
  const colours = COLOURS[palette];
  const strip = code ? 13 : 0;
  return (
    <g transform={`translate(${x} ${y}) scale(${w / 58})`}>
      <rect width="58" height={47 + strip} rx="5" fill={colours.card} />
      {code && <><path d="M0 13V5a5 5 0 0 1 5-5H53a5 5 0 0 1 5 5V13z" fill={INK.lime} /><text x="6" y="10.2" fontSize="10" fontWeight="800" fill={INK.ink}>{code}</text></>}
      <g transform={`translate(0 ${strip})`}>
        <g className="print-shot">
          <path d={code ? "M0 0H58V31H0z" : "M0 5a5 5 0 0 1 5-5H53a5 5 0 0 1 5 5V31H0z"} fill={MAT.blue} /><path d="M0 13H58V21H0z" fill={MAT.band} />
          <g transform={`translate(29 0) skewX(${lean})`} strokeLinecap="round" fill="none" strokeWidth="6">
            <path d="M-12 14Q-15 22-10 26H2" stroke={MAT.light} /><circle cx="-11" cy="8.5" r="3.4" fill={MAT.skin} strokeWidth="0" />
            <path d="M11 14Q15 21 10 26H0" stroke={MAT.navy} /><circle cx="11" cy="8.5" r="3.4" fill={MAT.skin} strokeWidth="0" />
          </g>
        </g>
        <path className="print-name" d="M6 37H44M6 42H32" stroke={colours.soft} strokeWidth="2.6" strokeLinecap="round" />
      </g>
      <rect width="58" height={47 + strip} rx="5" fill="none" stroke={colours.edge} strokeWidth="1.2" />
    </g>
  );
}
const TinyStep = ({ x, y, they, palette = "print" }: { x: number; y: number; they?: boolean; palette?: Palette }): ReactElement => (
  <g transform={`translate(${x} ${y})`} strokeLinecap="round">
    <rect width="44" height="24" rx="4" fill={COLOURS[palette].action} stroke={COLOURS[palette]["action-edge"]} />
    <path d="M6 8H18" stroke={COLOURS[palette][they ? "they" : "you"]} strokeWidth="3" /><path d="M6 16H36" stroke={COLOURS[palette].soft} strokeWidth="2.4" />
  </g>
);
const LINK = "M5 0H67L76 9V27a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5z";
const TinyLink = ({ x, y, code }: { x: number; y: number; code: string }): ReactElement => (
  <g transform={`translate(${x} ${y})`}>
    <path d={LINK} fill="#fff" /><path d="M32 0V32H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5z" fill={INK.lime} />
    <path d={`${LINK}M67 0V9H76`} fill="none" stroke={INK.ink} strokeWidth="1.4" strokeLinejoin="round" />
    <text x="16" y="21.5" fontSize="15" fontWeight="800" textAnchor="middle" fill={INK.ink}>{code}</text>
    <path d="M39 13H60M39 21H67" stroke={INK.soft} strokeWidth="2.6" strokeLinecap="round" />
  </g>
);
const TinyHead = ({ number, w }: { number: number; w: number }): ReactElement => <>
  <rect x="10" y="10" width="21" height="21" rx="5" fill={INK.lime} /><text x="20.5" y="25.7" fontSize="15" fontWeight="800" textAnchor="middle" fill={INK.ink}>{number}</text>
  <path d="M39 17H84M39 25H112" stroke={INK["action-edge"]} strokeWidth="3.4" strokeLinecap="round" /><Logo x={w - 47} y={11} h={12.5} />
</>;

// ---------- A picture to share, or pages to print ----------

/** The chart in the app's colours, sent in a message. */
export function PictureFigure(): ReactElement {
  const palette = "screen";
  const [W, H] = [352, 190];
  const rows = [66, 132];
  return (
    <Figure label="A message with a picture of the whole chart in it.">
      <path d="M74 18H406a18 18 0 0 1 18 18V254q2 14 18 20H74a18 18 0 0 1-18-18V36a18 18 0 0 1 18-18z" fill={COLOURS.screen.junction} />
      <path d="M72 238H262M72 254H176" stroke="#8d9989" strokeWidth="6" strokeLinecap="round" />
      <defs><clipPath id="export-picture"><rect width={W} height={H} rx="11" /></clipPath></defs>
      <g transform="translate(64 26)" clipPath="url(#export-picture)">
        <rect width={W} height={H} fill={COLOURS.screen.ground} /><rect width={W} height="28" fill={COLOURS.screen.card} />
        <path d="M12 11H92M12 19H64" stroke={COLOURS.screen.soft} strokeWidth="3.4" strokeLinecap="round" /><Logo x={W - 54} y={7} h={14} onDark />
        {rows.map((y, index) => <g key={y}>
          <Way palette={palette} points={[[70, 109], [80, 109], [80, y + 23], [90, y + 23]]} they={index === 1} /><Way palette={palette} points={[[134, y + 23], [152, y + 23]]} they={index === 1} />
          <Way palette={palette} points={[[210, y + 23], [226, y + 23]]} /><Way palette={palette} points={[[270, y + 23], [286, y + 23]]} />
          <TinyStep palette={palette} x={90} y={y + 11} they={index === 1} /><TinyCard palette={palette} x={152} y={y} lean={index ? -12 : 14} />
          <TinyStep palette={palette} x={226} y={y + 11} /><TinyCard palette={palette} x={286} y={y} w={54} lean={index ? 10 : -14} />
        </g>)}
        <TinyCard palette={palette} x={12} y={85} />
      </g>
    </Figure>
  );
}

/** The same chart on paper. */
export function PagesFigure(): ReactElement {
  const [W, H] = [176, 240];
  const page = (number: number, at: string) => (
    <Paper w={W} h={H} at={at}>
      <TinyHead number={number} w={W} />
      <Way points={[[82, 93], [82, 105], [50, 105], [50, 116]]} /><Way points={[[94, 93], [94, 105], [126, 105], [126, 116]]} they />
      <Way points={[[50, 140], [50, 156]]} /><Way points={[[126, 140], [126, 156]]} />
      <TinyCard x={59} y={46} /><TinyStep x={28} y={116} /><TinyStep x={104} y={116} they /><TinyCard x={21} y={156} lean={14} /><TinyCard x={97} y={156} lean={-10} />
    </Paper>
  );
  return <Figure label="The same chart on three sheets of paper.">{page(3, "translate(284 20) rotate(7) scale(.94)")}{page(2, "translate(32 40) rotate(-7) scale(.94)")}{page(1, "translate(152 22)")}</Figure>;
}

// ---------- Linked pages, or one big sheet ----------

export function LinkedFigure(): ReactElement {
  return (
    <Figure label="Two pages. A green card on page 2 leads to position A on page 5.">
      <Paper w={212} h={238} at="translate(246 32) rotate(4)">
        <TinyHead number={5} w={212} />
        <Way points={[[112, 108], [112, 124], [60, 124], [60, 136]]} /><Way points={[[124, 108], [124, 124], [152, 124], [152, 136]]} they />
        <Way points={[[60, 160], [60, 176]]} /><Way points={[[152, 160], [152, 176]]} />
        <TinyStep x={38} y={136} /><TinyStep x={130} y={136} they /><TinyCard x={31} y={176} lean={14} /><TinyCard x={123} y={176} lean={-10} /><TinyCard x={89} y={46} code="5A" />
      </Paper>
      <Paper w={226} h={238} at="translate(16 30) rotate(-3)">
        <TinyHead number={2} w={226} />
        <Way points={[[72, 122], [84, 122], [84, 82], [96, 82]]} /><Way points={[[72, 132], [96, 132]]} they /><Way points={[[72, 142], [84, 142], [84, 188], [96, 188]]} />
        <Way points={[[140, 82], [148, 82]]} /><Way points={[[140, 132], [152, 132]]} /><Way points={[[140, 188], [152, 188]]} />
        <TinyCard x={14} y={108} /><TinyStep x={96} y={70} /><TinyStep x={96} y={120} they /><TinyStep x={96} y={176} />
        <TinyLink x={148} y={66} code="5A" /><TinyCard x={152} y={108} lean={12} /><TinyCard x={152} y={168} lean={-14} />
      </Paper>
      {[[INK.ink, 8], [INK.lime, 4]].map(([color, width]) => <path key={color} d="M243 100C268 62 292 58 322 76" fill="none" stroke={String(color)} strokeWidth={width} strokeLinecap="round" />)}
      <path d="M336 86 316 84 326 68z" fill={INK.lime} stroke={INK.ink} strokeWidth="2" strokeLinejoin="round" />
    </Figure>
  );
}

export function SheetFigure(): ReactElement {
  const [W, H] = [128, 116];
  const seam: CSSProperties = { stroke: INK.edge, strokeDasharray: "4 4" };
  // One drawing across all six pages, with every box whole on one of them. The last page shows its own
  // part of it, not yet in place.
  const row = (y: number, they: boolean[], leans: number[]) => <>
    {[8, 140, 274].map((x, index) => <TinyCard key={x} x={x} y={y} w={54} lean={leans[index]} />)}
    <TinyStep x={76} y={y + 11} they={they[0]} /><TinyStep x={206} y={y + 11} they={they[1]} />
    {[[62, 76], [120, 140], [194, 206], [250, 274]].map(([from, to], index) => <Way key={from} points={[[from, y + 23], [to, y + 23]]} they={they[index >> 1]} />)}
  </>;
  const marks = [[0, W, 36], [1, 2 * W, 36], [2, 92, H], [3, 224, H], [4, W, 214], [1, 2 * W, 214], [0, 352, H]];
  const all = <>
    {[42, 174, 310].map((x, index) => <Way key={x} points={[[x, 92], [x, 164]]} they={index === 1} />)}
    {row(48, [false, true], [0, 12, -12])}{row(164, [true, false], [-10, 16, 0])}
    {marks.map(([shape, x, y], index) => <g key={index} transform={`translate(${x} ${y})`} fill={INK.lime} stroke={INK.ink} strokeWidth="1.4"><Shape index={shape} r={8} /></g>)}
    {["A1", "A2", "A3", "B1", "B2", "B3"].map((code, index) => (
      <g key={code} transform={`translate(${(index % 3) * W + 7} ${Math.floor(index / 3) * H + 7})`}><rect width="24" height="16" rx="4" fill={INK.lime} /><text x="12" y="12.2" fontSize="11.5" fontWeight="800" textAnchor="middle" fill={INK.ink}>{code}</text></g>
    ))}
  </>;
  return (
    <Figure label="Six pages laid in a grid, three across and two down. The last one is being slid into place.">
      <defs>
        <clipPath id="print-in-place"><path d={`M0 0H${3 * W}V${H}H${2 * W}V${2 * H}H0z`} /></clipPath>
        <clipPath id="print-last"><rect x={2 * W} y={H} width={W} height={H} /></clipPath>
      </defs>
      <g transform="translate(40 24)">
        <path d={`M4 6H${3 * W + 4}V${H + 6}H${2 * W + 4}V${2 * H + 6}H4z`} fill="#0b0f0b" opacity=".45" />
        <g clipPath="url(#print-in-place)"><path d={`M0 0H${3 * W}V${2 * H}H0z`} fill="#fff" /><path d={`M${W} 0V${2 * H}M${2 * W} 0V${H}M0 ${H}H${2 * W}`} style={seam} />{all}</g>
      </g>
      <g transform={`translate(70 44) rotate(5 ${2.5 * W} ${1.5 * H})`}>
        <rect x={2 * W + 4} y={H + 6} width={W} height={H} fill="#0b0f0b" opacity=".45" />
        <g clipPath="url(#print-last)"><rect x={2 * W} y={H} width={W} height={H} fill="#fff" />{all}</g>
      </g>
    </Figure>
  );
}
