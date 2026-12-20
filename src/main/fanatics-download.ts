// Downloads a BJJ Fanatics instructional into a folder Rolla can import: one MP4 per volume,
// made by joining the volume's chapter clips, plus the cover image. The chapter start times are
// the running total of the clips' real lengths, so they line up with the joined video exactly.
//
// Work happens in a staging folder next to the final one and is moved into place at the end, so
// an interrupted download never looks like a finished instructional. Clips that finished before
// an interruption are kept in the staging folder, and a retry downloads only what is missing.
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statfsSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { clipMp4Url, clipPlaylistUrl, FanaticsError, requestError, type Fetch, type PlannedClip, type PlannedVolume } from './bjjfanatics-api'

export interface DownloadedVolume { path: string; label: string; chapters: Array<{ title: string; startMs: number }> }
export interface DownloadResult { folder: string; volumes: DownloadedVolume[]; coverPath: string | null }
export interface DownloadOptions {
  volumes: PlannedVolume[]
  /** Where the finished instructional goes. Must not exist yet. */
  folder: string
  /** Kept between attempts so a retry resumes. */
  staging: string
  coverUrl: string | null
  ffmpeg: string | null
  fetch: Fetch
  signal: AbortSignal
  onProgress: (progress: number, step: string) => void
}

// 720p MP4s from Bunny run at roughly 4–5 Mbit/s. Clips and joined volumes coexist briefly.
const BYTES_PER_SECOND = 650_000
const SPACE_FACTOR = 2.2

const safeName = (text: string) => text.replace(/[/\\:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled'

function aborted(signal: AbortSignal): void {
  if (signal.aborted) throw new FanaticsError('download', 'The download was cancelled.', { cancelled: 1 })
}

function fileError(error: unknown, what: string): FanaticsError {
  if (error instanceof FanaticsError) return error
  const code = (error as NodeJS.ErrnoException)?.code
  if (code === 'ENOSPC') return new FanaticsError('download', 'Your disk is full. Free up space and try again.', { step: what, code })
  if (code === 'EACCES' || code === 'EPERM') return new FanaticsError('download', 'Rolla isn’t allowed to write its download folder.', { step: what, code })
  return new FanaticsError('download', `The download stopped: ${error instanceof Error ? error.message : String(error)}`, { step: what, code: code ?? null })
}

/** Runs ffmpeg and returns its stderr; rejects with the end of stderr if it fails. */
function ffmpeg(binary: string, args: string[], signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
    let output = ''
    const stop = () => child.kill('SIGKILL')
    signal.addEventListener('abort', stop, { once: true })
    child.stderr.on('data', chunk => { output = `${output}${chunk}`.slice(-20_000) })
    child.once('error', error => { signal.removeEventListener('abort', stop); reject(error) })
    // 'close', not 'exit', so all of stderr has been read.
    child.once('close', code => {
      signal.removeEventListener('abort', stop)
      if (code === 0) resolve(output)
      else reject(new Error(output.trim().split('\n').slice(-3).join(' ') || `ffmpeg exited with ${code}`))
    })
  })
}

/** A media file's length, read from ffmpeg's description of it. */
export function durationFromFfmpeg(output: string): number | null {
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(output)
  return match ? Math.round(((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000) : null
}
function mediaDurationMs(binary: string, path: string): Promise<number | null> {
  // `ffmpeg -i` with no output exits 1 but still describes the input.
  return new Promise(resolve => {
    const child = spawn(binary, ['-hide_banner', '-nostdin', '-i', path], { stdio: ['ignore', 'ignore', 'pipe'] })
    let text = ''
    child.stderr.on('data', chunk => { text = `${text}${chunk}`.slice(-20_000) })
    child.once('error', () => resolve(null))
    child.once('close', () => resolve(durationFromFfmpeg(text)))
  })
}

/** Streams a URL to a file, reporting bytes. Returns false for 403/404 (no such file on the host). */
async function downloadFile(fetch: Fetch, url: string, target: string, signal: AbortSignal, onBytes: (received: number, total: number | null) => void): Promise<boolean> {
  let response: Response
  try { response = await fetch(url, { signal }) } catch (error) { aborted(signal); throw requestError(error, 'download video') }
  if (response.status === 404 || response.status === 403) return false
  if (!response.ok || !response.body) throw new FanaticsError('integration', `The video host answered HTTP ${response.status}`, { request: 'download video', status: response.status })
  const total = Number(response.headers.get('content-length')) || null
  let received = 0
  const partial = `${target}.part`
  const counter = new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) { received += chunk.byteLength; onBytes(received, total); controller.enqueue(chunk) } })
  try {
    await pipeline(Readable.fromWeb(response.body.pipeThrough(counter) as import('node:stream/web').ReadableStream), createWriteStream(partial))
  } catch (error) {
    rmSync(partial, { force: true })
    aborted(signal)
    if ((error as NodeJS.ErrnoException)?.code) throw fileError(error, 'save video')
    throw requestError(error, 'download video')
  }
  if (total && received !== total) { rmSync(partial, { force: true }); throw new FanaticsError('integration', 'A video download ended early', { request: 'download video', expected: total, received }) }
  renameSync(partial, target)
  return true
}

export function estimateBytes(volumes: PlannedVolume[]): number {
  const seconds = volumes.flatMap(volume => volume.clips).reduce((total, clip) => total + (clip.durationMs ?? 10 * 60_000) / 1000, 0)
  return seconds * BYTES_PER_SECOND
}

function checkSpace(parent: string, needed: number): void {
  let free: number
  try { const stats = statfsSync(parent); free = stats.bavail * stats.bsize } catch { return }
  if (free < needed) {
    const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`
    throw new FanaticsError('download', `Not enough disk space: this instructional needs about ${gb(needed)} and ${gb(free)} is free.`, { needed: Math.round(needed), free: Math.round(free) })
  }
}

export async function downloadInstructional(options: DownloadOptions): Promise<DownloadResult> {
  const { volumes, staging, signal } = options
  if (!options.ffmpeg) throw new FanaticsError('download', 'FFmpeg is missing, so Rolla can’t join the videos. Reinstall Rolla and try again.')
  const binary = options.ffmpeg
  const clipsDir = join(staging, '.clips')
  try { mkdirSync(clipsDir, { recursive: true }) } catch (error) { throw fileError(error, 'create folder') }
  checkSpace(staging, estimateBytes(volumes) * SPACE_FACTOR)

  // Progress is weighted by length, so a long chapter counts for more than a short intro.
  const clips = volumes.flatMap(volume => volume.clips)
  const weight = (clip: PlannedClip) => clip.durationMs ?? 5 * 60_000
  const totalWeight = clips.reduce((sum, clip) => sum + weight(clip), 0)
  let doneWeight = 0
  let lastReport = 0
  const report = (fraction: number, step: string, force = false) => {
    const now = Date.now()
    if (!force && now - lastReport < 250) return
    lastReport = now
    // The last 5% is joining the volumes.
    options.onProgress(Math.min(0.95, fraction * 0.95), step)
  }

  const result: DownloadedVolume[] = []
  for (const [volumeIndex, volume] of volumes.entries()) {
    const step = volumes.length > 1 ? `Downloading volume ${volumeIndex + 1} of ${volumes.length}` : 'Downloading'
    const paths: string[] = []
    const lengths: number[] = []
    for (const clip of volume.clips) {
      aborted(signal)
      const target = join(clipsDir, `${clip.id}.mp4`)
      if (!existsSync(target)) {
        report(doneWeight / totalWeight, step, true)
        const got = await downloadFile(options.fetch, clipMp4Url(clip), target, signal, (received, total) => {
          if (total) report((doneWeight + weight(clip) * (received / total)) / totalWeight, step)
        })
        if (!got) {
          // No MP4 rendition: copy the streaming version instead.
          try {
            await ffmpeg(binary, ['-y', '-loglevel', 'error', '-i', clipPlaylistUrl(clip), '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', `${target}.part.mp4`], signal)
            renameSync(`${target}.part.mp4`, target)
          } catch (error) {
            rmSync(`${target}.part.mp4`, { force: true })
            aborted(signal)
            throw new FanaticsError('integration', 'A chapter video could not be downloaded', { request: 'download video stream', error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
          }
        }
      }
      doneWeight += weight(clip)
      report(doneWeight / totalWeight, step)
      paths.push(target)
      lengths.push((await mediaDurationMs(binary, target)) ?? clip.durationMs ?? 0)
    }

    aborted(signal)
    report(doneWeight / totalWeight, volumes.length > 1 ? `Joining volume ${volumeIndex + 1} of ${volumes.length}` : 'Joining chapters', true)
    const output = join(staging, `${volume.label}.mp4`)
    const list = join(clipsDir, `${volumeIndex + 1}.txt`)
    try {
      writeFileSync(list, paths.map(path => `file '${path.replace(/'/g, `'\\''`)}'`).join('\n') + '\n')
      await ffmpeg(binary, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', output], signal)
      let start = 0
      const chapters = volume.clips.map((clip, index) => { const chapter = { title: clip.title, startMs: start }; start += lengths[index]; return chapter })
      result.push({ path: output, label: volume.label, chapters })
    } catch (error) {
      aborted(signal)
      if ((error as NodeJS.ErrnoException)?.code) throw fileError(error, 'join volume')
      // The clips do not join cleanly (different encodings): keep each chapter as its own video.
      rmSync(output, { force: true })
      for (const [index, clip] of volume.clips.entries()) {
        const separate = join(staging, safeName(`${volume.label} - ${String(index + 1).padStart(2, '0')} ${clip.title}`) + '.mp4')
        try { copyFileSync(paths[index], separate) } catch (copyError) { throw fileError(copyError, 'save chapter') }
        result.push({ path: separate, label: volume.label, chapters: [] })
      }
    }
  }

  let coverPath: string | null = null
  if (options.coverUrl) {
    const target = join(staging, 'cover.jpg')
    // A missing cover is not worth failing the download over.
    coverPath = await downloadFile(options.fetch, options.coverUrl, target, signal, () => undefined).then(got => (got ? target : null), () => null)
  }

  aborted(signal)
  try {
    rmSync(clipsDir, { recursive: true, force: true })
    renameSync(staging, options.folder)
  } catch (error) {
    throw fileError(error, 'finish download')
  }
  const moved = (path: string) => join(options.folder, path.slice(staging.length + 1))
  return { folder: options.folder, volumes: result.map(volume => ({ ...volume, path: moved(volume.path) })), coverPath: coverPath && moved(coverPath) }
}

/** A folder name for a product that does not collide with an existing folder. */
export function instructionalFolderName(parent: string, title: string): string {
  const base = safeName(title)
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} (${n})`
    if (!existsSync(join(parent, name))) return join(parent, name)
  }
}
