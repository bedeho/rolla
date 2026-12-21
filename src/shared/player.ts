/** The video player's speeds, keyboard map and subtitle lookup, kept apart from React so they can be tested. */

export const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const

/** The next speed up or down the list from `rate`, staying at either end. */
export function stepRate(rate: number, direction: 1 | -1): number {
  const index = PLAYBACK_RATES.findIndex(item => item >= rate - 0.001)
  const here = index < 0 ? PLAYBACK_RATES.length - 1 : index
  const exact = PLAYBACK_RATES[here] !== undefined && Math.abs(PLAYBACK_RATES[here] - rate) < 0.001
  const next = direction === 1 ? (exact ? here + 1 : here) : here - 1
  return PLAYBACK_RATES[Math.max(0, Math.min(PLAYBACK_RATES.length - 1, next))]
}

export const rateLabel = (rate: number): string => `${Number(rate.toFixed(2))}×`

export interface Cue { startMs: number; endMs: number; text: string }

/** The subtitle showing at `ms`: the last cue that has started, while it lasts. `cues` must be sorted by start. */
export function cueAt(cues: Cue[], ms: number): Cue | null {
  let low = 0
  let high = cues.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (cues[middle].startMs <= ms) { found = middle; low = middle + 1 } else high = middle - 1
  }
  // Cues can overlap, so a long one that started earlier may still be showing.
  for (let i = found; i >= 0 && i > found - 4; i--) if (cues[i].endMs >= ms && cues[i].text.trim()) return cues[i]
  return null
}

export type PlayerCommand =
  | { type: 'toggle-play' }
  | { type: 'seek-by'; ms: number }
  | { type: 'seek-to-fraction'; fraction: number }
  | { type: 'seek-to-start' }
  | { type: 'seek-to-end' }
  | { type: 'frame'; direction: 1 | -1 }
  | { type: 'chapter'; direction: 1 | -1 }
  | { type: 'volume-by'; amount: number }
  | { type: 'mute' }
  | { type: 'rate'; direction: 1 | -1 }
  | { type: 'rate-reset' }
  | { type: 'fullscreen' }
  | { type: 'wide' }
  | { type: 'subtitles' }
  | { type: 'picture-in-picture' }
  | { type: 'help' }

export interface KeyPress { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }

/**
 * The player's keyboard shortcuts, as in the common web players. Keys with ⌘, Ctrl or
 * Option are left to the app and the system.
 */
export function playerCommand(press: KeyPress): PlayerCommand | null {
  if (press.metaKey || press.ctrlKey || press.altKey) return null
  const key = press.key.length === 1 ? press.key.toLowerCase() : press.key
  if (/^[0-9]$/.test(key)) return { type: 'seek-to-fraction', fraction: Number(key) / 10 }
  switch (key) {
    case ' ': case 'k': return { type: 'toggle-play' }
    case 'ArrowLeft': return press.shiftKey ? { type: 'chapter', direction: -1 } : { type: 'seek-by', ms: -5000 }
    case 'ArrowRight': return press.shiftKey ? { type: 'chapter', direction: 1 } : { type: 'seek-by', ms: 5000 }
    case 'j': return { type: 'seek-by', ms: -10_000 }
    case 'l': return { type: 'seek-by', ms: 10_000 }
    case 'Home': return { type: 'seek-to-start' }
    case 'End': return { type: 'seek-to-end' }
    case ',': return { type: 'frame', direction: -1 }
    case '.': return { type: 'frame', direction: 1 }
    case '<': return { type: 'rate', direction: -1 }
    case '>': return { type: 'rate', direction: 1 }
    case '=': return { type: 'rate-reset' }
    case 'p': return { type: 'chapter', direction: -1 }
    case 'n': return { type: 'chapter', direction: 1 }
    case 'ArrowUp': return { type: 'volume-by', amount: 0.05 }
    case 'ArrowDown': return { type: 'volume-by', amount: -0.05 }
    case 'm': return { type: 'mute' }
    case 'f': return { type: 'fullscreen' }
    case 't': return { type: 'wide' }
    case 'c': return { type: 'subtitles' }
    case 'i': return { type: 'picture-in-picture' }
    case '?': return { type: 'help' }
    default: return null
  }
}

/** The shortcuts as the help panel lists them. */
export const PLAYER_SHORTCUTS: Array<[keys: string, action: string]> = [
  ['Space / K', 'Play or pause'],
  ['← / →', 'Back or forward 5 seconds'],
  ['J / L', 'Back or forward 10 seconds'],
  ['Shift ← / →  or  P / N', 'Previous or next chapter'],
  [', / .', 'Step one frame (paused)'],
  ['0 – 9', 'Jump to 0% – 90%'],
  ['Home / End', 'Start or end of the video'],
  ['↑ / ↓', 'Volume up or down'],
  ['M', 'Mute'],
  ['< / >', 'Slower or faster'],
  ['=', 'Normal speed'],
  ['C', 'Subtitles on or off'],
  ['F', 'Full screen'],
  ['T', 'Wide mode'],
  ['I', 'Picture in picture'],
  ['⌘-click timeline or chapter', 'Open that moment in a new tab'],
  ['/', 'Filter the chapters'],
  ['?', 'Show these shortcuts'],
]

// ---------- Settings shared by Rolla's window and every phone ----------

export type SubtitleSize = 'small' | 'medium' | 'large'
export const SUBTITLE_SIZES: readonly SubtitleSize[] = ['small', 'medium', 'large']
/** The player's settings that follow the person from Rolla's window to a phone and back. Volume and the like stay with each device. */
export interface PlayerPreferences { rate: number; subtitles: boolean; subtitleSize: SubtitleSize }
export const DEFAULT_PLAYER_PREFERENCES: PlayerPreferences = { rate: 1, subtitles: true, subtitleSize: 'medium' }

const isRate = (value: unknown): value is number => typeof value === 'number' && PLAYBACK_RATES.some(rate => rate === value)
const isSubtitleSize = (value: unknown): value is SubtitleSize => typeof value === 'string' && (SUBTITLE_SIZES as readonly string[]).includes(value)

/** The settings as saved, with anything missing or no longer valid back at its default. */
export function readPlayerPreferences(value: unknown): PlayerPreferences {
  const saved = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    rate: isRate(saved.rate) ? saved.rate : DEFAULT_PLAYER_PREFERENCES.rate,
    subtitles: typeof saved.subtitles === 'boolean' ? saved.subtitles : DEFAULT_PLAYER_PREFERENCES.subtitles,
    subtitleSize: isSubtitleSize(saved.subtitleSize) ? saved.subtitleSize : DEFAULT_PLAYER_PREFERENCES.subtitleSize,
  }
}

/**
 * The settings with a change applied. Changes come from phones as well as Rolla's window, so
 * anything that isn't a setting, or isn't a valid value for one, is refused with the reason
 * rather than saved or quietly dropped.
 */
export function patchPlayerPreferences(current: PlayerPreferences, patch: unknown): PlayerPreferences {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('The player settings must be an object.')
  const next = { ...current }
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue
    if (key === 'rate') {
      if (!isRate(value)) throw new Error(`The speed must be one of ${PLAYBACK_RATES.join(', ')}.`)
      next.rate = value
    } else if (key === 'subtitles') {
      if (typeof value !== 'boolean') throw new Error('Subtitles must be true (on) or false (off).')
      next.subtitles = value
    } else if (key === 'subtitleSize') {
      if (!isSubtitleSize(value)) throw new Error(`The subtitle size must be one of ${SUBTITLE_SIZES.join(', ')}.`)
      next.subtitleSize = value
    } else throw new Error(`Unknown player setting: ${key}`)
  }
  return next
}
