// A chart as one SVG: the same drawing on screen, in a picture and on paper. On screen it also has what
// can be pressed (data-do) and a plainer version of every box, to be read from far away; what the
// pointer lights and how far away it is are set on it from outside (canvas.tsx).
import { type CSSProperties, memo, type ReactElement, type ReactNode } from "react";
import { type ActionBox, type Contents, FONTS, GROUP_PICTURE, type NodeBox, PICTURE, actionWordsAt, wordsAt } from "./boxes";
import { KEY, type Palette, sceneStyle } from "./colours";
import { type DrawnAction, type DrawnNode, type Graph, isDefault } from "./graph";
import { type Box, extent, type Head, HEAD_ROOM, heads, type Placed, pathOf, type Point, TAB, tabPlaces } from "./layout";
import { type Font, wrapInto } from "./words";

/** A position's picture, by its id: null when there is none, and missing while it is on its way. */
export type Pictures = ReadonlyMap<string, string | null>;
export interface SceneParts { graph: Graph; contents: Contents; placed: Placed; /** Null when the pictures are hidden. */ pictures: Pictures | null }

/** Lines of text; `y` is the top of the first. */
export function Lines({ lines, font, x, y, middle, className, fill }: { lines: string[]; font: Font; x: number; y: number; middle?: boolean; className?: string; fill?: string }): ReactElement | null {
  if (!lines.length) return null;
  return (
    <text className={className} fill={fill} fontSize={font.size} fontWeight={font.weight} textAnchor={middle ? "middle" : undefined}>
      {lines.map((line, index) => <tspan key={index} x={x} y={Math.round((y + index * font.line + font.line / 2 + font.size * 0.35) * 10) / 10}>{line}</tspan>)}
    </text>
  );
}

const FAR = [40, 34, 29, 25, 21].map((size): Font => ({ size, weight: 800, line: Math.round(size * 1.1) }));
const FAR_GROUP = [58, 50, 42, 34].map((size): Font => ({ size, weight: 800, line: Math.round(size * 1.08) }));

/** The name alone, as large as it fits. */
function FarName({ name, w, h, fonts, veil }: { name: string; w: number; h: number; fonts: Font[]; veil?: boolean }): ReactElement {
  const { lines, font } = wrapInto(name, w - 24, h - 16, fonts);
  return (
    <g className="far">
      {veil && <rect className="veil" width={w} height={h} rx="13" />}
      <Lines lines={lines} font={font} x={w / 2} y={(h - lines.length * font.line) / 2} middle />
    </g>
  );
}

function Picture({ url, x = 0, y = 0, w, h, corners }: { url: string | null | undefined; x?: number; y?: number; w: number; h: number; corners: string }): ReactElement {
  return url
    ? <image className="picture" href={url} x={x} y={y} width={w} height={h} preserveAspectRatio="xMidYMid slice" style={{ clipPath: `inset(0 round ${corners})` }} />
    : <rect className={url === undefined ? "band waiting" : "band"} x={x} y={y} width={w} height={h} style={{ clipPath: `inset(0 round ${corners})` }} />;
}

const PlayButton = ({ x, y, label }: { x: number; y: number; label: string }): ReactElement => (
  <g className="press play" data-do="play" transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-label={label}>
    <circle r="17" /><path d="M-5 -8 9 0l-14 8z" />
  </g>
);

function Node({ node, box, content, pictures, live }: { node: DrawnNode; box: Box; content: NodeBox; pictures: Pictures | null; live: boolean }): ReactElement {
  const { w, h } = box;
  const top = pictures && node.pictured ? PICTURE : 0;
  let inside: ReactNode;
  if (node.kind === "junction") {
    inside = <>
      <rect className="ring" x="-2.5" y="-2.5" width={w + 5} height={h + 5} rx="28" />
      <rect className="card" width={w} height={h} rx="26" />
      <g className="near"><Lines lines={content.name} font={FONTS.junction} x={w / 2} y={(h - content.name.length * FONTS.junction.line) / 2} middle /></g>
      {live && <FarName name={node.name} w={w} h={h} fonts={FAR} />}
    </>;
  } else if (node.kind === "group") {
    const shown = node.members.slice(0, 3);
    const y = 16 + (pictures ? GROUP_PICTURE.h + 10 : 0);
    inside = <>
      <rect className="card" x="8" y="8" width={w} height={h} rx="14" />
      <rect className="card" width={w} height={h} rx="14" />
      <g className="near">
        {pictures && shown.map((id, index) => <Picture key={id} url={pictures.get(id)} x={18 + index * (GROUP_PICTURE.w + GROUP_PICTURE.gap)} y={16} w={GROUP_PICTURE.w} h={GROUP_PICTURE.h} corners="6px" />)}
        {live && <Lines className="sign" lines={["+"]} font={FONTS.group} x={18} y={y} />}
        <Lines lines={content.name} font={FONTS.group} x={live ? 44 : 18} y={y} />
        <Lines className="note" lines={[content.foot!]} font={FONTS.groupNote} x={live ? 44 : 18} y={y + content.name.length * FONTS.group.line} />
      </g>
      {live && <FarName name={node.name} w={w} h={h} fonts={FAR_GROUP} />}
    </>;
  } else {
    const x = wordsAt(node, pictures !== null);
    const ways = top + 12 + content.name.length * FONTS.state.line + (content.ways.length ? 6 : 0);
    inside = <>
      <rect className="card" width={w} height={h} rx="13" />
      {pictures && node.pictured && <Picture url={pictures.get(node.id)} w={w} h={PICTURE} corners="13px 13px 0 0" />}
      <rect className="card edge" width={w} height={h} rx="13" />
      <g className="near">
        <Lines lines={content.name} font={FONTS.state} x={x} y={top + 12} />
        <Lines className="ways" lines={content.ways} font={FONTS.ways} x={x} y={ways} />
        {content.foot && <Lines className="foot" lines={[content.foot]} font={FONTS.foot} x={x} y={ways + content.ways.length * FONTS.ways.line + 4} />}
      </g>
      {live && <FarName name={node.name} w={w} h={h} fonts={FAR} veil />}
      {live && node.plays && <PlayButton x={top ? 30 : 24} y={top ? PICTURE - 28 : h / 2} label={`Play ${node.name}`} />}
      {live && (
        <g className="press fade" data-do="fade" transform={`translate(${w - 26} 26)`} role="button" tabIndex={0} aria-label={`Fade ${node.name}, or bring it back`}>
          <circle r="16" /><path d="M-9 0s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" /><circle className="pupil" r="2.6" /><path className="slash" d="M-7-8 7 8" />
        </g>
      )}
    </>;
  }
  return (
    <g className={`node ${node.kind} ${node.mark ?? ""}`} data-k={node.id} data-box="" transform={`translate(${box.x} ${box.y})`} {...(live ? { role: "button", tabIndex: 0, "aria-label": node.name } : {})}>
      {inside}
    </g>
  );
}

function Action({ action, box, content, live }: { action: DrawnAction; box: Box; content: ActionBox; live: boolean }): ReactElement {
  const { w, h } = box;
  const { top } = content;
  const x = actionWordsAt(action);
  const split = top ? 9 + FONTS.who.line + top.lines.length * FONTS.does.line : 0;
  const height = 11 + FONTS.who.line + content.does.length * FONTS.does.line;
  const from = split + Math.max(0, (h - split - height) / 2);
  const usual = isDefault(action);
  return (
    <g className={`action ${action.by}${usual ? " default" : ""}`} data-k={action.id} data-box="" transform={`translate(${box.x} ${box.y})`} {...(live ? { role: "button", tabIndex: 0, "aria-label": action.does } : {})}>
      <g className="near">
        <rect className="card" width={w} height={h} rx="10" />
        {action.by === "many" ? <Lines lines={content.does} font={FONTS.many} x={w / 2} y={(h - FONTS.many.line) / 2} middle /> : <>
          {top && usual && <>
            <path className="title" d={`M0 ${split}V10a10 10 0 0 1 10-10H${w - 10}a10 10 0 0 1 10 10V${split}z`} />
            <Lines className="titled" lines={[top.who]} font={FONTS.who} x={13} y={(split - FONTS.who.line) / 2} />
          </>}
          {top && !usual && <>
            <Lines className={`who ${top.lines.length ? top.they ? "they" : "you" : "calm"}`} lines={[top.who]} font={FONTS.who} x={x} y={5} />
            <Lines lines={top.lines} font={FONTS.does} x={x} y={5 + FONTS.who.line} />
            <path className="rule" d={`M${x} ${split}H${w - 12}`} />
          </>}
          <Lines className={`who ${action.by}`} lines={[content.who]} font={FONTS.who} x={x} y={from + 5} />
          <Lines lines={content.does} font={FONTS.does} x={x} y={from + 5 + FONTS.who.line} />
          {live && action.plays && <PlayButton x={24} y={usual ? (split + h) / 2 : h / 2} label={`Play: ${action.does}`} />}
        </>}
      </g>
      {live && <g className="far">{usual ? <rect className="pill" x={w / 2 - 38} y={h / 2 - 16} width="76" height="32" rx="16" /> : <rect className="pill" x={w / 2 - 24} y={h / 2 - 9} width="48" height="18" rx="9" />}</g>}
    </g>
  );
}

function Line({ id, action, by, points, through }: { id: string; action: string; by: DrawnAction["by"]; points: Point[]; /** Where the arrow before it ended: from far away the two are one, as the words between them are only a mark. */ through?: Point }): ReactElement {
  const path = pathOf(points);
  return (
    <g className={by} data-k={action} data-line={id}>
      <path className="line" d={path} /><path className="flow" d={path} />
      {through && <path className="line far" d={`M${through}L${points[0]}`} />}
      {heads(points).map(({ x, y, turn, at }, index) => (
        <g key={index} transform={`translate(${Math.round(x)} ${Math.round(y)}) rotate(${Math.round((turn * 180) / Math.PI)})`}>
          <path className={`head ${at === "far" ? "on-far" : at === "near" ? "on-near" : at}`} d={at === "end" ? "M0 0-13-7v14z" : "M8 0-6-7.5v15z"} />
        </g>
      ))}
    </g>
  );
}

/** A topic's name over its part of the chart. Pressing it shows that topic alone. */
function TopicHead({ head: { id, name, note, x, y, w, h }, live }: { head: Head; live: boolean }): ReactElement {
  // Nothing says how far away a picture is looked at from: its names have the size they were given room for.
  const size = live ? undefined : { "--thick": h / HEAD_ROOM } as CSSProperties;
  return (
    <g className="topic" data-topic={id} transform={`translate(${x} ${y + h})`} style={size} {...(live ? { role: "button", tabIndex: 0, "aria-label": `Show only ${name}` } : {})}>
      {live && <rect className="over" width={w} fill="transparent" />}
      <text className="name">{name}<tspan className="note" dx="0.6em">{note}</tspan></text>
      <path className="under" d={`M0 0H${w}`} />
    </g>
  );
}

// Each keeps its element while its own place and words stay the same, so dragging one box is cheap.
const [StillNode, StillAction, StillLine] = [memo(Node), memo(Action), memo(Line)];

/** Everything in the drawing, in the layout's own measures. */
export const Scene = memo(function Scene({ graph, contents, placed, pictures, live, editing }: SceneParts & { live: boolean; /** Pressing a group's name picks its positions, instead of closing it. */ editing?: boolean }): ReactElement {
  return <>
    {graph.frames.map((frame) => {
      const { x, y, w, h } = placed.boxes.get(frame.id)!;
      return <g key={frame.id} className="frame" data-frame={frame.id} transform={`translate(${x} ${y})`}><rect width={w} height={h} rx="18" /></g>;
    })}
    {graph.actions.flatMap((action) => {
      const top = contents.actions.get(action.id)!.top;
      return ([["in", top?.they ? "they" : action.by], ["out", action.by]] as const).flatMap(([end, by]) => {
        const id = `${action.id}:${end}`;
        const points = placed.lines.get(id);
        return points ? [<StillLine key={id} id={id} action={action.id} by={by} points={points} through={live && end === "out" ? placed.lines.get(`${action.id}:in`)?.at(-1) : undefined} />] : [];
      });
    })}
    {graph.frames.map((frame) => {
      const box = placed.boxes.get(frame.id)!;
      const { lines } = wrapInto(frame.name, box.w - 70, FONTS.frame.line, [FONTS.frame]);
      const width = Math.min(box.w - 2 * TAB.x, lines[0].length * 9.4 + 40);
      const { near, far } = tabPlaces(box, width, placed.lines);
      // Over the lines, so that a name can be read even where one has to pass behind it.
      return (
        <g key={frame.id} className="frame" data-frame={frame.id} transform={`translate(${box.x} ${box.y})`}>
          <g className="tab" data-k={frame.id} transform={`translate(${near} ${TAB.y})`} {...(live ? { role: "button", tabIndex: 0, "aria-label": `${editing ? "Pick" : "Close"} the group ${frame.name}`, style: { "--far-by": `${far - near}px` } as CSSProperties } : {})}>
            <rect width={width} height={TAB.h} rx="8" />
            {live && !editing && <Lines className="sign" lines={["−"]} font={FONTS.frame} x={11} y={4} />}
            <Lines lines={lines} font={FONTS.frame} x={live && !editing ? 28 : 12} y={4} />
          </g>
        </g>
      );
    })}
    {placed.heads?.map((head) => <TopicHead key={head.id} head={head} live={live} />)}
    {graph.actions.map((action) => <StillAction key={action.id} action={action} box={placed.boxes.get(action.id)!} content={contents.actions.get(action.id)!} live={live} />)}
    {graph.nodes.map((node) => <StillNode key={node.id} node={node} box={placed.boxes.get(node.id)!} content={contents.nodes.get(node.id)!} pictures={pictures} live={live} />)}
  </>;
});

const MARGIN = 20;
const KEY_ROOM = 34;

/** The drawing on its own, to leave the app: with its colours' meaning under it. */
export function SceneCopy({ palette, ...parts }: SceneParts & { palette: Palette }): ReactElement {
  const { x, y, w, h } = extent(parts.placed);
  // A large chart is shown small, so its key grows with it.
  const size = Math.max(1, w / 1600);
  const box = { x: x - MARGIN, y: y - MARGIN, w: w + 2 * MARGIN + 8, h: h + 2 * MARGIN + 8 + KEY_ROOM * size };
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="ac" viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}>
      <style>{sceneStyle(palette)}</style>
      <Scene {...parts} live={false} />
      <g transform={`translate(${x} ${y + h + MARGIN + 14 * size}) scale(${size})`}>
        {KEY(palette).map(({ words, onGround }, index) => (
          <g key={words} transform={`translate(${index * 150} 0)`}>
            <path d="M0 0H18" stroke={onGround} strokeWidth="2.5" strokeLinecap="round" />
            <text x="26" y="4" fontSize="13" fontWeight="600" style={{ fill: "var(--ink)" }}>{words}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}
