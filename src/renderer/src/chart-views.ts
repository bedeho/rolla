// The views of a chart someone came through, each as they left it, so that going back shows it that way
// again: the same system, as large, and in the same place.

/** One view of a chart as it was left. */
export type ChartView = {
  /** The system on show; null for the whole chart. */
  inside: string | null;
  /** Every system was open at once. */
  spread: boolean;
  /** It was the full-screen view. */
  full: boolean;
  /** How the full-screen drawing was zoomed and moved. */
  zoom: number;
  pan: { x: number; y: number };
  /** Where the chart was in the page: its top in what scrolls it, and how far it was scrolled sideways. */
  top: number;
  left: number;
};

/** Where in the history a system was last on show in the view, inline or full-screen, that is open now; -1 if never. */
export function lastSeen(views: ChartView[], inside: string | null, full: boolean): number {
  for (let index = views.length - 1; index >= 0 && views[index].full === full; index--)
    if (views[index].inside === inside && !views[index].spread) return index;
  return -1;
}

/** The history without what was seen full-screen, and without the view full screen was opened from. */
export function beforeFullScreen(views: ChartView[]): ChartView[] {
  const from = views.map((view) => view.full).lastIndexOf(false);
  return views.slice(0, Math.max(0, from));
}
