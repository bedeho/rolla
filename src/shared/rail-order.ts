// The order someone gave the Instructionals page's browse rail by dragging: its
// sections, and the entries inside each. What they arranged stays on top in their
// order; everything below it keeps the automatic order (most instructionals first).

/** The rail's movable sections, in their starting order. "Library" stays on top. */
export const RAIL_SECTIONS = ['instructor', 'academy', 'area', 'own'] as const

export interface RailOrder {
  /** Section ids, in the order they were dragged into. */
  sections: string[]
  /** Per list (a section, or one technique area's techniques): the ids kept on top, in order. */
  pinned: Record<string, string[]>
}

export const EMPTY_RAIL_ORDER: RailOrder = { sections: [], pinned: {} }

export const isCustomRailOrder = (order: RailOrder): boolean => order.sections.length > 0 || Object.values(order.pinned).some(list => list.length > 0)

/** The ids as shown: the pinned ones that are listed, in their order, then the rest as given. */
export function arrange(ids: readonly string[], pinned: readonly string[]): string[] {
  const listed = new Set(ids)
  const first = [...new Set(pinned)].filter(id => listed.has(id))
  const taken = new Set(first)
  return [...first, ...ids.filter(id => !taken.has(id))]
}

/**
 * Moves `id` to just before or after `target` in the list as shown, and returns the new
 * pinned ids. Everything down to where it landed becomes pinned, so the entries passed on
 * the way keep the places they were seen in; what is below stays automatic. Pinned ids that
 * are not listed just now (a search hides the entries it leaves no instructionals for) keep
 * their place after the entry they followed.
 */
export function reorder(ids: readonly string[], pinned: readonly string[], id: string, target: string, place: 'before' | 'after'): string[] {
  const list = arrange(ids, pinned)
  const from = list.indexOf(id)
  if (from < 0 || id === target || !list.includes(target)) return [...pinned]
  const moved = list.filter(item => item !== id)
  const to = moved.indexOf(target) + (place === 'after' ? 1 : 0)
  if (to === from) return [...pinned]
  moved.splice(to, 0, id)
  const listed = new Set(ids)
  const pinnedCount = new Set(pinned.filter(item => listed.has(item))).size
  const next = moved.slice(0, Math.max(to + 1, from < pinnedCount ? pinnedCount : pinnedCount + 1))
  let previous: string | null = null
  for (const item of pinned) {
    if (!listed.has(item) && !next.includes(item)) next.splice(previous === null ? 0 : next.indexOf(previous) + 1, 0, item)
    previous = item
  }
  return next
}

/** A saved order, read back: anything that is not one is no order. */
export function parseRailOrder(raw: string | null): RailOrder {
  try {
    const saved = JSON.parse(raw ?? 'null') as { sections?: unknown; pinned?: unknown } | null
    if (!saved || typeof saved !== 'object') return EMPTY_RAIL_ORDER
    const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
    const pinned: Record<string, string[]> = {}
    if (saved.pinned && typeof saved.pinned === 'object')
      for (const [key, value] of Object.entries(saved.pinned)) {
        const list = strings(value)
        if (list.length) pinned[key] = list
      }
    return { sections: strings(saved.sections).filter(id => (RAIL_SECTIONS as readonly string[]).includes(id)), pinned }
  } catch {
    return EMPTY_RAIL_ORDER
  }
}
