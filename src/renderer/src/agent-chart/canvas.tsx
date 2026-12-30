// The window a chart is looked at through: moving and zooming it, what the pointer lights, dragging a
// box, and what a click means. The conversation and the full-screen view each have one of their own, so
// each stays where it was left.
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type ReactElement, type Ref } from "react";
import { onPinch } from "../pinch";
import { sceneStyle } from "./colours";
import { isFaded, whatFollows } from "./graph";
import { type Box, extent, nearestLine, type Placed, type Point } from "./layout";
import { Scene, type SceneParts } from "./scene";
import { EDGES, LARGEST, roomIn, STILL_EDGES } from "./spread";

export interface ChartEvents {
  /** A position: to look at with its choices, or for a chart of its own. */
  onOpen: (id: string, alone: boolean) => void;
  onAction: (id: string) => void;
  onPlay: (id: string, card: Element) => void;
  onTurn: (group: string) => void;
  onFade: (id: string) => void;
  onMove: (id: string, by: Point, from: Point | null) => void;
}
interface Camera { z: number; x: number; y: number }
/** Where a view is looked at from. */
export interface Place { view: string; camera: Camera; fitted: boolean }
/** What the keys of the full-screen view do. */
export interface CanvasKeys {
  fit: () => void;
  zoom: (factor: number) => void;
  /** The position under the pointer. */
  pointed: () => string | null;
  place: () => Place | null;
  /** Whether a view shows all of itself, rather than having been moved or zoomed. */
  fitted: (view: string) => boolean;
  /** Goes back to a place, now or once its view is on show. */
  returnTo: (place: Place) => void;
}

const [NEAREST, FARTHEST] = [2, 0.04];
/** Below this only names can be read, and those are drawn larger. */
const FAR = 0.42;
/** How far a press moves before it is a drag: a finger is never quite still. */
const DRAG = { mouse: 4, other: 10 };
const STYLE = sceneStyle("screen");
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function ChartCanvas({ view, parts, laid, moves, faded, playing, open, wheelZooms, still, aside, events, keys, onFit }: {
  /** Which part of the chart is shown. Each is come back to as it was left. */
  view: string;
  parts: SceneParts;
  /** The drawing before anything in it was dragged. */
  laid: Placed;
  moves: Readonly<Record<string, Point>>;
  faded: ReadonlySet<string>;
  /** What has its clip open. */
  playing: ReadonlySet<string>;
  /** What has its words open beside the chart. */
  open: ReadonlySet<string>;
  /** In the conversation the wheel belongs to the page. */
  wheelZooms: boolean;
  /** Too small to do anything with: only a picture of the chart. */
  still?: boolean;
  /** Words are open in the bottom right corner, which the drawing is fitted clear of. */
  aside?: boolean;
  events: ChartEvents;
  keys?: Ref<CanvasKeys>;
  /** All of it is fitted in, so it can take the shape the window has now. */
  onFit?: () => void;
}): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const drawing = useRef<SVGSVGElement>(null);
  const camera = useRef<Camera>({ z: 1, x: 0, y: 0 });
  /** Nothing was moved since all of it was fitted in, so it is fitted again when the window changes size. */
  const fitted = useRef(true);
  const left = useRef(new Map<string, { camera: Camera; fitted: boolean }>());
  const flight = useRef(0);
  const { graph, placed } = parts;

  const put = useCallback((next: Camera) => {
    camera.current = next;
    const svg = drawing.current;
    if (!svg) return;
    svg.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.z})`;
    // Lines keep a width that can be seen, however far away the chart is.
    svg.style.setProperty("--thick", String(Math.max(1, 0.55 / next.z)));
    svg.classList.toggle("from-far", next.z < FAR);
    root.current?.dispatchEvent(new CustomEvent("chart-moved", { bubbles: true }));
  }, []);
  const stop = () => cancelAnimationFrame(flight.current);
  const frame = useCallback((box: Box, largest = 1) => {
    const element = root.current;
    if (!element?.clientWidth) return;
    const { top, side } = still ? STILL_EDGES : EDGES;
    const { w, h } = roomIn(element, { still, aside });
    const z = Math.min(largest, w / box.w, h / box.h);
    put({ z, x: side + (w - box.w * z) / 2 - box.x * z, y: top + (h - box.h * z) / 2 - box.y * z });
  }, [put, still, aside]);
  const everything = useRef<Box>({ x: 0, y: 0, w: 1, h: 1 });
  everything.current = extent(placed);
  const reshape = useRef(onFit);
  reshape.current = onFit;
  const fit = useCallback(() => { stop(); fitted.current = true; frame(everything.current, still ? 1 : LARGEST); reshape.current?.(); }, [frame, still]);

  // Each view is where it was left, or shows all of itself the first time.
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (shown.current === view) return;
    if (shown.current !== null) left.current.set(shown.current, { camera: camera.current, fitted: fitted.current });
    shown.current = view;
    const before = left.current.get(view);
    if (before && !before.fitted) { stop(); fitted.current = false; put(before.camera); } else fit();
  }, [view, fit, put]);
  // Drawn differently, such as with its groups open: fitted again if it was, and otherwise left where it is.
  useLayoutEffect(() => { if (fitted.current && !Object.keys(moves).length) fit(); }, [placed, fit, moves]);
  // Spread out to another shape, with boxes dragged in it or not.
  useLayoutEffect(() => { if (fitted.current) fit(); }, [laid, fit]);
  useEffect(() => {
    const watching = new ResizeObserver(() => { if (fitted.current) fit(); });
    watching.observe(root.current!);
    return () => { watching.disconnect(); stop(); };
  }, [fit]);

  const zoom = useCallback((factor: number, x?: number, y?: number) => {
    stop();
    fitted.current = false;
    const bounds = root.current!.getBoundingClientRect();
    const [cx, cy] = [(x ?? bounds.left + bounds.width / 2) - bounds.left, (y ?? bounds.top + bounds.height / 2) - bounds.top];
    const now = camera.current;
    const z = between(now.z * factor, FARTHEST, NEAREST);
    put({ z, x: cx - ((cx - now.x) * z) / now.z, y: cy - ((cy - now.y) * z) / now.z });
  }, [put]);
  useEffect(() => {
    const element = root.current;
    if (still || !element) return;
    const stopPinching = onPinch(element, ({ ratio, x, y }) => zoom(ratio, x, y));
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      if (event.deltaY) zoom(Math.exp(-between(event.deltaY * (event.deltaMode ? 16 : 1), -120, 120) * 0.0022), event.clientX, event.clientY);
    };
    if (wheelZooms) element.addEventListener("wheel", wheel, { passive: false });
    return () => { stopPinching(); element.removeEventListener("wheel", wheel); };
  }, [zoom, still, wheelZooms]);

  // ---------- What is lit ----------

  const over = useRef<{ box: string | null; line: string | null }>({ box: null, line: null });
  useImperativeHandle(keys, () => ({
    fit,
    zoom: (factor) => zoom(factor),
    pointed: () => over.current.box,
    place: () => (shown.current === null ? null : { view: shown.current, camera: camera.current, fitted: fitted.current }),
    fitted: (view) => (view === shown.current ? fitted.current : left.current.get(view)?.fitted ?? true),
    returnTo: (place) => {
      if (place.view !== shown.current) { left.current.set(place.view, place); return; }
      stop();
      fitted.current = place.fitted;
      if (place.fitted) fit(); else put(place.camera);
    },
  }), [fit, zoom, put]);
  const paint = useCallback(() => {
    const svg = drawing.current;
    if (!svg) return;
    const { box, line } = over.current;
    const id = line?.replace(/:(?:in|out)$/, "") ?? box;
    const action = graph.actions.find((item) => item.id === id);
    const hot = new Set<string>();
    let later: ReadonlySet<string> = new Set();
    let lines: ((name: string, action: string) => boolean) = () => false;
    if (action) {
      // An arrow lights itself and what it points at; an action, all of itself from start to end.
      if (line?.endsWith(":in")) hot.add(action.id);
      else hot.add(action.to);
      if (!line) { hot.add(action.id); hot.add(action.from); }
      lines = (name, of) => (line ? name === line : of === action.id);
    } else if (id && !open.has(id) && graph.nodes.some((node) => node.id === id)) {
      // The position the view is about lights nothing: that would only dim what leads to it.
      const after = whatFollows(graph, id, faded);
      [...after.nodes, ...after.actions].forEach((item) => hot.add(item));
      later = new Set([...after.actions].filter((item) => !after.next.has(item)));
      lines = (_, of) => after.actions.has(of);
    }
    svg.classList.toggle("lit", hot.size > 0);
    svg.classList.toggle("playing", playing.size > 0);
    for (const element of svg.querySelectorAll<SVGGElement>("[data-k]")) {
      const key = element.dataset.k!;
      const name = element.dataset.line;
      element.classList.toggle("hot", name ? lines(name, key) : hot.has(key));
      element.classList.toggle("later", later.has(key));
      element.classList.toggle("faded", !hot.has(key) && key !== id && isFaded(graph, faded, key));
      element.classList.toggle("off", faded.has(key));
      if (!name) element.classList.toggle("on", playing.has(key) || open.has(key));
    }
  }, [graph, faded, playing, open]);
  // After every render: React writes the classes it knows of.
  useLayoutEffect(paint);
  const light = (box: string | null, line: string | null) => {
    if (over.current.box === box && over.current.line === line) return;
    over.current = { box, line };
    root.current!.classList.toggle("on-line", line !== null);
    paint();
  };

  /** Goes only as far out as it takes to see the whole of an arrow and where it leads. */
  const glideTo = (box: Box) => {
    const element = root.current!;
    const now = camera.current;
    const [w, h, margin] = [element.clientWidth, element.clientHeight, 60];
    if (box.x * now.z + now.x >= 20 && box.y * now.z + now.y >= 20 && (box.x + box.w) * now.z + now.x <= w - 20 && (box.y + box.h) * now.z + now.y <= h - 20) return;
    stop();
    fitted.current = false;
    const z = between(Math.min(now.z, (w - 2 * margin) / box.w, (h - 2 * margin) / box.h), FARTHEST, NEAREST);
    const to = { z, x: (w - box.w * z) / 2 - box.x * z, y: (h - box.h * z) / 2 - box.y * z };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { put(to); return; }
    let began: number | null = null;
    const step = (at: number) => {
      began ??= at;
      const part = Math.min(1, (at - began) / 450);
      const eased = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;
      put({ z: now.z + (to.z - now.z) * eased, x: now.x + (to.x - now.x) * eased, y: now.y + (to.y - now.y) * eased });
      if (part < 1) flight.current = requestAnimationFrame(step);
    };
    flight.current = requestAnimationFrame(step);
  };

  // ---------- Presses ----------

  const press = useRef<{ x: number; y: number; camera: Camera; held: { id: string; was: Point | null } | null; dragged: boolean; pointer: number } | null>(null);
  /** The press now ending moved something, so it is not a click. */
  const dragged = useRef(false);
  const lineAt = (event: React.MouseEvent, reach: number): string | null => {
    if ((event.target as Element).closest("[data-box], [data-frame] .tab")) return null;
    const bounds = root.current!.getBoundingClientRect();
    const { x, y, z } = camera.current;
    return nearestLine(placed.lines, (event.clientX - bounds.left - x) / z, (event.clientY - bounds.top - y) / z, reach / z);
  };

  const act = (target: Element, alone: boolean): boolean => {
    const owner = target.closest<SVGGElement>("[data-k]");
    const id = owner?.dataset.k;
    if (!owner || !id) return false;
    const button = target.closest<SVGGElement>("[data-do]")?.dataset.do;
    if (button === "play") events.onPlay(id, owner);
    else if (button === "fade") events.onFade(id);
    else if (graph.frames.some((item) => item.id === id)) events.onTurn(id);
    else {
      const node = graph.nodes.find((item) => item.id === id);
      const action = graph.actions.find((item) => item.id === id);
      if (node?.kind === "group") events.onTurn(id);
      else if (node) events.onOpen(id, alone);
      else if (action?.by === "many") events.onTurn(action.from);
      else if (action) events.onAction(id);
      else return false;
    }
    return true;
  };

  return (
    <div
      ref={root}
      className="agent-chart-canvas"
      onPointerDown={still ? undefined : (event) => {
        stop();
        dragged.current = false;
        // A second finger makes it a pinch, which moves the drawing itself.
        if (!event.isPrimary) { press.current = null; return; }
        if (event.button !== 0) return;
        const target = event.target as Element;
        const id = event.pointerType === "mouse" && !target.closest("[data-do]") ? target.closest<SVGGElement>("[data-box]")?.dataset.k : undefined;
        press.current = { x: event.clientX, y: event.clientY, camera: camera.current, held: id ? { id, was: moves[id] ?? null } : null, dragged: false, pointer: event.pointerId };
      }}
      onPointerMove={still ? undefined : (event) => {
        const now = press.current;
        if (now && !event.buttons) press.current = null;
        else if (now) {
          const [dx, dy] = [event.clientX - now.x, event.clientY - now.y];
          if (!now.dragged) {
            if (Math.hypot(dx, dy) < (event.pointerType === "mouse" ? DRAG.mouse : DRAG.other)) return;
            now.dragged = dragged.current = true;
            event.currentTarget.setPointerCapture(now.pointer);
            event.currentTarget.classList.add("dragging");
            light(null, null);
          }
          if (now.held) {
            fitted.current = false;
            const [x, y] = now.held.was ?? [0, 0];
            const { z } = camera.current;
            events.onMove(now.held.id, [Math.round(x + dx / z), Math.round(y + dy / z)], null);
          } else { fitted.current = false; put({ z: now.camera.z, x: now.camera.x + dx, y: now.camera.y + dy }); }
          return;
        }
        if (event.pointerType === "touch") return;
        const line = lineAt(event, 8);
        const target = event.target as Element;
        // Pointing at an action's words up close is for reading them; from far away it is only a mark on its arrow.
        const box = line ? null : target.closest<SVGGElement>("[data-box]")?.dataset.k ?? null;
        light(box, line);
      }}
      onPointerUp={(event) => {
        const now = press.current;
        press.current = null;
        event.currentTarget.classList.remove("dragging");
        if (now?.dragged && now.held) events.onMove(now.held.id, moves[now.held.id] ?? [0, 0], now.held.was ?? [0, 0]);
      }}
      onPointerCancel={(event) => { press.current = null; event.currentTarget.classList.remove("dragging"); }}
      onPointerLeave={() => light(null, null)}
      // The browser's own dragging of pictures would end ours.
      onDragStart={(event) => event.preventDefault()}
      onClickCapture={(event) => {
        if (!dragged.current) return;
        dragged.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={still ? undefined : (event) => {
        if (act(event.target as Element, event.metaKey || event.ctrlKey)) return;
        const line = lineAt(event, window.matchMedia("(pointer: coarse)").matches ? 20 : 8);
        const action = graph.actions.find((item) => line?.startsWith(`${item.id}:`));
        if (!line || !action) return;
        const to = placed.boxes.get(line.endsWith(":in") ? action.id : action.to)!;
        const points = placed.lines.get(line)!;
        const [xs, ys] = [0, 1].map((k) => points.map((point) => point[k]));
        const [x, y] = [Math.min(to.x, ...xs), Math.min(to.y, ...ys)];
        light(null, line);
        glideTo({ x, y, w: Math.max(to.x + to.w, ...xs) - x, h: Math.max(to.y + to.h, ...ys) - y });
      }}
      onDoubleClick={still ? undefined : (event) => { if (!(event.target as Element).closest("[data-k]")) fit(); }}
      onKeyDown={still ? undefined : (event) => {
        const target = event.target as Element;
        if ((event.key === "Enter" || event.key === " ") && target.closest("[data-k]")) {
          event.preventDefault();
          act(target, event.metaKey || event.ctrlKey);
        }
      }}
      data-zooms={wheelZooms || undefined}
    >
      <svg ref={drawing} className="ac live" width="1" height="1">
        <style>{STYLE}</style>
        <Scene {...parts} live />
      </svg>
    </div>
  );
}
