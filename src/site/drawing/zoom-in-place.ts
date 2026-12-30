// Zooming a chart where it is on the page, by pinching it (the website). The chart keeps its place and
// its height; what no longer fits is scrolled to inside it, as anything else on the page is.
import { onPinch } from "../../renderer/src/pinch";

/**
 * How large the drawing may be, next to how it was first drawn: never smaller than what shows all of
 * it across, which on a phone is smaller than it starts.
 */
export function zoomInPlaceLimits(drawn: number, room: number, largest: number): { min: number; max: number } {
  return { min: Math.min(1, room / drawn), max: largest };
}

/** Lets the drawing in the box be pinched larger and smaller. Returns how to stop, which puts it back. */
export function zoomInPlace(box: HTMLElement, largest: number): () => void {
  // How it was before the first pinch. The styles for a zoomed chart are in src/site/chart.css.
  let before: { outside: number; drawn: number; min: number; max: number } | null = null;
  let zoom = 1;
  /** The point of the drawing under the fingers, as parts of its width and height: it stays there. */
  let held = { x: 0, y: 0 };

  const putBack = () => {
    before = null;
    zoom = 1;
    delete box.dataset.zoomed;
    box.style.removeProperty("--drawn-width");
    box.style.removeProperty("--drawn-height");
  };

  const stop = onPinch(box, ({ starts, ratio, x, y }) => {
    // Its pictures arrive after it is drawn, and it is another element then.
    const drawing = box.querySelector<SVGSVGElement>(":scope > svg");
    if (!drawing) return;
    if (!before) {
      const drawn = parseFloat(getComputedStyle(drawing).width);
      const { paddingLeft, paddingRight } = getComputedStyle(box);
      if (!drawn) return;
      before = { outside: box.offsetWidth, drawn, ...zoomInPlaceLimits(drawn, box.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight), largest) };
      box.style.setProperty("--drawn-height", `${box.offsetHeight}px`);
    }
    if (starts) {
      const place = drawing.getBoundingClientRect();
      held = { x: (x - place.left) / place.width, y: (y - place.top) / place.height };
    }
    zoom = Math.min(before.max, Math.max(before.min, zoom * ratio));
    box.style.setProperty("--drawn-width", `${before.drawn * zoom}px`);
    box.dataset.zoomed = "";
    const place = drawing.getBoundingClientRect();
    box.scrollLeft += place.left + held.x * place.width - x;
    box.scrollTop += place.top + held.y * place.height - y;
  });

  // Turned on its side, or in a window of another size, the chart is drawn to fit again.
  const resized = new ResizeObserver(() => { if (before && box.offsetWidth !== before.outside) putBack(); });
  resized.observe(box);

  return () => { stop(); resized.disconnect(); putBack(); };
}
