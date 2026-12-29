// Keeps arrows readable: Mermaid can lead an arrow out of the side of its state and behind the state
// next to it, so it seems to belong to that one. Such an arrow is led out of the bottom (or the top) instead,
// and across in the clear strip between two rows. ELK's arrows need none of that, only the systems' names out of their way.
import { SYSTEM_ID } from "../../shared/flow-chart";
import { parseDiagramSvg, serializeDiagramSvg, SYSTEM_TAB_AT, systemTab, withLaidOutSvg } from "./mermaid-svg";

export interface RouteBox { left: number; right: number; top: number; bottom: number }

/** How far from a state's corner an arrow may leave or arrive, and how much of a strip it needs. */
const CORNER = 28;
const STRIP = 14;
/** Mermaid stops an arrow's line this far short of the state, for its head. */
const HEAD = 4;

const middle = (box: RouteBox): number => (box.left + box.right) / 2;
const along = (x: number, box: RouteBox): number =>
  box.right - box.left < CORNER * 2 ? middle(box) : Math.min(Math.max(x, box.left + CORNER), box.right - CORNER);

/** The clear strip between two boxes, one above the other, where a line can cross from x1 to x2; null when there is none. */
function clearStrip(upper: RouteBox, lower: RouteBox, x1: number, x2: number, others: RouteBox[]): { top: number; bottom: number } | null {
  const [left, right] = x1 < x2 ? [x1, x2] : [x2, x1];
  let top = upper.bottom;
  let bottom = lower.top;
  for (const box of others) {
    if (box.right <= left || box.left >= right || box.bottom <= upper.bottom - 1 || box.top >= lower.top) continue;
    // Beside the upper box: cross under it. Beside the lower one: cross over that.
    if (box.top < upper.bottom) top = Math.max(top, box.bottom);
    else bottom = Math.min(bottom, box.top);
  }
  return bottom - top < STRIP ? null : { top, bottom };
}

/**
 * A line from the bottom of one box to the top of a lower one, or from the top of one to the bottom
 * of a higher one, that crosses over in clear space; null when there is none. It leaves at x1 and
 * arrives at x2, as nearly in line with each other as the boxes allow unless they are given.
 */
export function routeBetween(from: RouteBox, to: RouteBox, others: RouteBox[], head = 0, x1 = along(middle(to), from), x2 = along(middle(from), to)): string | null {
  const down = to.top >= from.bottom;
  if (!down && from.top < to.bottom) return null;
  const strip = down ? clearStrip(from, to, x1, x2, others) : clearStrip(to, from, x1, x2, others);
  if (!strip) return null;
  const half = (strip.top + strip.bottom) / 2;
  const [start, enter, leave, end] = down ? [from.bottom, strip.top, strip.bottom, to.top - head] : [from.top, strip.bottom, strip.top, to.bottom + head];
  const reaches = leave === (down ? to.top : to.bottom);
  // A piece with no length would leave the arrow's head without a direction, so it is left out.
  return `M${x1},${start}${enter === start ? "" : `L${x1},${enter}`}C${x1},${half} ${x2},${half} ${x2},${reaches ? end : leave}${reaches ? "" : `L${x2},${end}`}`;
}

/** Where a line may leave or enter a box: in line with the other end, or near the middle or a corner. */
const doors = (box: RouteBox, toward: RouteBox): number[] =>
  [...new Set([along(middle(toward), box), middle(box), along(box.left, box), along(box.right, box)])];

/** Leads each arrow that passes behind a state or a label it has nothing to do with around it, where there is room. */
export function clearCrossedArrows(svg: string): string {
  const routes = withLaidOutSvg(svg, new Map<string, string>(), (root) => {
    const found = new Map<string, string>();
    const first = root.querySelector<SVGPathElement>("path.flowchart-link");
    const screen = first?.getScreenCTM()?.inverse();
    if (!screen) return found;
    const boxOf = (element: Element): RouteBox => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      const a = new DOMPoint(left, top).matrixTransform(screen);
      const b = new DOMPoint(right, bottom).matrixTransform(screen);
      return { left: a.x, top: a.y, right: b.x, bottom: b.y };
    };
    const states = [...root.querySelectorAll("g.node")].map((node) => boxOf(node.querySelector(":scope > rect, :scope > .label-container") ?? node));
    const labels = new Map<string, RouteBox>();
    for (const label of root.querySelectorAll("g.edgeLabel [data-id], g.edgeLabel[data-id]")) {
      const words = label.querySelector("p");
      if (words) labels.set(label.getAttribute("data-id") ?? "", boxOf(words));
    }
    const tabs = [...root.querySelectorAll(`g.cluster.${SYSTEM_ID}`)].map((frame) => {
      const { left, top } = boxOf(frame.querySelector(":scope > rect") ?? frame);
      const tab = systemTab(frame.querySelector(".cluster-label")?.textContent?.trim() ?? "", "screen");
      return { left: left + tab.x, top: top + tab.y, right: left + tab.x + tab.width, bottom: top + tab.y + tab.height };
    });
    const boxes = [...states, ...labels.values(), ...tabs];
    const crossings = (path: SVGPathElement, own: Set<RouteBox>): number => {
      const length = path.getTotalLength();
      const crossed = new Set<RouteBox>();
      for (let at = 0; at <= length; at += 3) {
        const { x, y } = path.getPointAtLength(at);
        for (const box of boxes) if (!own.has(box) && x > box.left + 1 && x < box.right - 1 && y > box.top + 1 && y < box.bottom - 1) crossed.add(box);
      }
      return crossed.size;
    };
    const nearest = (point: DOMPoint): RouteBox =>
      states.reduce((best, box) => (distance(point, box) < distance(point, best) ? box : best));
    for (const path of root.querySelectorAll<SVGPathElement>("path.flowchart-link")) {
      const from = nearest(path.getPointAtLength(0));
      const to = nearest(path.getPointAtLength(path.getTotalLength()));
      const label = labels.get(path.getAttribute("data-id") ?? "");
      const own = new Set([from, to, ...(label ? [label] : [])]);
      const before = crossings(path, own);
      if (!before) continue;
      const others = boxes.filter((box) => !own.has(box));
      const trial = path.cloneNode() as SVGPathElement;
      path.after(trial);
      const crossingsOf = (route: string): number => {
        trial.setAttribute("d", route);
        return crossings(trial, own);
      };
      const best = (start: RouteBox, end: RouteBox, head: number): string | null => {
        let found: { route: string; crossed: number } | null = null;
        for (const x1 of doors(start, end))
          for (const x2 of doors(end, start)) {
            const route = routeBetween(start, end, others, head, x1, x2);
            const crossed = route ? crossingsOf(route) : 0;
            if (route && (!found || crossed < found.crossed)) found = { route, crossed };
            if (found?.crossed === 0) return found.route;
          }
        return found?.route ?? null;
      };
      const legs = label ? [best(from, label, 0), best(label, to, HEAD)] : [best(from, to, HEAD)];
      const route = legs.join("");
      if (legs.every((leg) => leg) && crossingsOf(route) < before) found.set(path.id, route);
      trial.remove();
    }
    return found;
  });
  if (!routes.size) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  for (const [id, route] of routes) parsed.document.getElementById(id)?.setAttribute("d", route);
  return serializeDiagramSvg(parsed);
}

/** Room kept between a system's tab and an arrow beside it. */
const TAB_GAP = 8;

/**
 * Where a tab `width` wide goes along a frame's top edge: as near `from` as it can be without an arrow
 * going behind it, or, with no such place before `to`, where the fewest do. `arrows` are the
 * stretches of the edge that arrows cross.
 */
export function clearTabPlace(from: number, to: number, width: number, arrows: Array<[left: number, right: number]>): number {
  const near = TAB_GAP / 2;
  const behind = (x: number) => arrows.filter(([left, right]) => right > x - near && left < x + width + near).length;
  const places = [from, ...arrows.map(([, right]) => right + TAB_GAP).filter((x) => x > from && x + width <= to)].sort((a, b) => a - b);
  return places.reduce((best, x) => (behind(x) < behind(best) ? x : best));
}

/**
 * Notes on the frame of each open system how far along its top edge its tab goes (SYSTEM_TAB_AT), so
 * that the arrows into the system come in beside its name and not behind it. For drawings whose
 * arrows are left where they were laid out.
 */
export function clearSystemTabs(svg: string): string {
  const places = withLaidOutSvg(svg, new Map<string, number>(), (root) => {
    const found = new Map<string, number>();
    const paths = [...root.querySelectorAll<SVGPathElement>("path.flowchart-link")];
    const screen = paths[0]?.getScreenCTM()?.inverse();
    if (!screen) return found;
    const points = paths.map((path) => {
      const length = path.getTotalLength();
      return Array.from({ length: Math.ceil(length / 3) + 1 }, (_, index) => path.getPointAtLength(Math.min(length, index * 3)));
    });
    for (const frame of root.querySelectorAll(`g.cluster.${SYSTEM_ID}`)) {
      const box = (frame.querySelector(":scope > rect") ?? frame).getBoundingClientRect();
      const corner = new DOMPoint(box.left, box.top).matrixTransform(screen);
      const right = new DOMPoint(box.right, box.top).matrixTransform(screen).x;
      const tab = systemTab(frame.querySelector(".cluster-label")?.textContent?.trim() ?? "", "screen");
      const [top, bottom] = [corner.y + tab.y, corner.y + tab.y + tab.height];
      // An arrow can pass the edge more than once: up past one side of the frame, and down into it.
      const arrows = points.flatMap((line) => {
        const passes: Array<[number, number]> = [];
        let passing = false;
        for (const { x, y } of line) {
          const pass = passes.at(-1);
          const was = passing;
          passing = y > top && y < bottom;
          if (!passing) continue;
          if (was && pass) passes[passes.length - 1] = [Math.min(pass[0], x), Math.max(pass[1], x)];
          else passes.push([x, x]);
        }
        return passes;
      });
      const start = corner.x + tab.x;
      const place = clearTabPlace(start, right - tab.x, tab.width, arrows);
      if (place !== start) found.set(frame.id, tab.x + place - start);
    }
    return found;
  });
  if (!places.size) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  for (const [id, x] of places) parsed.document.getElementById(id)?.setAttribute(SYSTEM_TAB_AT, String(Math.round(x)));
  return serializeDiagramSvg(parsed);
}

function distance(point: DOMPoint, box: RouteBox): number {
  return Math.hypot(Math.max(box.left - point.x, 0, point.x - box.right), Math.max(box.top - point.y, 0, point.y - box.bottom));
}
