import { useLayoutEffect, type RefObject } from "react";

/* What the top bar holds changes with the window and with the app's state: open instructional
   tabs, the setup pill, the key or credit badge. Rather than guess widths with breakpoints,
   step it through ever more compact layouts (`data-compact` 0 to `steps`, styled in CSS) until
   nothing overflows it. */
export function useFitTopbar(ref: RefObject<HTMLElement | null>, steps: number): void {
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      let level = 0;
      bar.dataset.compact = "0";
      while (level < steps && bar.scrollWidth > bar.clientWidth) {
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
