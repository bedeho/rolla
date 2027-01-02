// Moving and zooming a chart's drawing, the same where it is looked at and where it is edited.
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { onPinch } from "../pinch";
import { type Box, thickness } from "./layout";
import { EDGES, LARGEST, roomIn, STILL_EDGES } from "./spread";

export interface Camera { z: number; x: number; y: number }
/** What the view is kept on until someone moves it: all of the drawing, or one of its open groups. */
export type Kept = "all" | { group: string };
const [NEAREST, FARTHEST] = [2, 0.04];
/** Around a group looked at on its own, so that it is seen to be a part of something. */
const MARGIN = 28;
/** Below this only names can be read, and those are drawn larger. */
const FAR = 0.42;
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export interface CameraWork {
  camera: RefObject<Camera>;
  /** What is fitted in again when the window or the drawing changes. Null once someone moved it. */
  kept: RefObject<Kept | null>;
  /** On its way somewhere. Where that is is looked up at every step, so it needs no help when the drawing changes. */
  flying: RefObject<boolean>;
  put: (next: Camera) => void;
  stop: () => void;
  /** Where this is looked at from: all of the drawing instead of a group that is not open. */
  facing: (what: Kept) => Camera;
  keep: (what: Kept, gliding?: boolean) => void;
  fit: () => void;
  glide: (to: () => Camera, arrived?: () => void) => void;
  zoom: (factor: number, x?: number, y?: number) => void;
  glideTo: (box: Box) => void;
}

/** `all` is the room the whole drawing takes, `groupBox` the room an open group does, and `onFit` hears that all of it is fitted in. */
export function useCamera(root: RefObject<HTMLDivElement | null>, drawing: RefObject<SVGSVGElement | null>, all: Box, { still, aside, wheelZooms, groupBox, onFit }: { still?: boolean; aside?: boolean; wheelZooms: boolean; groupBox?: (group: string) => Box | undefined; onFit?: () => void }): CameraWork {
  const camera = useRef<Camera>({ z: 1, x: 0, y: 0 });
  const kept = useRef<Kept | null>("all");
  const flight = useRef(0);
  const flying = useRef(false);

  const put = useCallback((next: Camera) => {
    camera.current = next;
    const svg = drawing.current;
    if (!svg) return;
    svg.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.z})`;
    // Lines keep a width that can be seen, however far away the chart is.
    svg.style.setProperty("--thick", String(thickness(next.z)));
    svg.classList.toggle("from-far", next.z < FAR);
    root.current?.dispatchEvent(new CustomEvent("chart-moved", { bubbles: true }));
  }, []);
  const stop = () => { flying.current = false; cancelAnimationFrame(flight.current); };
  const glide = useCallback((to: () => Camera, arrived?: () => void) => {
    stop();
    flying.current = true;
    const from = camera.current;
    const length = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450;
    let began: number | null = null;
    const step = (at: number) => {
      began ??= at;
      const part = length ? Math.min(1, (at - began) / length) : 1;
      const eased = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;
      const { z, x, y } = to();
      put({ z: from.z + (z - from.z) * eased, x: from.x + (x - from.x) * eased, y: from.y + (y - from.y) * eased });
      if (part < 1) flight.current = requestAnimationFrame(step);
      else { flying.current = false; arrived?.(); }
    };
    flight.current = requestAnimationFrame(step);
  }, [put]);

  const boxes = useRef({ all, groupBox });
  boxes.current = { all, groupBox };
  const facing = useCallback((what: Kept): Camera => {
    const element = root.current;
    if (!element?.clientWidth) return camera.current;
    const group = what === "all" ? undefined : boxes.current.groupBox?.(what.group);
    const box = group ?? boxes.current.all;
    const { top, side } = still ? STILL_EDGES : EDGES;
    const { w, h } = roomIn(element, { still, aside });
    const around = group ? 2 * MARGIN : 0;
    const z = Math.min(still || group ? 1 : LARGEST, (w - around) / box.w, (h - around) / box.h);
    return { z, x: side + (w - box.w * z) / 2 - box.x * z, y: top + (h - box.h * z) / 2 - box.y * z };
  }, [still, aside]);
  const reshape = useRef(onFit);
  reshape.current = onFit;
  const keep = useCallback((what: Kept, gliding = false) => {
    stop();
    kept.current = what;
    const arrived = () => { if (what === "all") reshape.current?.(); };
    if (gliding) glide(() => facing(what), arrived); else { put(facing(what)); arrived(); }
  }, [put, glide, facing]);
  const fit = useCallback(() => keep("all"), [keep]);

  useEffect(() => {
    const watching = new ResizeObserver(() => { if (kept.current && !flying.current) keep(kept.current); });
    watching.observe(root.current!);
    return () => { watching.disconnect(); stop(); };
  }, [keep]);

  const zoom = useCallback((factor: number, x?: number, y?: number) => {
    stop();
    kept.current = null;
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

  /** Goes only as far out as it takes to see the whole of an arrow and where it leads. */
  const glideTo = (box: Box) => {
    const element = root.current!;
    const now = camera.current;
    const [w, h, margin] = [element.clientWidth, element.clientHeight, 60];
    if (box.x * now.z + now.x >= 20 && box.y * now.z + now.y >= 20 && (box.x + box.w) * now.z + now.x <= w - 20 && (box.y + box.h) * now.z + now.y <= h - 20) return;
    kept.current = null;
    const z = between(Math.min(now.z, (w - 2 * margin) / box.w, (h - 2 * margin) / box.h), FARTHEST, NEAREST);
    const to = { z, x: (w - box.w * z) / 2 - box.x * z, y: (h - box.h * z) / 2 - box.y * z };
    glide(() => to);
  };
  return { camera, kept, flying, put, stop, facing, keep, fit, glide, zoom, glideTo };
}
