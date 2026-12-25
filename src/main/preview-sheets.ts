// The pictures along a video's timeline (src/shared/timeline-preview.ts): made once, and kept in the
// video's folder under Rolla's data, 25 to a JPEG.
//
// Where a library is kept varies: a fast disk, a USB stick, a network drive, iCloud. So a preview
// never reads the video. The sheets are made while the video is read anyway, as it is added
// (processor-worker.ts adds previewOutput to the pass that extracts the sound). A video added before
// Rolla did that gets its sheets here, when it is watched: a sheet at a time, starting where it is
// being watched, and only while the player has all the video it wants. Nothing is made for a file
// still in the cloud, and no video is read for this alone unless someone opened it.
//
// Only keyframes are decoded, which takes little work. They are usually 2 to 10 seconds apart; each
// picture is the last one before the middle of its 5 seconds.
import { execFile, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { constants, setPriority } from 'node:os'
import { join } from 'node:path'
import { PREVIEW_COLUMNS, PREVIEW_ROWS, PREVIEW_SHEET_MS, PREVIEW_SIDE, PREVIEW_STEP_MS, previewPlace, previewSheets } from '../shared/timeline-preview'
import type { FileState } from './cloud-files'

/** Decodes keyframes only. Goes before the input. */
export const KEYFRAMES_ONLY = ['-skip_frame', 'nokey']
const PATTERN = 'previews-v1-%04d.jpg'
/** Keyframes further apart than this, on average, would show the wrong moment: decode every frame instead. */
const SPARSE_MS = 25_000

export const previewSheetPath = (directory: string, sheet: number): string => join(directory, PATTERN.replace('%04d', String(sheet).padStart(4, '0')))

/** The output that writes `sheets` sheets from `first` on, for an ffmpeg command whose input starts where that sheet does. */
export function previewOutput(directory: string, first: number, sheets: number): string[] {
  // One picture for each step; the last one goes on past the end of the video, so no sheet has gaps.
  // The longest side is PREVIEW_SIDE, in the shape the video is shown in rather than stored in.
  const side = PREVIEW_SIDE
  return ['-map', '0:V:0', '-an', '-sn', '-dn', '-vf', [
    `fps=fps=1/${PREVIEW_STEP_MS / 1000}:start_time=0:eof_action=pass`,
    `scale=w='if(gte(dar,1),${side},trunc(${side}*dar/2)*2)':h='if(gte(dar,1),trunc(${side}/dar/2)*2,${side})'`,
    'setsar=1',
    'tpad=stop=-1:stop_mode=clone',
    `tile=${PREVIEW_COLUMNS}x${PREVIEW_ROWS}`,
  ].join(','), '-frames:v', String(sheets), '-c:v', 'mjpeg', '-q:v', '8',
  // A sheet gets its name once it is whole, so one that is there can be shown.
  '-f', 'image2', '-atomic_writing', '1', '-start_number', String(first), join(directory, PATTERN)]
}

/** ffmpeg's arguments for one sheet of a video. */
export function previewSheetArgs(source: string, directory: string, sheet: number, everyFrame = false): string[] {
  // Without -noaccurate_seek, the keyframe just before the sheet's start would be thrown away.
  const from = sheet ? ['-noaccurate_seek', '-ss', String((sheet * PREVIEW_SHEET_MS) / 1000)] : []
  return ['-y', '-nostdin', '-hide_banner', '-nostats', '-v', 'verbose', '-threads', '2',
    ...(everyFrame ? [] : KEYFRAMES_ONLY), ...from, '-i', source, ...previewOutput(directory, sheet, 1)]
}

/** Whether ffmpeg's report (-v verbose) shows too few keyframes in `spanMs` of video for its pictures to be right. */
export function keyframesTooSparse(report: string, spanMs: number): boolean {
  const decoded = /\(video\):[^\n]*?(\d+) frames decoded/.exec(report)
  return decoded !== null && Number(decoded[1]) < Math.floor(spanMs / SPARSE_MS)
}

/** The sheets a video doesn't have yet, nearest to a moment first, and the one after before the one before. */
export function missingSheets(directory: string, durationMs: number | null, atMs = 0): number[] {
  const near = previewPlace(atMs).sheet
  return Array.from({ length: previewSheets(durationMs) }, (_, sheet) => sheet)
    .filter(sheet => !existsSync(previewSheetPath(directory, sheet)))
    .sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || b - a)
}

export function removePreviewSheets(directory: string, durationMs: number | null): void {
  for (let sheet = 0; sheet < previewSheets(durationMs); sheet++) rmSync(previewSheetPath(directory, sheet), { force: true })
}

export interface PreviewRun { ok: boolean; report: string }
/** Runs ffmpeg out of the way of everything else, until it is done or the signal stops it. */
export function runQuietly(ffmpegPath: string | null): (args: string[], signal: AbortSignal) => Promise<PreviewRun> {
  return (args, signal) => new Promise(resolve => {
    if (!ffmpegPath || signal.aborted) { resolve({ ok: false, report: '' }); return }
    const child: ChildProcess = execFile(ffmpegPath, args, { signal, maxBuffer: 8 * 1024 * 1024 }, (error, _out, report) => resolve({ ok: !error, report }))
    try { if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_LOW) } catch { /* it has already ended, or the system won't have it */ }
  })
}

export interface PreviewMakerOptions {
  assetsRoot: string
  /** A video by any id it has had. */
  video(id: string): { id: string; sourcePath: string; durationMs: number | null } | undefined
  fileState(path: string): Promise<FileState>
  run(args: string[], signal: AbortSignal): Promise<PreviewRun>
  /** Whether a player is waiting for video at this moment (playback-stream.ts). */
  playerWaiting(): boolean
  log?(message: string): void
}

/** How often the player is looked at, and for how long it must want nothing before a sheet is made. */
const LOOK_MS = 250
const SETTLED_LOOKS = 6
/** A player waiting this long while a sheet is being made: the drive can't do both. */
const STARVED_LOOKS = 12
const FIRST_PAUSE_MS = 10_000
const LONGEST_PAUSE_MS = 5 * 60_000
/** Videos opened one after another: the latest few get their sheets. */
const WANTED = 4

/** Makes the sheets of the videos being watched, one at a time. */
export class PreviewMaker {
  private wanted: Array<{ videoId: string; atMs: number }> = []
  private working: Promise<void> | null = null
  private current: { videoId: string; abort: AbortController } | null = null
  private pauseMs = 0
  private stopped = false

  constructor(private readonly options: PreviewMakerOptions) {}

  private directory(videoId: string): string { return join(this.options.assetsRoot, videoId) }

  /** A video is being watched, at a moment: it goes before any other. */
  want(videoId: string, atMs: number): void {
    const id = this.options.video(videoId)?.id
    if (!id || this.stopped) return
    this.wanted = [{ videoId: id, atMs }, ...this.wanted.filter(item => item.videoId !== id)].slice(0, WANTED)
    this.working ??= this.work().catch(error => this.options.log?.(`Timeline pictures stopped: ${String(error)}`)).finally(() => { this.working = null })
  }

  /** A sheet's JPEG, or null when it hasn't been made. */
  async sheet(videoId: string, sheet: number): Promise<Buffer | null> {
    const id = this.options.video(videoId)?.id
    return id ? readFile(previewSheetPath(this.directory(id), sheet)).catch(() => null) : null
  }

  /** Stops work on videos that are being deleted. */
  async forget(videoIds: string[]): Promise<void> {
    this.wanted = this.wanted.filter(item => !videoIds.includes(item.videoId))
    if (this.current && videoIds.includes(this.current.videoId)) { this.current.abort.abort(); await this.settled() }
  }

  stop(): void { this.stopped = true; this.wanted = []; this.current?.abort.abort() }

  /** Once the sheet being made, if any, has been given up or finished. */
  private async settled(): Promise<void> { while (this.current) await wait(20) }

  private async work(): Promise<void> {
    const failed = new Set<string>()
    while (!this.stopped && this.wanted.length) {
      const { videoId, atMs } = this.wanted[0]
      const video = this.options.video(videoId)
      const directory = this.directory(videoId)
      const sheet = video && missingSheets(directory, video.durationMs, atMs).find(item => !failed.has(`${videoId} ${item}`))
      // Looked at before every sheet: the file may have gone back to the cloud, or its drive away.
      if (!video || sheet === undefined || await this.options.fileState(video.sourcePath) !== 'local') {
        this.wanted = this.wanted.filter(item => item.videoId !== videoId)
        continue
      }
      await this.playerSettled()
      // Something else may be watched by now, or this one deleted.
      if (this.stopped || this.wanted[0]?.videoId !== videoId) continue
      const made = await this.make(video, directory, sheet)
      if (made === 'failed') failed.add(`${videoId} ${sheet}`)
      this.pauseMs = made === 'starved' ? Math.min(LONGEST_PAUSE_MS, Math.max(FIRST_PAUSE_MS, this.pauseMs * 2)) : 0
    }
  }

  /** Waits until the player has wanted nothing for a while; longer each time a sheet had to be given up for it. */
  private async playerSettled(): Promise<void> {
    let waited = 0
    for (let quiet = 0; !this.stopped && (quiet < SETTLED_LOOKS || waited < this.pauseMs); waited += LOOK_MS) {
      await wait(LOOK_MS)
      quiet = this.options.playerWaiting() ? 0 : quiet + 1
    }
  }

  private async make(video: { id: string; sourcePath: string; durationMs: number | null }, directory: string, sheet: number): Promise<'made' | 'starved' | 'failed'> {
    const abort = new AbortController()
    this.current = { videoId: video.id, abort }
    let starved = false
    let looks = 0
    const look = setInterval(() => {
      looks = this.options.playerWaiting() ? looks + 1 : 0
      if (looks >= STARVED_LOOKS) { starved = true; abort.abort() }
    }, LOOK_MS)
    try {
      mkdirSync(directory, { recursive: true })
      const spanMs = Math.min(PREVIEW_SHEET_MS, (video.durationMs ?? 0) - sheet * PREVIEW_SHEET_MS)
      let run = await this.options.run(previewSheetArgs(video.sourcePath, directory, sheet), abort.signal)
      if (run.ok && keyframesTooSparse(run.report, spanMs)) {
        rmSync(previewSheetPath(directory, sheet), { force: true })
        run = await this.options.run(previewSheetArgs(video.sourcePath, directory, sheet, true), abort.signal)
      }
      if (run.ok && existsSync(previewSheetPath(directory, sheet))) return 'made'
      return starved ? 'starved' : 'failed'
    } finally {
      clearInterval(look)
      // What an interrupted ffmpeg was writing.
      rmSync(`${previewSheetPath(directory, sheet)}.tmp`, { force: true })
      this.current = null
    }
  }
}

const wait = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })
