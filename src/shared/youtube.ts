// Instructionals from YouTube: a playlist or a single video becomes one instructional. The main
// process looks links up and downloads them (src/main/youtube.ts); the window shows a preview before
// adding, and how each download is going.

export type YouTubeSource = 'playlist' | 'video'

/**
 * Why something didn't work, as far as what to do about it differs:
 *   link         not a link of the kind that was asked for
 *   unavailable  YouTube won't give out this video: private, removed, members-only, blocked here, live
 *   offline      YouTube can't be reached
 *   limited      YouTube is turning requests away for now (rate limits, "confirm you're not a bot")
 *   outdated     YouTube changed and this Rolla's downloader can't follow: needs a Rolla update
 *   disk         no room for the download
 *   files        the download folder can't be written
 *   program      the bundled downloader is missing or doesn't start
 *   unknown      anything else
 */
export type YouTubeFailureKind = 'link' | 'unavailable' | 'offline' | 'limited' | 'outdated' | 'disk' | 'files' | 'program' | 'unknown'
/** `report` holds the technical details, for Rolla's log. Empty when it isn't a bug in Rolla. */
export interface YouTubeFailure { kind: YouTubeFailureKind; message: string; report: string }
/** Failures cross to the window as values, so they keep their kind and report. */
export type YouTubeResult<T> = { ok: true; value: T } | { ok: false; error: YouTubeFailure }

/** What a link leads to, shown before it is added. */
export interface YouTubePreview {
  source: YouTubeSource
  /** The playlist's or video's id on YouTube. */
  sourceId: string
  title: string
  channel: string | null
  /** The cover, on YouTube's image server. */
  thumbnailUrl: string | null
  videos: Array<{ id: string; title: string; durationMs: number | null }>
  /** Videos in the playlist that are private or deleted, so they can't be added. */
  unavailable: number
  durationMs: number
  /** The instructional it is already in the library as. */
  instructionalId: string | null
  /** How many of its videos are on their way to the library. */
  queued: number
  /** How many of its videos are neither in the library nor on their way. */
  missing: number
}

/**
 *   queued       waiting for another download
 *   downloading  a video is being downloaded
 *   waiting      stopped by a problem that passes on its own; tried again at `retryAt`
 *   stopped      stopped by a problem that needs someone, or a Rolla update
 *   finished     nothing left to download, though some videos may have failed
 */
export type YouTubeImportState = 'queued' | 'downloading' | 'waiting' | 'stopped' | 'finished'
export interface YouTubeImport {
  id: string
  instructionalId: string
  source: YouTubeSource
  sourceId: string
  title: string
  state: YouTubeImportState
  total: number
  /** Videos downloaded and in the library. */
  done: number
  current: { title: string; position: number; step: 'starting' | 'downloading' | 'finishing'; progress: number | null; bytesPerSecond: number | null } | null
  /** What has stopped every download, for the states 'waiting' and 'stopped'. */
  problem: YouTubeFailure | null
  /** When it is tried again by itself, in milliseconds since 1970. */
  retryAt: number | null
  /** Videos that could not be downloaded. The rest carry on without them. */
  failed: Array<{ title: string; position: number; problem: YouTubeFailure }>
}

export interface YouTubeApi {
  /** Looks a link up. A newer lookup ends the one before it. */
  preview(source: YouTubeSource, link: string): Promise<YouTubeResult<YouTubePreview>>
  /** Adds what the last preview showed; downloads run in the background. */
  add(source: YouTubeSource, sourceId: string): Promise<YouTubeResult<{ instructionalId: string }>>
  /** Everything still downloading, or with videos that failed. */
  imports(): Promise<YouTubeImport[]>
  /** Tries again now: what stopped the downloads, and this one's failed videos. */
  retry(importId: string): Promise<void>
  /** Stops the rest. Videos already in the library stay. */
  cancel(importId: string): Promise<void>
  /** Forgets the failed videos, and the instructional if it got none at all. */
  dismiss(importId: string): Promise<void>
  onChange(listener: (imports: YouTubeImport[]) => void): () => void
}

const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'])
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const PLAYLIST_ID = /^[A-Za-z0-9_-]{2,64}$/

/** The video and playlist a YouTube link names; null when it isn't one. */
export function parseYouTubeLink(text: string): { videoId: string | null; playlistId: string | null } | null {
  const trimmed = text.trim()
  let url: URL
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const path = url.pathname.split('/').filter(Boolean)
  let video: string | null | undefined
  if (url.hostname === 'youtu.be') video = path[0]
  else if (!HOSTS.has(url.hostname)) return null
  else if (['shorts', 'live', 'embed', 'v'].includes(path[0]) && path[1] !== 'videoseries') video = path[1]
  else video = url.searchParams.get('v')
  const list = url.searchParams.get('list')
  const videoId = video && VIDEO_ID.test(video) ? video : null
  const playlistId = list && PLAYLIST_ID.test(list) ? list : null
  return videoId || playlistId ? { videoId, playlistId } : null
}

/** The id a link gives for the kind of instructional being added, or what is wrong with it. */
export function resolveYouTubeLink(source: YouTubeSource, text: string): { id: string } | { problem: string; other?: YouTubeSource } {
  const link = parseYouTubeLink(text)
  if (!link) return { problem: `That isn’t a link to a YouTube ${source}. On YouTube, open the ${source} and copy its address.` }
  if (source === 'video') return link.videoId ? { id: link.videoId } : { problem: 'That link is a playlist, not a single video.', other: 'playlist' }
  if (!link.playlistId) return { problem: 'That link is a single video, not a playlist.', other: 'video' }
  // YouTube makes mixes up for each viewer, and they never end.
  if (/^(RD|UL)/.test(link.playlistId)) return { problem: 'That is a mix YouTube made for you, which changes all the time. Use a playlist someone made.' }
  if (link.playlistId === 'WL' || link.playlistId === 'LL') return { problem: 'Only you can see your Watch later and Liked videos lists. Use a public or unlisted playlist.' }
  return { id: link.playlistId }
}
