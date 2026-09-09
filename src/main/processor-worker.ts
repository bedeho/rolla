import { existsSync, createWriteStream, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import { normalizeSrt } from './media'
import type { ProcessingStage } from '../shared/types'
import { selectWhisperPrompt, whisperPromptFingerprint } from '../shared/terminology'

type Command = { type: 'start'; jobId: string; videoId: string; sourcePath: string; assetsRoot: string; logPath: string; instructionalTitle: string; videoTitle: string; forceTranscription?: boolean } | { type: 'cancel'; jobId: string }
type JobLog = Pick<ReturnType<typeof createWriteStream>, 'write'|'end'>
let active: { jobId: string; child: ChildProcess | null; cancelled: boolean } | null = null
const send = (value: Record<string, unknown>) => process.parentPort?.postMessage(value)
const timeMs = (text: string) => { const m = text.match(/\[(\d\d):(\d\d):(\d\d)[.,](\d+)\s*-->/); return m ? ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(`0.${m[4]}`) * 1000) : null }
const MAX_JOB_LOG_BYTES = 1024 * 1024
function openJobLog(path: string): JobLog {
  const stream = createWriteStream(path, { flags: 'a' })
  let bytes = existsSync(path) ? statSync(path).size : 0
  return {
    write(value: string) { if (bytes >= MAX_JOB_LOG_BYTES) return false; const chunk = Buffer.from(value); const retained = chunk.subarray(0, MAX_JOB_LOG_BYTES - bytes); bytes += retained.length; return stream.write(retained) },
    end() { return stream.end() },
  }
}
const execute = (jobId: string, command: string, args: string[], log: JobLog, progress?: (line: string) => void) => new Promise<void>((resolve, reject) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] }); if (active) active.child = child
  let stderr = ''
  const line = (kind: 'stdout'|'stderr', chunk: Buffer) => { const value = chunk.toString(); if (kind === 'stderr') stderr = `${stderr}${value}`.slice(-8_000); log.write(value); send({ type: kind, jobId, message: value.trim() }); value.split(/\r?\n/).forEach(item => progress?.(item)) }
  child.stdout.on('data', (chunk: Buffer) => line('stdout', chunk)); child.stderr.on('data', (chunk: Buffer) => line('stderr', chunk)); child.once('error', reject); child.once('exit', code => {
    if (code === 0) return resolve()
    const detail = stderr.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(-3).join(' — ')
    const failureCode = command === ffmpegPath ? 'FFMPEG_FAILED' : 'PROCESS_FAILED'
    reject(new Error(`${failureCode}: Process exited with code ${code}${detail ? `: ${detail}` : ''}`))
  })
})
async function run(command: Extract<Command, { type: 'start' }>): Promise<void> {
  const { jobId, videoId, sourcePath, assetsRoot, logPath } = command; if (!existsSync(sourcePath)) throw new Error('SOURCE_MISSING: Original video is unavailable.')
  const whisperPrompt = selectWhisperPrompt(command.instructionalTitle, command.videoTitle)
  const log = openJobLog(logPath); const stage = (value: ProcessingStage) => send({ type: 'stage', jobId, stage: value }); const heartbeat = setInterval(() => send({ type: 'heartbeat', jobId }), 5000)
  try {
    const dir = join(assetsRoot, videoId); mkdirSync(dir, { recursive: true }); const subtitle = join(dir, 'subtitles.srt'); const subtitlePart = join(dir, 'subtitles.part.srt'); const audio = join(dir, 'audio.wav'); const audioPart = join(dir, 'audio.part.wav'); const whisperOut = join(dir, 'whisper.srt'); const whisperBase = join(dir, 'whisper.part'); const whisperPart = `${whisperBase}.srt`
    stage('inspecting'); let durationMs = 0
    await execute(jobId, ffmpegPath!, ['-hide_banner', '-i', sourcePath], log, line => { const m = line.match(/Duration:\s*(\d+):(\d+):(\d+[.,]\d+)/); if (m) durationMs = (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3].replace(',', '.'))) * 1000 }) .catch(() => undefined)
    send({ type: 'duration', jobId, totalMs: durationMs || null })
    let subtitleReady = existsSync(subtitle)
    if (!subtitleReady) { stage('extracting_subtitles'); await execute(jobId, ffmpegPath!, ['-y','-i',sourcePath,'-map','0:s:0',subtitlePart,'-progress','pipe:2','-nostats'], log).then(() => { renameSync(subtitlePart, subtitle); subtitleReady = true }).catch(() => undefined) }
    if (subtitleReady && existsSync(subtitle)) { send({ type: 'transcript', jobId, origin: 'embedded_subtitles', segments: normalizeSrt(await readFile(subtitle, 'utf8')) }); }
    else {
      if (!existsSync(audio)) { stage('extracting_audio'); await execute(jobId, ffmpegPath!, ['-y','-i',sourcePath,'-vn','-ac','1','-ar','16000',audioPart,'-progress','pipe:2','-nostats'], log, line => { const out = line.match(/^out_time_ms=(\d+)/); if (out && durationMs) send({ type: 'progress', jobId, progress: Math.min(.99, Number(out[1]) / 1000 / durationMs), processedMs: Number(out[1]) / 1000 }) }); renameSync(audioPart, audio) }
      if (!existsSync(whisperOut) || command.forceTranscription) { if (command.forceTranscription) rmSync(whisperOut, { force: true }); stage('transcribing'); const root = process.env.WHISPER_CPP_ROOT || join(process.cwd(), 'resources', 'whisper'); const binary = process.env.WHISPER_CPP_BIN || join(root, 'source', 'main'); const model = join(root, 'models', 'ggml-small.bin'); if (!existsSync(binary) || !existsSync(model)) throw new Error('WHISPER_MISSING: Run npm install to provision local Whisper.'); await execute(jobId, binary, ['-m',model,'-f',audio,'-t','2','--prompt',whisperPrompt,'-osrt','-of',whisperBase], log, line => { const processedMs = timeMs(line); if (processedMs !== null && durationMs) send({ type: 'progress', jobId, progress: Math.min(.99, processedMs / durationMs), processedMs }) }); renameSync(whisperPart, whisperOut) }
      send({ type: 'transcript', jobId, origin: 'local_whisper', promptFingerprint: whisperPromptFingerprint(whisperPrompt), segments: normalizeSrt(await readFile(whisperOut, 'utf8')) })
      // The transcript is now persisted by the main process and the SRT remains
      // available for a later reindex. The uncompressed WAV is only Whisper input.
      rmSync(audio, { force: true })
      rmSync(audioPart, { force: true })
    }
    stage('indexing')
    // Sparse, local-only storyboard. Frames are generated once during import;
    // callers may later create contact sheets from these derived JPEGs.
    const fingerprint = createHash('sha256').update(`${sourcePath}:${statSync(sourcePath).size}:${statSync(sourcePath).mtimeMs}`).digest('hex')
    const frameTimes = [...new Set([0, ...Array.from({ length: Math.min(40, Math.floor(durationMs / 45_000)) }, (_, i) => (i + 1) * 45_000)])]
    const frames: Array<{ timestampMs: number; path: string; width: number; height: number; fingerprint: string; version: number; sceneScore: number | null }> = []
    for (const timestampMs of frameTimes) {
      const path = join(dir, `storyboard-v1-${timestampMs}.jpg`)
      if (!existsSync(path)) await execute(jobId, ffmpegPath!, ['-y','-ss',String(timestampMs / 1000),'-i',sourcePath,'-frames:v','1','-vf','scale=640:-2','-q:v','4',path], log).catch(error => { send({ type: 'stderr', jobId, message: `Storyboard frame skipped: ${error instanceof Error ? error.message : String(error)}` }) })
      if (existsSync(path)) frames.push({ timestampMs, path, width: 640, height: 360, fingerprint, version: 1, sceneScore: null })
    }
    send({ type: 'visual_frames', jobId, frames })
    send({ type: 'completed', jobId, durationMs: durationMs || null })
  } finally { clearInterval(heartbeat); log.end() }
}
process.parentPort?.on('message', event => { const command = event.data as Command
  if (command.type === 'cancel' && active?.jobId === command.jobId) { active.cancelled = true; active.child?.kill('SIGTERM'); setTimeout(() => active?.child?.kill('SIGKILL'), 5000).unref(); return }
  if (command.type === 'start') { active = { jobId: command.jobId, child: null, cancelled: false }; void run(command).catch(error => send({ type: active?.cancelled ? 'cancelled' : 'failed', jobId: command.jobId, message: error instanceof Error ? error.message : String(error) })).finally(() => { active = null }) }
})
