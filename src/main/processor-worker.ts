import { existsSync, createWriteStream, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { ffmpegPath } from './ffmpeg'
import { discardWhisperAudio, normalizeSrt, videoInspectionArgs, videoSeekArgs, videoStreamInfo } from './media'
import { KEYFRAMES_ONLY, keyframesTooSparse, missingSheets, previewOutput, removePreviewSheets } from './preview-sheets'
import { previewSheets } from '../shared/timeline-preview'
import type { ProcessingStage } from '../shared/types'
import { selectWhisperPrompt, whisperPromptFingerprint } from '../shared/terminology'
import { whisperMissing, whisperMissingMessage, whisperPaths } from './whisper'

// When the main process sends crash reports, this worker's uncaught errors go to it as well. Loaded
// only then, so the worker (and its tests) start as fast as before otherwise.
if (process.env.ROLLA_CRASH_REPORTS === '1') void import('@sentry/electron/utility').then(sentry => sentry.init())

type Command = { type: 'start'; jobId: string; videoId: string; sourcePath: string; assetsRoot: string; logPath: string; instructionalTitle: string; videoTitle: string; forceTranscription?: boolean } | { type: 'cancel'; jobId: string }
type JobLog = Pick<ReturnType<typeof createWriteStream>, 'write'|'end'>
let active: { jobId: string; child: ChildProcess | null; cancelled: boolean } | null = null
const send = (value: Record<string, unknown>) => process.parentPort?.postMessage(value)
const timeMs = (text: string) => { const m = text.match(/\[(\d\d):(\d\d):(\d\d)[.,](\d+)\s*-->/); return m ? ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(`0.${m[4]}`) * 1000) : null }
const MAX_JOB_LOG_BYTES = 1024 * 1024
// Read the dimensions of our FFmpeg-generated JPEG without launching a
// second decoder or expanding the image to a pixel buffer.
async function storyboardSize(path: string): Promise<{ width: number; height: number } | null> {
  const file = await open(path, 'r').catch(() => null)
  if (!file) return null
  try {
    const header = Buffer.alloc(9)
    const read = async (offset: number, length: number) => (await file.read(header, 0, length, offset)).bytesRead === length
    if (!(await read(0, 2)) || header.readUInt16BE(0) !== 0xffd8) return null
    let offset = 2
    while (await read(offset, header.length)) {
      if (header[0] !== 0xff) break
      const marker = header[1]
      if (marker === 0xff) { offset++; continue }
      if (marker === 0xda || marker === 0xd9) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
      const length = header.readUInt16BE(2)
      if (length < 2) break
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
        const height = header.readUInt16BE(5)
        const width = header.readUInt16BE(7)
        return width && height ? { width, height } : null
      }
      offset += 2 + length
    }
    return null
  } finally {
    await file.close()
  }
}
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
  const pending = { stdout: '', stderr: '' }
  const line = (kind: 'stdout'|'stderr', chunk: Buffer) => {
    const value = chunk.toString()
    if (kind === 'stderr') stderr = (stderr + value).slice(-8_000)
    log.write(value)
    send({ type: kind, jobId, message: value.trim() })
    if (!progress) return
    const lines = (pending[kind] + value).split(/\r\n|[\r\n]/)
    pending[kind] = lines.pop()!.slice(-16_000)
    lines.forEach(progress)
  }
  child.stdout.on('data', (chunk: Buffer) => line('stdout', chunk)); child.stderr.on('data', (chunk: Buffer) => line('stderr', chunk)); child.once('error', reject); child.once('close', code => {
    if (progress) Object.values(pending).filter(Boolean).forEach(progress)
    if (code === 0) return resolve()
    const detail = stderr.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(-3).join(' — ')
    const failureCode = command === ffmpegPath ? 'FFMPEG_FAILED' : 'PROCESS_FAILED'
    reject(new Error(`${failureCode}: Process exited with code ${code}${detail ? `: ${detail}` : ''}`))
  })
})
async function run(command: Extract<Command, { type: 'start' }>): Promise<void> {
  const { jobId, videoId, sourcePath, assetsRoot, logPath } = command
  const dir = join(assetsRoot, videoId)
  mkdirSync(dir, { recursive: true })
  const refreshPending = join(dir, 'whisper-refresh.pending')
  if (command.forceTranscription) writeFileSync(refreshPending, '')
  if (!existsSync(sourcePath)) {
    discardWhisperAudio(dir)
    throw new Error('SOURCE_MISSING: Original video is unavailable.')
  }
  const whisperPrompt = selectWhisperPrompt(command.instructionalTitle, command.videoTitle)
  const log = openJobLog(logPath); const stage = (value: ProcessingStage) => send({ type: 'stage', jobId, stage: value }); const heartbeat = setInterval(() => send({ type: 'heartbeat', jobId }), 5000)
  try {
    const subtitle = join(dir, 'subtitles.srt'); const subtitlePart = join(dir, 'subtitles.part.srt'); const audio = join(dir, 'audio.wav'); const audioPart = join(dir, 'audio.part.wav'); const whisperOut = join(dir, 'whisper.srt'); const whisperBase = join(dir, 'whisper.part'); const whisperPart = `${whisperBase}.srt`
    // Opening a cloud-only original can take longer than the worker stall
    // timeout. The main process shows this wait separately from transcription.
    const sourceStat = statSync(sourcePath)
    if (process.platform === 'darwin' && sourceStat.size > 0 && sourceStat.blocks === 0) {
      stage('waiting_for_source')
      await execute(jobId, ffmpegPath!, ['-nostdin', '-v', 'error', '-i', sourcePath, '-map', '0:V:0', '-frames:v', '1', '-f', 'null', '-'], log)
    }
    stage('inspecting')
    const headers: string[] = []
    await execute(jobId, ffmpegPath!, videoInspectionArgs(sourcePath), log, line => {
      if (/^\s*(Duration:|Stream #)/.test(line)) headers.push(line)
    })
    const { durationMs, hasAudio } = videoStreamInfo(headers.join('\n'))
    send({ type: 'duration', jobId, totalMs: durationMs || null })
    // Taking the sound or the subtitles out reads the whole file, which can take long from a slow drive
    // or a cloud folder. The pictures for its timeline come out of the same reading. They are extra: if
    // that fails, the pass runs again without them, and watching the video makes them (preview-sheets.ts).
    const withPreviews = async (args: string[], progress?: (line: string) => void) => {
      const report = ['-progress', 'pipe:2', '-nostats']
      if (missingSheets(dir, durationMs).length) {
        let decoded = ''
        try {
          await execute(jobId, ffmpegPath!, ['-y', '-v', 'verbose', ...KEYFRAMES_ONLY, ...args, ...previewOutput(dir, 0, previewSheets(durationMs)), ...report], log, line => {
            if (line.includes('frames decoded')) decoded += `${line}\n`
            progress?.(line)
          })
          if (keyframesTooSparse(decoded, durationMs)) removePreviewSheets(dir, durationMs)
          return
        } catch (error) {
          if (active?.cancelled) throw error
          log.write('Timeline pictures failed. Continuing without them.\n')
        }
      }
      await execute(jobId, ffmpegPath!, ['-y', ...args, ...report], log, progress)
    }
    try {
      let subtitleReady = existsSync(subtitle)
      if (!subtitleReady) {
        stage('extracting_subtitles')
        await (headers.some(line => line.includes(': Subtitle:')) ? withPreviews(['-i', sourcePath, '-map', '0:s:0', subtitlePart]) : execute(jobId, ffmpegPath!, ['-y', '-i', sourcePath, '-map', '0:s:0', subtitlePart, '-progress', 'pipe:2', '-nostats'], log))
          .then(() => { renameSync(subtitlePart, subtitle); subtitleReady = true })
          .catch(error => { if (active?.cancelled) throw error })
      }
      if (subtitleReady) {
        send({ type: 'transcript', jobId, origin: 'embedded_subtitles', segments: normalizeSrt(await readFile(subtitle, 'utf8'), durationMs) })
        rmSync(refreshPending, { force: true })
      } else if (hasAudio) {
        // Keep the previous transcript usable until its replacement has finished.
        // A retry after an interrupted refresh must still run Whisper.
        if (!existsSync(whisperOut) || existsSync(refreshPending)) {
          if (!existsSync(audio)) {
            stage('extracting_audio')
            await withPreviews(['-i', sourcePath, '-vn', '-ac', '1', '-ar', '16000', audioPart], line => {
              const out = line.match(/^out_time_ms=(\d+)/)
              if (out && durationMs) {
                // The last sheet of pictures goes on past the end of the video.
                const processedMs = Math.min(durationMs, Number(out[1]) / 1000)
                send({ type: 'progress', jobId, progress: Math.min(.99, processedMs / durationMs), processedMs })
              }
            })
            renameSync(audioPart, audio)
          }
          stage('transcribing')
          const whisper = whisperPaths(); const { binary, model } = whisper
          if (whisperMissing(whisper)) throw new Error(`WHISPER_MISSING: ${whisperMissingMessage(whisper)}`)
          await execute(jobId, binary, ['-m', model, '-f', audio, '-t', '2', '--prompt', whisperPrompt, '-osrt', '-of', whisperBase], log, line => {
            const processedMs = timeMs(line)
            if (processedMs !== null && durationMs) send({ type: 'progress', jobId, progress: Math.min(.99, processedMs / durationMs), processedMs })
          })
          renameSync(whisperPart, whisperOut)
          rmSync(refreshPending, { force: true })
        }
        send({ type: 'transcript', jobId, origin: 'local_whisper', promptFingerprint: whisperPromptFingerprint(whisperPrompt), segments: normalizeSrt(await readFile(whisperOut, 'utf8'), durationMs) })
      } else {
        log.write('No audio stream or subtitles. Indexing video frames.\n')
        rmSync(refreshPending, { force: true })
      }
    } finally {
      discardWhisperAudio(dir)
    }
    stage('indexing')
    // Sparse, local-only storyboard. Frames are generated once during import;
    // callers may later create contact sheets from these derived JPEGs.
    const fingerprint = createHash('sha256').update(`${sourcePath}:${statSync(sourcePath).size}:${statSync(sourcePath).mtimeMs}`).digest('hex')
    const middle = durationMs >= 2_000 && durationMs < 90_000 ? [Math.round(durationMs / 2)] : []
    const frameTimes = [...new Set([0, ...middle, ...Array.from({ length: Math.min(40, Math.floor(durationMs / 45_000)) }, (_, i) => (i + 1) * 45_000)])]
    const frames: Array<{ timestampMs: number; path: string; width: number; height: number; fingerprint: string; version: number; sceneScore: number | null }> = []
    for (const timestampMs of frameTimes) {
      const path = join(dir, `storyboard-v1-${timestampMs}.jpg`)
      let size = await storyboardSize(path)
      if (!size) {
        await execute(jobId, ffmpegPath!, ['-y',...videoSeekArgs(sourcePath, timestampMs, durationMs - timestampMs < 15_000 ? 10_000 : 0),'-frames:v','1','-vf','scale=640:-2','-q:v','4',path], log).catch(error => {
          if (active?.cancelled) throw error
          send({ type: 'stderr', jobId, message: `Storyboard frame skipped: ${error instanceof Error ? error.message : String(error)}` })
        })
        size = await storyboardSize(path)
      }
      if (active?.cancelled) throw new Error('Processing cancelled.')
      if (size) frames.push({ timestampMs, path, ...size, fingerprint, version: 1, sceneScore: null })
    }
    if (!frames.length) throw new Error('NO_VIDEO_FRAMES: No storyboard frame could be decoded.')
    send({ type: 'visual_frames', jobId, frames })
    send({ type: 'completed', jobId, durationMs: durationMs || null })
  } finally { clearInterval(heartbeat); log.end() }
}
process.parentPort?.on('message', event => { const command = event.data as Command
  if (command.type === 'cancel' && active?.jobId === command.jobId) { active.cancelled = true; active.child?.kill('SIGTERM'); setTimeout(() => active?.child?.kill('SIGKILL'), 5000).unref(); return }
  if (command.type === 'start') { active = { jobId: command.jobId, child: null, cancelled: false }; void run(command).catch(error => send({ type: active?.cancelled ? 'cancelled' : 'failed', jobId: command.jobId, message: error instanceof Error ? error.message : String(error) })).finally(() => { active = null }) }
})
