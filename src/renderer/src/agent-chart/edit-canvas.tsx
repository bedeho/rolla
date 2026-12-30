// The ground a chart is edited on: picking boxes and arrows, dragging them, and drawing a new arrow from
// a box to another or to where a new one is to be. What any of it does to the chart is the editor's.
import { type ReactElement, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { movesOf } from "./arrange";
import { type Camera, useCamera } from "./camera";
import { sceneStyle } from "./colours";
import { type Box, extent, moved, nearestLine, type Point } from "./layout";
import { Scene, type SceneParts } from "./scene";

export interface EditKeys { fit: () => void; zoom: (factor: number) => void; /** What is in the middle of the view. */ middle: () => Point; /** Goes to it, if it is out of sight. */ show: (box: Box) => void }
export interface EditEvents {
  onPick: (ids: ReadonlySet<string>) => void;
  onMove: (ids: ReadonlySet<string>, by: Point) => void;
  /** To a box, or to a place on the ground. */
  onConnect: (from: string, to: string | Point) => void;
  onAdd: (at: Point) => void;
  onName: (id: string) => void;
}
type Press = { x: number; y: number; pointer: number; dragged: boolean } & (
  | { kind: "ground"; camera: Camera; line: string | null }
  | { kind: "box"; ids: ReadonlySet<string>; id: string; again: boolean }
  | { kind: "link"; from: string }
  | { kind: "area"; from: Point }
);

const DRAG = 4;
const STYLE = sceneStyle("screen");
const NOTHING: ReadonlySet<string> = new Set();
const sides = ({ x, y, w, h }: Box): Point[] => [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];

export function EditCanvas({ parts, picked, events, keys }: { parts: SceneParts; picked: ReadonlySet<string>; events: EditEvents; keys: Ref<EditKeys> }): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const drawing = useRef<SVGSVGElement>(null);
  const { graph, placed: laid } = parts;
  const { camera, fitted, put, stop, fit, zoom, glideTo } = useCamera(root, drawing, extent(laid), { wheelZooms: true });
  const [drag, setDrag] = useState<{ ids: ReadonlySet<string>; by: Point } | null>(null);
  const [link, setLink] = useState<{ from: string; at: Point; to: string | null } | null>(null);
  const [area, setArea] = useState<Box | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const press = useRef<Press | null>(null);

  const placed = useMemo(() => (drag ? moved(laid, graph, movesOf(graph, drag.ids, drag.by)) : laid), [laid, graph, drag]);
  const shown = useMemo(() => ({ ...parts, placed }), [parts, placed]);

  useLayoutEffect(() => fit(), [fit]);
  const world = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
    const bounds = root.current!.getBoundingClientRect();
    const { x, y, z } = camera.current;
    return [Math.round((clientX - bounds.left - x) / z), Math.round((clientY - bounds.top - y) / z)];
  };
  useImperativeHandle(keys, () => ({
    fit, zoom: (factor) => zoom(factor), show: glideTo,
    middle: () => { const { left, top, width, height } = root.current!.getBoundingClientRect(); return world({ clientX: left + width / 2, clientY: top + height / 2 }); },
  }));

  // After every render: React writes the classes it knows of.
  useLayoutEffect(() => {
    for (const element of drawing.current!.querySelectorAll<SVGGElement>("[data-k]")) {
      const on = picked.has(element.dataset.k!);
      const line = element.dataset.line !== undefined;
      element.classList.toggle("on", on && !line);
      element.classList.toggle("hot", on && line);
      element.classList.toggle("later", on && line);
      element.classList.toggle("target", link?.to === element.dataset.k);
    }
  });

  const boxUnder = ({ clientX, clientY }: { clientX: number; clientY: number }) => document.elementFromPoint(clientX, clientY)?.closest<SVGGElement>(".agent-chart-canvas [data-box]")?.dataset.k ?? null;
  const isNode = (id: string | null): id is string => id !== null && graph.nodes.some((node) => node.id === id);
  const lineUnder = (event: React.MouseEvent) => { const [x, y] = world(event); return nearestLine(laid.lines, x, y, 8 / camera.current.z)?.replace(/:(?:in|out)$/, "") ?? null; };
  const end = () => { press.current = null; setDrag(null); setLink(null); setArea(null); root.current?.classList.remove("dragging"); };
  // Escape gives up on what is being dragged.
  const stopped = useRef(end);
  stopped.current = end;
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => { if (event.key === "Escape" && press.current?.dragged) { event.stopPropagation(); stopped.current(); } };
    document.addEventListener("keydown", pressed, true);
    return () => document.removeEventListener("keydown", pressed, true);
  }, []);

  const handled = drag || area ? null : link?.from ?? (isNode(over) ? over : picked.size === 1 ? [...picked].find(isNode) ?? null : null);
  const handledBox = handled ? placed.boxes.get(handled) : undefined;
  const linkFrom = link && placed.boxes.get(link.from);
  const target = link?.to ? placed.boxes.get(link.to) : undefined;
  const nearest = (box: Box, [x, y]: Point) => sides(box).sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y))[0];

  return (
    <div
      ref={root}
      className="agent-chart-canvas editing"
      onPointerDown={(event) => {
        stop();
        if (!event.isPrimary) { end(); return; }
        if (event.button !== 0) return;
        // The words being written are kept when the ground is pressed.
        if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".chart-editor-panel")) document.activeElement.blur();
        const element = event.target as Element;
        const from = element.closest<SVGGElement>("[data-handle]")?.dataset.handle;
        const frame = graph.frames.find(({ id }) => id === element.closest<SVGGElement>("[data-frame] .tab")?.dataset.k);
        const id = frame?.id ?? element.closest<SVGGElement>("[data-box]")?.dataset.k;
        const base = { x: event.clientX, y: event.clientY, pointer: event.pointerId, dragged: false };
        if (from) press.current = { ...base, kind: "link", from };
        else if (id) {
          const own = new Set(frame?.members ?? [id]);
          const all = [...own].every((item) => picked.has(item));
          const ids = all ? picked : event.shiftKey ? new Set([...picked, ...own]) : own;
          press.current = { ...base, kind: "box", ids, id, again: all };
          if (!all) events.onPick(ids);
        } else if (event.shiftKey) press.current = { ...base, kind: "area", from: world(event) };
        else press.current = { ...base, kind: "ground", camera: camera.current, line: lineUnder(event) };
      }}
      onPointerMove={(event) => {
        const now = press.current;
        if (!now) {
          const element = event.target as Element;
          setOver(element.closest<SVGGElement>("[data-handle]")?.dataset.handle ?? element.closest<SVGGElement>("[data-box]")?.dataset.k ?? null);
          root.current!.classList.toggle("on-line", !element.closest("[data-box], [data-handle], .tab") && lineUnder(event) !== null);
          return;
        }
        if (!event.buttons) { end(); return; }
        const [dx, dy] = [event.clientX - now.x, event.clientY - now.y];
        if (!now.dragged) {
          if (Math.hypot(dx, dy) < DRAG) return;
          now.dragged = true;
          event.currentTarget.setPointerCapture(now.pointer);
          event.currentTarget.classList.add("dragging");
        }
        fitted.current = false;
        const { z } = camera.current;
        if (now.kind === "ground") put({ z: now.camera.z, x: now.camera.x + dx, y: now.camera.y + dy });
        else if (now.kind === "box") setDrag({ ids: now.ids, by: [Math.round(dx / z), Math.round(dy / z)] });
        else if (now.kind === "link") { const to = boxUnder(event); setLink({ from: now.from, at: world(event), to: isNode(to) ? to : null }); }
        else { const [x, y] = world(event); setArea({ x: Math.min(x, now.from[0]), y: Math.min(y, now.from[1]), w: Math.abs(x - now.from[0]), h: Math.abs(y - now.from[1]) }); }
      }}
      onPointerUp={(event) => {
        const now = press.current;
        if (!now) return;
        if (!now.dragged) {
          if (now.kind === "ground") { if (now.line) events.onPick(event.shiftKey ? new Set([...picked, now.line]) : new Set([now.line])); else if (picked.size) events.onPick(NOTHING); }
          else if (now.kind === "box" && now.again) {
            const own = graph.frames.find(({ id }) => id === now.id)?.members ?? [now.id];
            events.onPick(event.shiftKey ? new Set([...picked].filter((id) => !own.includes(id))) : new Set(own));
          }
        } else if (now.kind === "box" && drag) events.onMove(now.ids, drag.by);
        else if (now.kind === "link") {
          const to = boxUnder(event);
          // On an action's words there is nothing to lead to.
          if (isNode(to)) events.onConnect(now.from, to); else if (to === null) events.onConnect(now.from, world(event));
        } else if (now.kind === "area" && area) {
          const inside = [...graph.nodes, ...graph.actions].filter(({ id }) => { const box = laid.boxes.get(id)!; return box.x < area.x + area.w && box.x + box.w > area.x && box.y < area.y + area.h && box.y + box.h > area.y; });
          events.onPick(new Set([...picked, ...inside.map(({ id }) => id)]));
        }
        end();
      }}
      onPointerCancel={end}
      onPointerLeave={() => { if (!press.current) setOver(null); }}
      onDragStart={(event) => event.preventDefault()}
      onDoubleClick={(event) => {
        const element = event.target as Element;
        const id = element.closest<SVGGElement>("[data-box]")?.dataset.k;
        if (id) events.onName(id);
        else if (!element.closest(".tab, [data-handle]") && !lineUnder(event)) events.onAdd(world(event));
      }}
      onKeyDown={(event) => {
        const id = (event.target as Element).closest<SVGGElement>("[data-k]")?.dataset.k;
        if (event.key !== "Enter" || !id) return;
        event.preventDefault();
        events.onPick(new Set(graph.frames.find((frame) => frame.id === id)?.members ?? [id]));
        events.onName(id);
      }}
    >
      <svg ref={drawing} className="ac live" width="1" height="1">
        <style>{STYLE}</style>
        <Scene {...shown} live editing />
        {linkFrom && <path className="new-line" d={`M${nearest(linkFrom, link.at)}L${target ? nearest(target, nearest(linkFrom, link.at)) : link.at}`} />}
        {handledBox && handled && (
          <g className="handles" data-handle={handled}>
            {sides(handledBox).map(([x, y], index) => <g key={index} className={index % 2 === 0 && handledBox.h < 120 ? "crowding" : undefined} transform={`translate(${x} ${y})`}><circle className="reach" r="20" /><circle r="7" /></g>)}
          </g>
        )}
        {area && <rect className="area" {...{ x: area.x, y: area.y, width: area.w, height: area.h }} />}
      </svg>
    </div>
  );
}
