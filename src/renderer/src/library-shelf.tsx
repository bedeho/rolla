// One category of the Instructionals page: a heading over a single row of cards, which is a
// carousel. The cards beyond the whole ones fade out towards the page's edges, with an arrow on top.
// It scrolls sideways with a trackpad, a sideways wheel or the arrows, never with the ordinary
// wheel, which scrolls the page.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

/** How many screens of cards are drawn at first, and past the one in view as the row scrolls. */
const SCREENS_AHEAD = 2;

export function LibraryShelf({ name, note, action, items, columns, card, wide, plain }: {
  name: string;
  /** A few words beside the name. */
  note?: ReactNode;
  /** The "Show all" button. */
  action?: ReactNode;
  /** Instructional ids. */
  items: string[];
  /** How many cards fit side by side. */
  columns: number;
  card: (id: string) => ReactNode;
  /** The cards to carry on with, each as wide as two others. */
  wide?: boolean;
  /** The class of a list or grid that shows every item under one another instead of a carousel. */
  plain?: string;
}): ReactElement {
  const row = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(0);
  const [ends, setEnds] = useState({ start: true, end: true });
  const shown = Math.max(drawn, columns * (1 + SCREENS_AHEAD));
  const measure = useCallback(() => {
    const element = row.current;
    if (!element) return;
    const start = element.scrollLeft < 2;
    const end = element.scrollLeft + element.clientWidth > element.scrollWidth - 2;
    setEnds((current) => (current.start === start && current.end === end ? current : { start, end }));
    const screen = Math.ceil((element.scrollLeft + element.clientWidth) / Math.max(1, element.clientWidth));
    setDrawn((current) => Math.max(current, columns * (screen + SCREENS_AHEAD)));
  }, [columns]);
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure, items.length, plain]);
  const page = (direction: 1 | -1) => {
    const element = row.current;
    const first = element?.firstElementChild;
    if (!element || !first) return;
    // Whole cards: from the start of one to the start of the next.
    const step = first.getBoundingClientRect().width + (parseFloat(getComputedStyle(element).columnGap) || 0);
    element.scrollBy({ left: direction * step * columns, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return (
    <section className="library-shelf" aria-label={name}>
      <div className="library-shelf-head">
        <h2>{name}</h2>
        {note && <span>{note}</span>}
        {action}
      </div>
      {plain ? (
        <div className={plain}>{items.map(card)}</div>
      ) : (
        <div className={`library-carousel-frame${wide ? " wide-cards" : ""}${ends.start ? " at-start" : ""}${ends.end ? " at-end" : ""}`} style={{ "--carousel-columns": columns } as CSSProperties}>
          <div className="library-carousel" ref={row} onScroll={measure}>
            {items.slice(0, shown).map(card)}
          </div>
          <div className="library-carousel-arrows">
            <button type="button" aria-label={`Back in ${name}`} disabled={ends.start} onClick={() => page(-1)}><ChevronLeft size={22} /></button>
            <button type="button" aria-label={`More in ${name}`} disabled={ends.end} onClick={() => page(1)}><ChevronRight size={22} /></button>
          </div>
        </div>
      )}
    </section>
  );
}
