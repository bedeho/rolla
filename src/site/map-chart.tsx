// The website's flow chart, drawn by the app's own code (src/renderer/src/agent-chart). On the page it
// shows one position at a time, with what leads in and out of it, large enough to read; the whole chart
// opens over the window, as every chart does in the app. It has no clips, so nothing in it plays.
import { type CSSProperties, type ReactElement, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Maximize2, Workflow } from "lucide-react";
import { type Contents, contentsOf } from "../renderer/src/agent-chart/boxes";
import { type CanvasKeys, ChartCanvas, type ChartEvents } from "../renderer/src/agent-chart/canvas";
import { KEY } from "../renderer/src/agent-chart/colours";
import { Detail } from "../renderer/src/agent-chart/detail";
import { engine } from "../renderer/src/agent-chart/engine";
import { firstOf, type Graph, graphOf, type Part } from "../renderer/src/agent-chart/graph";
import { extent, layOut, type Placed } from "../renderer/src/agent-chart/layout";
import { LARGEST, type Room, roomIn, spread } from "../renderer/src/agent-chart/spread";
import { sameAt, type Step } from "../renderer/src/agent-chart/trail";
import { fontsReady } from "../renderer/src/agent-chart/words";
import { ChartFullBar } from "../renderer/src/chart-full-bar";
import { KeyBox } from "../renderer/src/chart-key";
import { BEGINS_WITH, CHART, stillOf } from "./double-guard-chart";

const ALL: Part = { of: "all" };
const START: Part = { of: "around", id: BEGINS_WITH };
const NONE: ReadonlySet<string> = new Set();
const PICTURES = new Map(CHART.states.map(({ id }) => [id, stillOf(id)]));
const nameOf = (id: string) => [...CHART.states, ...CHART.junctions].find((item) => item.id === id)?.name ?? "";

interface Drawn { view: string; graph: Graph; contents: Contents; placed: Placed }
/** Drawings are kept, so that going back to one is instant. */
const drawings = new Map<string, Promise<Drawn>>();

function draw(part: Part, turned: ReadonlySet<string>): Promise<Drawn> {
  const view = part.of === "all" ? "all" : `${part.of}:${part.id}`;
  const key = JSON.stringify([view, [...turned].sort()]);
  const before = drawings.get(key);
  if (before) return before;
  const make = async (): Promise<Drawn> => {
    // The boxes are made to fit their words, so the font has to be there first.
    await fontsReady();
    // The whole chart opens with its groups closed, as in the app: that is what makes it small enough to read.
    const graph = graphOf(CHART, { part, closed: true, turned, loops: true });
    const contents = contentsOf(graph, true);
    return { view, graph, contents, placed: await layOut(engine(), graph, contents, "DOWN", firstOf(graph, part)) };
  };
  const drawing = make();
  drawings.set(key, drawing);
  drawing.catch(() => drawings.delete(key));
  return drawing;
}

/** On the page a drawing is made no wider than this many times what it needs: two choices at either end of it no longer look like one. */
const WIDEST = 1.5;
function onPage(room: Room | null, placed: Placed): Room | null {
  if (!room) return null;
  const { w, h } = extent(placed);
  return { ...room, w: Math.min(room.w, WIDEST * w * Math.min(LARGEST, room.w / w, room.h / h)) };
}

function useChart(home: Part, whole: boolean) {
  const [at, setAt] = useState<Part>(home);
  const [turned, setTurned] = useState<ReadonlySet<string>>(NONE);
  const [trail, setTrail] = useState<Step[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [failed, setFailed] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const keys = useRef<CanvasKeys>(null);

  useEffect(() => {
    let stopped = false;
    draw(at, turned).then((next) => { if (!stopped) setDrawn(next); }, (error: unknown) => { console.error(error); if (!stopped) setFailed(true); });
    return () => { stopped = true; };
  }, [at, turned]);

  // The room between the boxes grows until the drawing has the shape of its place. The words about a
  // position lie over the whole view's corner, and under the drawing on the page.
  const aside = whole && drawn?.view.startsWith("around:") === true;
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setRoom((now) => {
      const next = roomIn(element, { aside });
      return now?.w === next.w && now.h === next.h ? now : next;
    });
    measure();
    const watching = new ResizeObserver(measure);
    watching.observe(element);
    return () => watching.disconnect();
  }, [aside]);
  const placed = useMemo(() => drawn && spread(drawn.placed, drawn.graph, whole ? room : onPage(room, drawn.placed)), [drawn, room, whole]);

  const remember = () => setTrail([...trail, { at, turned, place: keys.current?.place() ?? null }]);
  const go = (next: Part) => {
    if (sameAt(next, at)) return;
    remember();
    setAt(next);
    setChosen(null);
  };
  const back = () => {
    const last = trail.at(-1);
    if (!last || last.at.of === "starts" || last.at.of === "topic") return;
    setAt(last.at);
    setTurned(last.turned);
    if (last.place) keys.current?.returnTo(last.place);
    setTrail(trail.slice(0, -1));
    setChosen(null);
  };
  const events: ChartEvents = {
    onOpen: (id) => go({ of: "around", id }),
    onAction: (id) => setChosen((now) => (now === id ? null : id)),
    onPlay: () => undefined,
    onFade: () => undefined,
    onTurn: (group) => {
      remember();
      const next = new Set(turned);
      if (!next.delete(group)) next.add(group);
      setTurned(next);
    },
  };

  const centre = at.of === "around" ? at.id : null;
  const words = chosen ?? centre;
  const reading = useMemo(() => new Set([chosen, centre].filter((id) => id !== null)), [chosen, centre]);
  return {
    at, trail, chosen, stage, keys, go, back, drawn,
    letGo: () => setChosen(null),
    canvas: failed ? <p className="map-chart-failed" role="status">The chart didn’t load. Reload the page to try again.</p>
      : drawn && placed && <ChartCanvas view={drawn.view} parts={{ graph: drawn.graph, contents: drawn.contents, placed, pictures: PICTURES }} laid={placed} moves={{}} faded={NONE} playing={NONE} open={reading} wheelZooms={whole} aside={aside} events={events} keys={keys} />,
    detail: words && <Detail key={words} chart={CHART} id={words} where={() => ""} onPlay={() => undefined} onClose={chosen ? () => setChosen(null) : undefined} />,
  };
}

function Trail({ at, back, children, escape }: { at: Part; back?: () => void; /** What comes before where you are. */ children?: ReactNode; escape?: boolean }): ReactElement {
  return (
    <nav className="system-trail" data-depth={back ? 1 : 0} aria-label="Where you are in the chart">
      {back && <button type="button" className="trail-out" onClick={back}><ArrowLeft /> Back{escape && <kbd>Esc</kbd>}</button>}
      <ol>
        {children}
        <li key={at.of === "all" ? "all" : at.id}><span className="trail-current" aria-current="location">{at.of === "all" ? "Full chart" : <><small>In and out of</small>{nameOf(at.id)}</>}</span></li>
      </ol>
    </nav>
  );
}

function WholeChart({ onClose }: { onClose: () => void }): ReactElement {
  const { at, trail, chosen, stage, keys, go, back, letGo, canvas, detail } = useChart(ALL, true);
  const step = () => { if (trail.length) back(); else onClose(); };
  // Without a list of what it depends on: a key does what it says for the view on show now.
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      // Held down, it would run all the way out.
      if (event.key === "Escape") { if (event.repeat) return; if (chosen) letGo(); else step(); }
      else if (event.key === "+" || event.key === "=") keys.current?.zoom(1.35);
      else if (event.key === "-" || event.key === "_") keys.current?.zoom(1 / 1.35);
      else if (event.key === "0") keys.current?.fit();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  });
  // The page stays where it is behind it.
  useEffect(() => {
    const { style } = document.documentElement;
    const before = style.overflow;
    style.overflow = "hidden";
    return () => { style.overflow = before; };
  }, []);
  return (
    <div className="diagram-modal whole" data-presence="entering" role="presentation">
      <section className="diagram-modal-content agent-chart" role="dialog" aria-modal="true" aria-label={CHART.title} tabIndex={-1}>
        <ChartFullBar title={CHART.title} onClose={onClose}>{null}</ChartFullBar>
        <div className="chart-top">
          {(trail.length > 0 || at.of !== "all") && <Trail at={at} back={step} escape>{at.of !== "all" && <li><button type="button" onClick={() => go(ALL)}><Workflow /> Full chart</button></li>}</Trail>}
          <KeyBox lines={KEY("screen")} />
        </div>
        <div className="diagram-modal-canvas agent-chart-stage" ref={stage}>
          {canvas}
          <p className="chart-full-help">{window.matchMedia("(pointer: coarse)").matches ? "Tap a position to open it · pinch to zoom" : "Click a position for what leads in and out of it · scroll to zoom · 0 fits all"}</p>
          {detail}
        </div>
      </section>
    </div>
  );
}

export function MapChart(): ReactElement {
  const [whole, setWhole] = useState(false);
  const { at, trail, stage, back, drawn, canvas, detail } = useChart(START, false);
  // A deep drawing makes its place taller, rather than being drawn too small to read (chart.css).
  const size = useMemo(() => { const { w, h } = drawn ? extent(drawn.placed) : { w: 0, h: 0 }; return { "--drawing-w": w, "--drawing-h": h } as CSSProperties; }, [drawn]);
  // Another position is looked at from its top, wherever on the page the last one was left.
  const card = useRef<HTMLDivElement>(null);
  const steps = useRef(0);
  useLayoutEffect(() => {
    if (steps.current === trail.length) return;
    steps.current = trail.length;
    if (card.current && card.current.getBoundingClientRect().top < 0) card.current.scrollIntoView({ block: "start", behavior: "instant" });
  }, [trail]);
  // On a phone the drawing is wider than the screen: it begins with the position it is about in the middle.
  const scroller = useRef<HTMLDivElement>(null);
  const view = drawn?.view;
  useLayoutEffect(() => {
    const element = scroller.current;
    const box = at.of === "around" && element?.querySelector(`[data-box][data-k="${CSS.escape(at.id)}"]`)?.getBoundingClientRect();
    if (!element || !box) return;
    const { left, width } = element.getBoundingClientRect();
    element.scrollLeft += box.left + box.width / 2 - left - width / 2;
  }, [view, at]);
  return (
    <>
      <div className="diagram-shell agent-chart map-chart" ref={card} style={size}>
        <div className="map-chart-bar">
          <strong>{CHART.title}</strong>
          <button type="button" onClick={() => setWhole(true)}><Maximize2 /> Full chart</button>
        </div>
        <div className="chart-top">
          <Trail at={at} back={trail.length ? back : undefined} />
          <KeyBox lines={KEY("screen")} />
        </div>
        <div className="diagram-modal-canvas agent-chart-stage" ref={scroller}>
          <div className="map-chart-room" ref={stage}>{canvas}</div>
        </div>
        {detail}
      </div>
      {whole && <WholeChart onClose={() => setWhole(false)} />}
    </>
  );
}
