// Pinching, however the browser reports it: two fingers on a touch screen or on a trackpad.

export interface Pinch {
  /** The first report since the fingers were put down, or since one was added or lifted. */
  starts: boolean;
  /** How much further apart the fingers are than at the last report. */
  ratio: number;
  /** The middle of the fingers, in the window. */
  x: number;
  y: number;
}

/** Safari's own event for a pinch, which TypeScript doesn't know. */
type GestureEvent = MouseEvent & { scale: number };

/** One notch of a mouse wheel with Ctrl held is reported as a pinch too, and a very large one. */
const LARGEST_STEP = 25;
/** Trackpad pinches come as separate wheel events; after a pause this long it is a new pinch. */
const PAUSE_MS = 250;

/** How much a wheel event with Ctrl held zooms by: browsers send a trackpad's pinch as one. */
export function wheelRatio({ deltaY, deltaMode }: Pick<WheelEvent, "deltaY" | "deltaMode">): number {
  const pixels = deltaMode === 0 ? deltaY : deltaY * 16;
  return Math.exp(-Math.max(-LARGEST_STEP, Math.min(LARGEST_STEP, pixels)) / 100);
}

/** The middle of the first two fingers and how far apart they are; one finger is its own middle. */
export function fingersAt(touches: ArrayLike<Pick<Touch, "clientX" | "clientY">>): { x: number; y: number; apart: number } {
  const a = touches[0];
  const b = touches[1] ?? a;
  return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
}

/** Reports every pinch on the element, instead of the browser zooming the page. Returns how to stop. */
export function onPinch(element: HTMLElement, pinched: (pinch: Pinch) => void): () => void {
  const listening = new AbortController();
  const options = { passive: false, signal: listening.signal };

  let wheel = { at: -Infinity, x: 0, y: 0 };
  element.addEventListener("wheel", (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const [x, y] = [event.clientX, event.clientY];
    const starts = event.timeStamp - wheel.at > PAUSE_MS || x !== wheel.x || y !== wheel.y;
    wheel = { at: event.timeStamp, x, y };
    pinched({ starts, ratio: wheelRatio(event), x, y });
  }, options);

  // Once two fingers have been down, the one left when the other is lifted goes on moving the drawing.
  let fingers: { x: number; y: number; apart: number } | null = null;
  let starts = false;
  let touching = false;
  const fingersChanged = (event: TouchEvent) => {
    touching = event.touches.length > 0;
    if (event.touches.length > 1 || (fingers && touching && event.type !== "touchstart")) {
      fingers = fingersAt(event.touches);
      starts = true;
    } else fingers = null;
  };
  element.addEventListener("touchstart", fingersChanged, options);
  element.addEventListener("touchend", fingersChanged, options);
  element.addEventListener("touchcancel", fingersChanged, options);
  element.addEventListener("touchmove", (event) => {
    if (!fingers) return;
    if (event.cancelable) event.preventDefault();
    const now = fingersAt(event.touches);
    const ratio = fingers.apart && now.apart ? now.apart / fingers.apart : 1;
    fingers = now;
    pinched({ starts, ratio, x: now.x, y: now.y });
    starts = false;
  }, options);

  // Safari on a Mac has events of its own for the trackpad. On an iPhone they come with the touches,
  // which have been answered already.
  let scale = 1;
  const gesture = (event: Event) => {
    event.preventDefault();
    if (touching) return;
    const { type, scale: now, clientX: x, clientY: y } = event as GestureEvent;
    const first = type === "gesturestart";
    pinched({ starts: first, ratio: first ? 1 : now / scale, x, y });
    scale = first ? 1 : now;
  };
  element.addEventListener("gesturestart", gesture, options);
  element.addEventListener("gesturechange", gesture, options);

  return () => listening.abort();
}
