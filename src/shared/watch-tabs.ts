/**
 * Tabs as an ordered list of ids plus the one in front: the instructional tabs
 * in the top bar, and the part tabs inside each instructional.
 */
export type TabState<T extends string = string> = { tabs: T[]; active: T | null };

/** Bring `id` to the front, adding it after the others if it isn't open yet. */
export function openTab<T extends string>(state: TabState<T>, id: T): TabState<T> {
  return { tabs: state.tabs.includes(id) ? state.tabs : [...state.tabs, id], active: id };
}

/**
 * Close `id`. Closing the tab in front moves to its right-hand neighbour, or
 * the left one when it was last; closing any other tab leaves the front alone.
 */
export function closeTab<T extends string>(state: TabState<T>, id: T): TabState<T> {
  const index = state.tabs.indexOf(id);
  if (index < 0) return state;
  const tabs = state.tabs.filter((tab) => tab !== id);
  if (state.active !== id) return { tabs, active: state.active };
  return { tabs, active: tabs[index] ?? tabs[index - 1] ?? null };
}

/** Drop tabs whose subject is gone, such as a deleted instructional. */
export function keepTabs<T extends string>(state: TabState<T>, exists: (id: T) => boolean): TabState<T> {
  if (state.tabs.every(exists)) return state;
  let next = state;
  for (const id of state.tabs) if (!exists(id)) next = closeTab(next, id);
  return next;
}

/** The tab `step` places along from the one in front, wrapping at the ends. */
export function cycleTab<T extends string>(state: TabState<T>, step: 1 | -1): T | null {
  if (!state.tabs.length) return null;
  const index = state.active === null ? -1 : state.tabs.indexOf(state.active);
  if (index < 0) return step === 1 ? state.tabs[0] : state.tabs[state.tabs.length - 1];
  return state.tabs[(index + step + state.tabs.length) % state.tabs.length];
}
