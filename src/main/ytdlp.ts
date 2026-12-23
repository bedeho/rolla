// Runs the bundled yt-dlp, the program that downloads YouTube videos, and explains its failures.
//
// It is a separate program, as ffmpeg and Whisper are, so a download never holds the app up and a
// crash in it can't take the app down. scripts/lib/ytdlp.mjs puts it in the app; a newer one only
// comes with a newer Rolla (.github/workflows/yt-dlp.yml).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { YouTubeFailureKind } from '../shared/youtube'

/** The bundled program, or the one ROLLA_YTDLP_BIN names. */
export function ytdlpPath(env: NodeJS.ProcessEnv = process.env, bundleDir: string = __dirname, platform: NodeJS.Platform = process.platform): string {
  if (env.ROLLA_YTDLP_BIN) return env.ROLLA_YTDLP_BIN
  const program = platform === 'win32' ? 'yt-dlp.exe' : platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp_linux'
  const packaged = typeof process.resourcesPath === 'string' ? join(process.resourcesPath, 'yt-dlp', program) : null
  if (packaged && existsSync(packaged)) return packaged
  let root = bundleDir
  while (!existsSync(join(root, 'package.json')) && dirname(root) !== root) root = dirname(root)
  return join(root, 'resources', 'yt-dlp', program)
}

/** Its version, from the file its build was unpacked with. */
export function ytdlpVersion(program: string): string | null {
  try { return readFileSync(join(dirname(program), 'version.txt'), 'utf8').trim() || null } catch { return null }
}

export class YtdlpError extends Error {
  constructor(readonly kind: YouTubeFailureKind, message: string, readonly output = '') { super(message) }
}

const MESSAGES = {
  age: 'YouTube only shows this video to people signed in as adults, so Rolla can’t download it.',
  members: 'This video is only for the channel’s members, so Rolla can’t download it.',
  private: 'This video is private.',
  region: 'This video isn’t available in your country.',
  live: 'This is a live stream. It can be added once YouTube has the recording.',
  gone: 'This video isn’t available on YouTube any more.',
  playlist: 'YouTube has no public playlist at that address. It may be private or deleted.',
  offline: 'Rolla can’t reach YouTube. Check your internet connection.',
  limited: 'YouTube is turning downloads from your connection away for now. This usually passes after a while.',
  outdated: 'YouTube changed something that this version of Rolla can’t handle yet. It needs a Rolla update.',
  disk: 'There isn’t enough free space on the disk for the download.',
  files: 'Rolla couldn’t write to its download folder.',
  program: 'Rolla’s YouTube downloader is missing or can’t start. Installing Rolla again puts it back.',
  unknown: 'The download didn’t work.',
}

// In order: the first that matches decides. YouTube wraps rate limits and age checks in the same
// words it uses for missing videos, and yt-dlp asks for a bug report even when the line is down.
// Windows words its connection errors in its own language, so those are known by their numbers.
const RULES: Array<[RegExp, YouTubeFailureKind, keyof typeof MESSAGES]> = [
  [/HTTP Error 429|Too Many Requests|rate-limited|try again later/i, 'limited', 'limited'],
  [/not a bot|unusual traffic|captcha/i, 'limited', 'limited'],
  [/No space left on device|Errno 28|not enough space on the disk|WinError 112|Disk quota exceeded/i, 'disk', 'disk'],
  [/unable to (?:open for writing|create directory|rename file)|Errno (?:1|13|30)\]|Permission denied|Read-only file system|WinError (?:5|32)\]/i, 'files', 'files'],
  [/confirm your age|age-restricted|inappropriate for some users/i, 'unavailable', 'age'],
  [/members[- ]only|Join this channel|available to this channel's members|requires payment/i, 'unavailable', 'members'],
  [/private video|video is private/i, 'unavailable', 'private'],
  [/in your country|geo[- ]?restrict|from your location/i, 'unavailable', 'region'],
  [/live event will begin|Premieres? (?:in|will)|does not pass filter|live stream recording is not available|This live (?:event|stream)/i, 'unavailable', 'live'],
  [/playlist does not exist|playlist type is unviewable|The playlist (?:is|does)|\[youtube:tab\].*HTTP Error 40[04]/i, 'unavailable', 'playlist'],
  [/Video unavailable|video is (?:unavailable|not available|no longer available)|has been removed|account.{0,40}terminated|content isn.t available/i, 'unavailable', 'gone'],
  [/getaddrinfo|Failed to resolve|nodename nor servname|Temporary failure in name resolution|Name or service not known|Unable to connect to proxy|Network is (?:unreachable|down)|No route to host|Connection (?:refused|reset|aborted)|RemoteDisconnected|timed out|Timeout|IncompleteRead|bytes read, .* more expected|NewConnectionError|Failed to establish a new connection|(?:WinError|Errno) (?:1005[0-4]|1006[0145]|1100[1-4])\b|EOF occurred|certificate verify failed|HTTP Error 5\d\d|curl: \((?:6|7|28|35|56)\)/i, 'offline', 'offline'],
  [/HTTP Error 403|Requested format is not available|Only images are available|Unable to extract|Failed to extract|(?:nsig|signature|challenge).{0,40}fail|Could not (?:find|parse)|No video formats found|please report this issue/i, 'outdated', 'outdated'],
]

/** What went wrong, from what yt-dlp printed. */
export function classify(output: string): YtdlpError {
  // The errors decide; warnings along the way only when there is no error.
  const errors = output.split('\n').filter(line => /^ERROR/.test(line)).join('\n') || output
  const rule = RULES.find(([pattern]) => pattern.test(errors))
  return rule ? new YtdlpError(rule[1], MESSAGES[rule[2]], output) : new YtdlpError('unknown', MESSAGES.unknown, output)
}
export const problemOf = (kind: 'offline' | 'outdated' | 'disk' | 'files' | 'program' | 'limited' | 'unknown', output = ''): YtdlpError => new YtdlpError(kind, MESSAGES[kind], output)

export interface VideoInfo {
  id: string
  title: string
  channel: string | null
  durationMs: number | null
  thumbnails: string[]
  chapters: Array<{ title: string; startMs: number }>
  live: boolean
}
export interface PlaylistInfo { id: string; title: string; channel: string | null; thumbnails: string[]; videos: Array<{ id: string; title: string; durationMs: number | null }>; unavailable: number }
export interface Progress { step: 'starting' | 'downloading' | 'finishing'; progress: number | null; bytesPerSecond: number | null }

type Json = Record<string, unknown>
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item): item is Json => Boolean(item) && typeof item === 'object') : [])
const ms = (value: unknown): number | null => (typeof value === 'number' && value > 0 ? Math.round(value * 1000) : null)

/**
 * Cover addresses, best first. A thumbnail's address names the video it shows, and the largest
 * version of that is the video's full cover, which YouTube only has for videos in HD.
 */
export function coverCandidates(info: Json): string[] {
  const listed = list(info.thumbnails).filter(item => text(item.url)).sort((a, b) => Number(b.width ?? 0) - Number(a.width ?? 0)).map(item => String(item.url))
  // Failing that, the video's own id, or a playlist's first video's: covers are at fixed addresses.
  const first = list(info.entries).map(entry => text(entry.id))[0] ?? text(info.id)
  const id = listed.map(url => /\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//.exec(url)?.[1]).find(Boolean) ?? (/^[A-Za-z0-9_-]{11}$/.test(first ?? '') ? first : undefined)
  // A playlist can have a picture of its own, which names no video.
  const own = listed.filter(url => !/\/vi(?:_webp)?\//.test(url))
  return [...new Set([...own, ...(id ? [`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${id}/hq720.jpg`] : []), ...listed.slice(0, 3), ...(id ? [`https://i.ytimg.com/vi/${id}/mqdefault.jpg`] : [])])]
}

export function videoInfo(info: Json): VideoInfo {
  const id = text(info.id)
  if (!id) throw problemOf('outdated', 'The video has no id.')
  return {
    id,
    title: text(info.title) ?? 'YouTube video',
    channel: text(info.channel) ?? text(info.uploader),
    durationMs: ms(info.duration),
    thumbnails: coverCandidates(info),
    chapters: list(info.chapters).flatMap(chapter => (text(chapter.title) && typeof chapter.start_time === 'number' ? [{ title: text(chapter.title)!, startMs: Math.round(chapter.start_time * 1000) }] : [])),
    live: info.live_status === 'is_live' || info.live_status === 'is_upcoming',
  }
}

export function playlistInfo(info: Json): PlaylistInfo {
  const id = text(info.id)
  if (!id || !Array.isArray(info.entries)) throw problemOf('outdated', 'The playlist has no list of videos.')
  const seen = new Set<string>()
  const videos: PlaylistInfo['videos'] = []
  let unavailable = 0
  for (const entry of list(info.entries)) {
    const video = text(entry.id)
    if (!video || seen.has(video)) continue
    seen.add(video)
    // YouTube keeps a place for these, under these names.
    if (/^\[(?:Private|Deleted|Unavailable) video\]$/i.test(text(entry.title) ?? '') || ['private', 'premium_only', 'subscriber_only', 'needs_auth'].includes(String(entry.availability))) { unavailable++; continue }
    videos.push({ id: video, title: text(entry.title) ?? `Video ${videos.length + 1}`, durationMs: ms(entry.duration) })
  }
  return { id, title: text(info.title) ?? 'YouTube playlist', channel: text(info.channel) ?? text(info.uploader), thumbnails: coverCandidates(info), videos, unavailable }
}

export interface YtdlpOptions {
  program: string
  ffmpeg: string | null
  /** Where yt-dlp keeps what it learns about YouTube's player between runs. */
  cacheDir: string
  /** The Node that yt-dlp solves YouTube's player challenges with: Rolla itself, run as Node. */
  node?: string
  /** The page of a video or playlist. Tests point these at a local server. */
  videoUrl?: (id: string) => string
  playlistUrl?: (id: string) => string
  /** No output for this long means a download is stuck. */
  stallMs?: number
}

const PROGRESS = 'rolla-progress'
/** H.264 and AAC, which every part of Rolla plays without converting, up to 1080p; else the best there is. */
const FORMAT = 'bv*[vcodec^=avc1][height<=1080]+ba[acodec^=mp4a]/b[vcodec^=avc1][height<=1080]/bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b'
const OUTPUT_KEPT = 20_000

export class Ytdlp {
  constructor(private options: YtdlpOptions) {}

  get version(): string | null { return ytdlpVersion(this.options.program) }

  async video(id: string, signal: AbortSignal): Promise<VideoInfo> { return videoInfo(await this.json(['--no-playlist', this.videoUrl(id)], signal)) }
  async playlist(id: string, signal: AbortSignal): Promise<PlaylistInfo> { return playlistInfo(await this.json(['--flat-playlist', (this.options.playlistUrl ?? (key => `https://www.youtube.com/playlist?list=${key}`))(id)], signal)) }

  /**
   * Downloads a video into a folder as `video.<ext>`, with `video.info.json` beside it. Run again
   * on the same folder it carries on from the bytes that are there.
   */
  async download(id: string, folder: string, onProgress: (progress: Progress) => void, signal: AbortSignal): Promise<void> {
    if (!this.options.ffmpeg) throw problemOf('program', 'ffmpeg is missing.')
    // A video and its sound are two downloads, joined at the end.
    let part = 0
    const output = await this.run([
      '--newline', '--progress', '--progress-delta', '0.5',
      '--progress-template', `download:${PROGRESS} %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s %(progress.speed)s %(progress.fragment_index)s %(progress.fragment_count)s`,
      '--progress-template', `postprocess:${PROGRESS} finishing`,
      '--format', FORMAT, '--merge-output-format', 'mp4', '--ffmpeg-location', this.options.ffmpeg,
      '--no-playlist', '--match-filters', '!is_live', '--write-info-json', '--no-mtime', '--continue',
      '--paths', folder, '--output', 'video.%(ext)s', this.videoUrl(id),
    ], signal, line => {
      if (!line.startsWith(PROGRESS)) return
      const [, status, done, total, speed, piece, pieces] = line.split(' ')
      if (status === 'finishing') { onProgress({ step: 'finishing', progress: null, bytesPerSecond: null }); return }
      const number = (value: string | undefined) => (Number.isFinite(Number(value)) && value !== '' ? Number(value) : null)
      // A video that comes in pieces has no known size, only a guess that jumps about: the first
      // piece is a tiny header, and yt-dlp takes the rest to be as small. So its pieces are counted.
      const [got, all] = number(pieces) ? [number(piece), number(pieces)] : [number(done), number(total)]
      const share = all ? Math.min(1, (got ?? 0) / all) : null
      // The sound is small next to the picture, so it gets the last tenth.
      onProgress({ step: 'downloading', progress: share === null ? null : part === 0 ? share * 0.9 : 0.9 + share * 0.1, bytesPerSecond: number(speed) })
      if (status === 'finished') part++
    })
    // yt-dlp counts a video it was told to pass over as done.
    if (/does not pass filter/.test(output)) throw classify(output)
  }

  private videoUrl(id: string): string { return (this.options.videoUrl ?? (key => `https://www.youtube.com/watch?v=${key}`))(id) }

  private async json(args: string[], signal: AbortSignal): Promise<Json> {
    const lines: string[] = []
    const output = await this.run(['--dump-single-json', ...args], signal, line => { if (line.startsWith('{')) lines.push(line) })
    try { return JSON.parse(lines[lines.length - 1]) as Json } catch { throw classify(output) }
  }

  /** Runs it to the end; resolves with what it printed, or rejects with what went wrong. */
  private run(args: string[], signal: AbortSignal, onLine: (line: string) => void): Promise<string> {
    signal.throwIfAborted()
    if (!existsSync(this.options.program)) return Promise.reject(problemOf('program', `Not found: ${this.options.program}`))
    // Nothing of the person's own yt-dlp (settings, plugins) or other programs changes what this does.
    const base = [
      '--ignore-config', '--no-plugin-dirs', '--encoding', 'utf-8', '--color', 'never', '--cache-dir', this.options.cacheDir,
      '--no-js-runtimes', '--js-runtimes', `node:${this.options.node ?? process.execPath}`,
      '--socket-timeout', '20', '--retries', '3', '--fragment-retries', '3', '--extractor-retries', '2',
    ]
    return new Promise((resolve, reject) => {
      const child = spawn(this.options.program, [...base, ...args], { env: childEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
      let output = ''
      let stalled = false
      let timer: NodeJS.Timeout | undefined
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; killTree(child) }, this.options.stallMs ?? 180_000) }
      const read = (stream: NodeJS.ReadableStream, heard: (line: string) => void) => {
        let rest = ''
        stream.setEncoding('utf8')
        stream.on('data', (chunk: string) => { alive(); const lines = (rest + chunk).split(/\r?\n/); rest = lines.pop()!; lines.forEach(heard) })
        stream.on('end', () => { if (rest) heard(rest) })
      }
      const keep = (line: string) => { if (!line.startsWith(PROGRESS) && !line.startsWith('{')) output = `${output}${line}\n`.slice(-OUTPUT_KEPT) }
      read(child.stdout, line => { keep(line); onLine(line) })
      read(child.stderr, keep)
      const abort = () => killTree(child)
      signal.addEventListener('abort', abort, { once: true })
      const finish = (settle: () => void) => { clearTimeout(timer); signal.removeEventListener('abort', abort); settle() }
      child.on('error', error => finish(() => reject(problemOf('program', error.message))))
      child.on('close', (code, killedBy) => finish(() => {
        if (signal.aborted) reject(signal.reason)
        else if (stalled) reject(problemOf('offline', `${output}\nNothing arrived for ${Math.round((this.options.stallMs ?? 180_000) / 1000)} seconds.`))
        else if (code === 0) resolve(output)
        // Ended without a word: it could not start (a missing library, or stopped by the system).
        else if (!output.trim()) reject(problemOf('program', `Exited with ${killedBy ?? code}.`))
        else reject(classify(output))
      }))
      alive()
    })
  }
}

/** Rolla's own environment, without what is only meant for Rolla, and with Rolla acting as Node. */
export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:ROLLA_|MAIN_VITE_|SENTRY_|OPENAI_|NODE_|ELECTRON_|PYTHON)/i.test(name))), ELECTRON_RUN_AS_NODE: '1' }
}

/** Ends yt-dlp and what it started (ffmpeg, Node). */
function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') { execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => undefined); return }
  try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
}
