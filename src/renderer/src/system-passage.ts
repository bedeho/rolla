// Moving through a chart that is divided into systems: the camera goes into a system's card and comes
// back out of it, so the way in and out is seen. The bar that says where you are is system-trail.tsx.
import { type ChartSystem, systemPath } from "../../shared/flow-chart";

/** Long enough to follow where the drawing goes; the words over it stay a little longer. */
const TRAVEL_MS = 560;
const TRAVEL = "cubic-bezier(0.32, 0, 0.12, 1)";

export type Direction = "in" | "out";
/** What was on show when a move between two views began. */
export type Passage = { direction: Direction; system: string; from: DOMRect; ghost: SVGSVGElement; place: DOMRect; height: number; drawn: boolean };

/** Whether going from one view to another leads further in, and the system whose card is passed through. */
export function passageBetween(systems: ChartSystem[], here: string | null, next: string | null): { direction: Direction; system: string } | null {
  const [from, to] = [systemPath(systems, here), systemPath(systems, next)];
  if (here === next) return null;
  if (to.length < from.length && to.every((system, index) => system.id === from[index].id)) return { direction: "out", system: from[to.length].id };
  return next ? { direction: "in", system: next } : null;
}

const frameOf = (root: Element, system: string): Element | null => root.querySelector(`[data-rolla-frame="${system}"] > rect`);
const cardOf = (root: Element, system: string): Element | null => root.querySelector(`g.node[data-rolla-system="${system}"] > rect`);

/** Remembers the view being left, before the next one is drawn. */
export function leaveView(root: Element | null, passage: { direction: Direction; system: string }, here: string | null): Passage | null {
  const drawing = root?.querySelector<SVGSVGElement>("svg");
  if (!root || !drawing) return null;
  const { direction, system } = passage;
  const from = direction === "in" ? cardOf(root, system) ?? frameOf(root, system) : frameOf(root, here ?? system);
  const place = drawing.getBoundingClientRect();
  return { direction, system, from: (from ?? drawing).getBoundingClientRect(), ghost: drawing.cloneNode(true) as SVGSVGElement, place, height: root.getBoundingClientRect().height, drawn: false };
}

/**
 * Plays the move into the view just drawn. The card that was pressed grows into the frame of its
 * system, or the frame shrinks back into its card; the old drawing travels along and fades.
 */
export function enterView(passage: Passage, { root, camera, ghosts, stretch }: { root: Element; camera: HTMLElement; ghosts: HTMLElement; stretch: HTMLElement | null }): void {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still) { camera.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }); return; }
  const target = (passage.direction === "in" ? frameOf(root, passage.system) : cardOf(root, passage.system)) ?? root.querySelector("svg");
  if (!target) return;
  const [from, to, home, host] = [passage.from, target.getBoundingClientRect(), camera.getBoundingClientRect(), ghosts.getBoundingClientRect()];
  if (!from.width || !to.width) return;
  // Both drawings are moved so that the card and the frame are always in the same place.
  const between = (a: DOMRect, b: DOMRect, origin: { left: number; top: number }): string => {
    const scale = b.width / a.width;
    const shift = (start: number, end: number, zero: number) => end - zero - scale * (start - zero);
    return `translate(${shift(a.left + a.width / 2, b.left + b.width / 2, origin.left)}px, ${shift(a.top + a.height / 2, b.top + b.height / 2, origin.top)}px) scale(${scale})`;
  };
  const timing = { duration: TRAVEL_MS, easing: TRAVEL };
  camera.style.transformOrigin = "0 0";
  camera.animate([{ transform: between(to, from, home) }, { transform: "none" }], timing);
  camera.animate([{ opacity: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1, offset: 0.6 }, { opacity: 1 }], { duration: TRAVEL_MS });
  const { ghost, place } = passage;
  ghost.style.cssText = `position: absolute; left: ${place.left - host.left}px; top: ${place.top - host.top}px; width: ${place.width}px; height: ${place.height}px; max-width: none; margin: 0; transform-origin: 0 0;`;
  ghosts.replaceChildren(ghost);
  const leaving = ghost.animate([{ transform: "none" }, { transform: between(from, to, place) }], timing);
  ghost.animate([{ opacity: 1 }, { opacity: 0, offset: 0.55 }, { opacity: 0 }], { duration: TRAVEL_MS, fill: "forwards" });
  leaving.onfinish = leaving.oncancel = () => ghost.remove();
  const height = root.getBoundingClientRect().height;
  if (stretch && Math.abs(height - passage.height) > 1) stretch.animate([{ height: `${passage.height}px` }, { height: `${height}px` }], timing);
}
