// Picture qualities a phone can ask the computer running Rolla for. Shared by that computer's side
// (src/main/playback-quality.ts), which makes them, and the phone page (phone/src/app.ts), which
// picks one.

/** Qualities the computer converts the video to, smallest first. */
export const CONVERTED_QUALITIES = ['360p', '480p', '720p', '1080p'] as const
export type ConvertedQuality = (typeof CONVERTED_QUALITIES)[number]
/** "original" sends the video as it is in the file, without converting it. */
export type PlaybackQuality = ConvertedQuality | 'original'

/** The largest picture of each quality, and the video bitrate it is held to. */
export const QUALITY_SIZES: Record<ConvertedQuality, { width: number; height: number; videoKbps: number }> = {
  '360p': { width: 640, height: 360, videoKbps: 700 },
  '480p': { width: 854, height: 480, videoKbps: 1200 },
  '720p': { width: 1280, height: 720, videoKbps: 2500 },
  '1080p': { width: 1920, height: 1080, videoKbps: 5000 },
}
export const AUDIO_KBPS = 96

export function isPlaybackQuality(value: unknown): value is PlaybackQuality {
  return value === 'original' || (CONVERTED_QUALITIES as readonly unknown[]).includes(value)
}

/** What the computer can send of one video. */
export interface PlaybackOptions {
  /** Converted qualities this computer can make of this video, smallest first. */
  qualities: ConvertedQuality[]
  /** True when the file's video can go to the phone as it is (H.264, 8-bit). */
  original: boolean
  /** The file's picture height, when known. */
  sourceHeight: number | null
  /** Which encoder makes each quality, such as "Apple VideoToolbox" or "x264 (software)". */
  encoders: Partial<Record<ConvertedQuality, string>>
}

/** The best of `offered` at or below `wanted`, else the smallest offered. */
export function closestQuality(offered: readonly ConvertedQuality[], wanted: ConvertedQuality): ConvertedQuality {
  const rank = CONVERTED_QUALITIES.indexOf(wanted)
  const below = offered.filter(quality => CONVERTED_QUALITIES.indexOf(quality) <= rank)
  return below[below.length - 1] ?? offered[0] ?? '720p'
}
