/**
 * What has been watched of a video: the stretches of it that played, merged, so watching the
 * same minute twice counts once and the share watched is the total length of the stretches.
 */
export type WatchRange = [startMs: number, endMs: number]

// Stretches this close together are joined, so a pause or a skipped second doesn't leave a gap.
const JOIN_GAP_MS = 2000

/** The ranges with one more stretch added, sorted and merged. Stretches shorter than half a second are ignored. */
export function addWatchRange(ranges: WatchRange[], startMs: number, endMs: number): WatchRange[] {
  const from = Math.max(0, Math.round(Math.min(startMs, endMs)))
  const to = Math.round(Math.max(startMs, endMs))
  const all = to - from >= 500 ? [...ranges, [from, to] as WatchRange] : [...ranges]
  all.sort((a, b) => a[0] - b[0])
  const merged: WatchRange[] = []
  for (const [start, end] of all) {
    const last = merged[merged.length - 1]
    if (last && start <= last[1] + JOIN_GAP_MS) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  return merged
}

/** How much of the video the ranges cover, at most its duration when that is known. */
export function watchedTotal(ranges: WatchRange[], durationMs?: number | null): number {
  let total = 0
  for (const [start, end] of ranges) {
    const to = durationMs ? Math.min(end, durationMs) : end
    if (to > start) total += to - start
  }
  return total
}

/** Ranges read back from storage, ignoring anything malformed. */
export function parseWatchRanges(text: string | null | undefined): WatchRange[] {
  try {
    const value: unknown = JSON.parse(text ?? '[]')
    if (!Array.isArray(value)) return []
    return value.filter((item): item is WatchRange => Array.isArray(item) && item.length === 2 && item.every((n) => typeof n === 'number' && Number.isFinite(n)) && item[1] > item[0])
  } catch {
    return []
  }
}

/**
 * The share of an instructional watched, as a whole percent: the watched time of its videos over
 * their total length. Anything watched shows as at least 1%, and only nearly all of it as 100%.
 */
export function watchedPercent(videos: Array<{ id: string; durationMs: number | null }>, watchedMs: Record<string, number>): number {
  let total = 0
  let watched = 0
  for (const video of videos) {
    if (!video.durationMs) continue
    total += video.durationMs
    watched += Math.min(watchedMs[video.id] ?? 0, video.durationMs)
  }
  if (!total || watched <= 0) return 0
  const share = (watched / total) * 100
  // The last seconds of a volume are often credits: 99.5% and up counts as all of it.
  if (share >= 99.5) return 100
  return Math.min(99, Math.max(1, Math.round(share)))
}
