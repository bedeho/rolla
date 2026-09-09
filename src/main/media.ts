import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { spawn } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import type { AppDatabase } from './database'
import type { ProcessingStage, TranscriptSegment, Video } from '../shared/types'

type Progress = (video: Video) => void
const stages: ProcessingStage[] = ['queued','inspecting','extracting_subtitles','extracting_audio','transcribing','indexing','ready']
const run = (args: string[]) => new Promise<void>((resolve, reject) => {
  if (!ffmpegPath) return reject(new Error('FFmpeg runtime is unavailable. Reinstall the app to provision it.'))
  const child = spawn(ffmpegPath, args, { stdio: 'ignore' }); child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited with code ${code}`)))
})
const runThumbnail = (args: string[]) => new Promise<void>((resolve, reject) => {
  if (!ffmpegPath) return reject(new Error('FFmpeg runtime is unavailable. Reinstall the app to provision it.'))
  const child = spawn(ffmpegPath, args, { stdio: 'ignore' })
  const timeout = setTimeout(() => { child.kill(); reject(new Error('Cover image was not available within 30 seconds.')) }, 30_000)
  child.once('error', error => { clearTimeout(timeout); reject(error) })
  child.once('exit', code => { clearTimeout(timeout); if (code === 0) resolve(); else reject(new Error(`FFmpeg exited with code ${code}`)) })
})
export function sourceFingerprint(path: string): string | null { if (!existsSync(path)) return null; const stat = statSync(path); return createHash('sha256').update(`${path}:${stat.size}:${stat.mtimeMs}`).digest('hex') }
export async function createCoverThumbnail(sourcePath: string, instructionalId: string, coversRoot: string): Promise<string | null> {
  const output = join(coversRoot, `${instructionalId}.jpg`)
  if (existsSync(output)) return output
  if (!existsSync(sourcePath) || !ffmpegPath) return null
  mkdirSync(coversRoot, { recursive: true })
  const temporary = join(coversRoot, `${instructionalId}.tmp.jpg`)
  try {
    await runThumbnail(['-y', '-v', 'error', '-i', sourcePath, '-frames:v', '1', '-vf', 'scale=640:-2:force_original_aspect_ratio=decrease', '-q:v', '5', temporary])
    renameSync(temporary, output)
    return output
  } catch {
    rmSync(temporary, { force: true })
    return null
  }
}
export function normalizeSrt(input: string): Omit<TranscriptSegment, 'id'|'videoId'>[] {
  return input.replace(/\r/g, '').split(/\n\n+/).flatMap(block => { const lines = block.split('\n'); const timing = lines.find(line => line.includes('-->')); if (!timing) return []; const [start, end] = timing.split('-->').map(x => toMs(x.trim().split(' ')[0])); const text = lines.filter(line => line !== timing && !/^\d+$/.test(line)).join(' ').replace(/<[^>]+>/g, '').trim(); return text ? [{ startMs: start, endMs: end, text, language: null }] : [] })
}
function toMs(value: string): number { const [h, m, sec] = value.replace(',', '.').split(':'); return (Number(h) * 3600 + Number(m) * 60 + Number(sec)) * 1000 }

export class MediaProcessor {
  private running = false; private queue: string[] = []
  // A citation can be rendered more than once while an answer streams. Share
  // the work so every render does not launch another FFmpeg process for the
  // same frame.
  private frameJobs = new Map<string, Promise<string | null>>()
  constructor(private database: AppDatabase, private assetsRoot: string, private onProgress: Progress) { mkdirSync(assetsRoot, { recursive: true }) }
  enqueue(videoId: string): void { if (!this.queue.includes(videoId)) this.queue.push(videoId); void this.next() }
  async next(): Promise<void> { if (this.running) return; const id = this.queue.shift(); if (!id) return; this.running = true; try { await this.process(id) } finally { this.running = false; void this.next() } }
  private emit(id: string, stage: ProcessingStage, progress: number, error: string | null = null): Video | undefined { this.database.updateVideo(id, { stage, progress, error }); const video = this.database.getVideo(id); if (video) this.onProgress(video); return video }
  async process(id: string): Promise<void> {
    const video = this.database.getVideo(id); if (!video) return
    if (!existsSync(video.sourcePath)) { this.database.updateVideo(id, { availability: 'missing', stage: 'warning', error: 'The original file is no longer available. Relink it to process.' }); const missing = this.database.getVideo(id); if (missing) this.onProgress(missing); return }
    try {
      this.emit(id, 'inspecting', 10); const dir = join(this.assetsRoot, id); mkdirSync(dir, { recursive: true })
      const subtitle = join(dir, 'subtitles.srt'); this.emit(id, 'extracting_subtitles', 25)
      let hasSubtitles = true
      try { await run(['-y', '-i', video.sourcePath, '-map', '0:s:0', subtitle]) } catch { hasSubtitles = false }
      let segments: Omit<TranscriptSegment, 'id'|'videoId'>[] = []
      if (hasSubtitles && existsSync(subtitle)) { segments = normalizeSrt(await readFile(subtitle, 'utf8')); this.database.replaceTranscript(id, 'embedded_subtitles', null, segments) }
      else {
        this.emit(id, 'extracting_audio', 40); const audio = join(dir, 'audio.wav'); await run(['-y', '-i', video.sourcePath, '-vn', '-ac', '1', '-ar', '16000', audio])
        this.emit(id, 'transcribing', 60)
        // The app-owned whisper.cpp runtime writes a timestamped SRT beside its model. The command is deliberately isolated here.
        const whisperRoot = process.env.WHISPER_CPP_ROOT || join(process.cwd(), 'resources', 'whisper'); const binary = process.env.WHISPER_CPP_BIN || join(whisperRoot, 'source', 'main'); const model = join(whisperRoot, 'models', 'ggml-small.bin')
        if (!existsSync(binary) || !existsSync(model)) throw new Error('Local Whisper is not installed. Run npm install, then retry.')
        await new Promise<void>((resolve, reject) => { const child = spawn(binary, ['-m', model, '-f', audio, '-osrt', '-of', join(dir, 'whisper')]); child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Whisper exited with code ${code}`))) })
        segments = normalizeSrt(await readFile(join(dir, 'whisper.srt'), 'utf8')); this.database.replaceTranscript(id, 'local_whisper', null, segments)
        // Keep the compact SRT and database transcript, but discard Whisper's
        // large uncompressed input once that transcript has been persisted.
        rmSync(audio, { force: true })
      }
      this.emit(id, 'indexing', 85)
      this.emit(id, 'ready', 100)
    } catch (error) { this.emit(id, 'warning', 100, error instanceof Error ? error.message : String(error)) }
  }
  async evidence(videoId: string, startMs: number, endMs: number): Promise<string | null> {
    void endMs
    const video = this.database.getVideo(videoId)
    if (!video || !existsSync(video.sourcePath)) return null
    const dir = join(this.assetsRoot, videoId); mkdirSync(dir, { recursive: true })
    const path = join(dir, `frame-${startMs}.jpg`)
    if (existsSync(path)) return path
    const key = `${videoId}:${startMs}`
    const active = this.frameJobs.get(key)
    if (active) return active
    const job = runThumbnail(['-y', '-v', 'error', '-ss', String(startMs / 1000), '-i', video.sourcePath, '-map', '0:v:0', '-an', '-frames:v', '1', '-vf', 'scale=640:-2:force_original_aspect_ratio=decrease', '-q:v', '3', path])
      .then(() => existsSync(path) ? path : null)
      // A bad or temporarily unavailable source must resolve to an unavailable
      // preview rather than leave the renderer waiting on a rejected IPC call.
      .catch(() => null)
      .finally(() => this.frameJobs.delete(key))
    this.frameJobs.set(key, job)
    return job
  }
  async snippet(videoId: string, startMs: number, endMs: number): Promise<string | null> {
    const video = this.database.getVideo(videoId)
    if (!video || !existsSync(video.sourcePath)) return null
    const durationMs = endMs - startMs
    if (startMs < 0 || durationMs <= 0) throw new Error('The requested clip has an invalid time range.')
    const dir = join(this.assetsRoot, videoId); mkdirSync(dir, { recursive: true })
    // Version the name so previously generated stream-copy clips are not reused.
    const path = join(dir, `snippet-v2-${startMs}-${endMs}.mp4`)
    // Citation sources can be MKV files or contain codecs Chromium cannot play.
    // Re-encode a short, seekable MP4 instead of only changing the container.
    if (!existsSync(path)) await run(['-y', '-ss', String(startMs / 1000), '-i', video.sourcePath, '-t', String(durationMs / 1000), '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', path])
    return path
  }
  async statePreview(videoId: string, startMs: number, endMs: number): Promise<string | null> {
    const video = this.database.getVideo(videoId)
    if (!video || !existsSync(video.sourcePath)) return null
    const clipStartMs = Math.max(0, startMs - 900)
    const clipDurationMs = Math.min(5_000, Math.max(2_600, endMs - clipStartMs))
    const dir = join(this.assetsRoot, videoId); mkdirSync(dir, { recursive: true })
    const path = join(dir, `state-preview-v1-${clipStartMs}-${clipDurationMs}.mp4`)
    // Muted, low-frame-rate MP4 is substantially smaller and cheaper to decode
    // than a GIF while remaining playable inside an SVG foreignObject.
    if (!existsSync(path)) await run(['-y', '-ss', String(clipStartMs / 1000), '-i', video.sourcePath, '-t', String(clipDurationMs / 1000), '-map', '0:v:0', '-an', '-vf', 'scale=480:-2:force_original_aspect_ratio=decrease,fps=12', '-c:v', 'libx264', '-crf', '28', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path])
    return path
  }
  static title(path: string): string { return basename(path, extname(path)) }
  static unusedId(): string { return randomUUID() }
  static stageIndex(stage: ProcessingStage): number { return stages.indexOf(stage) }
}
