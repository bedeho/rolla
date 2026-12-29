import { useLayoutEffect, type RefObject } from "react";

/* What the top bar holds changes with the window and with the app's state: open instructional
   tabs, the setup pill, the credit meter. Rather than guess widths with breakpoints,
   step it through ever more compact layouts (`data-compact` 0 to `steps`, styled in CSS) until
   nothing overflows it. */

/* Whether the bar's contents reach past the room it leaves for them. On Windows its right padding is
   where the window buttons are drawn, so contents that spill into the padding are covered by them.
   scrollWidth misses that: it grows only once they pass the bar's own edge. */
export function overflowsTopbar(bar: HTMLElement): boolean {
  const edge = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
  // Half a pixel for rounding: contents that fit exactly must not count as too wide.
  return [...bar.children].some((child) => child.getBoundingClientRect().right > edge + 0.5);
}

export function useFitTopbar(ref: RefObject<HTMLElement | null>, steps: number): void {
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      let level = 0;
      bar.dataset.compact = "0";
      while (level < steps && overflowsTopbar(bar)) {
        level += 1;
        bar.dataset.compact = String(level);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    fit();
    // Our own data-compact writes are attribute changes, which neither observer watches.
    const resize = new ResizeObserver(schedule);
    resize.observe(bar);
    const mutations = new MutationObserver(schedule);
    mutations.observe(bar, { childList: true, subtree: true, characterData: true });
    document.fonts?.ready.then(schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [ref, steps]);
}
