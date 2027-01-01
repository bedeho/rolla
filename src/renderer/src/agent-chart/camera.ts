// Moving and zooming a chart's drawing, the same where it is looked at and where it is edited.
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { onPinch } from "../pinch";
import { type Box, thickness } from "./layout";
import { EDGES, LARGEST, roomIn, STILL_EDGES } from "./spread";

export interface Camera { z: number; x: number; y: number }
const [NEAREST, FARTHEST] = [2, 0.04];
/** Below this only names can be read, and those are drawn larger. */
const FAR = 0.42;
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export interface CameraWork {
  camera: RefObject<Camera>;
  /** Nothing was moved since all of it was fitted in, so it is fitted again when the window changes size. */
  fitted: RefObject<boolean>;
  put: (next: Camera) => void;
  stop: () => void;
  fit: () => void;
  zoom: (factor: number, x?: number, y?: number) => void;
  glideTo: (box: Box) => void;
}

/** `all` is the room the whole drawing takes, and `onFit` hears that all of it is fitted in. */
export function useCamera(root: RefObject<HTMLDivElement | null>, drawing: RefObject<SVGSVGElement | null>, all: Box, { still, aside, wheelZooms, onFit }: { still?: boolean; aside?: boolean; wheelZooms: boolean; onFit?: () => void }): CameraWork {
  const camera = useRef<Camera>({ z: 1, x: 0, y: 0 });
  const fitted = useRef(true);
  const flight = useRef(0);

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
  everything.current = all;
  const reshape = useRef(onFit);
  reshape.current = onFit;
  const fit = useCallback(() => { stop(); fitted.current = true; frame(everything.current, still ? 1 : LARGEST); reshape.current?.(); }, [frame, still]);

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
  return { camera, fitted, put, stop, fit, zoom, glideTo };
}
