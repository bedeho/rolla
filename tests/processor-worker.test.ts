import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { expect, it, vi } from 'vitest'
import { removeTemp } from './helpers/temp'

type Message = { type: string; stage?: string; message?: string; frames?: Array<{ timestampMs: number; width: number; height: number }> }

it('resumes a failed transcript refresh and indexes a video-only lesson without Whisper', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rolla-transcribe-'))
  const originalPort = Object.getOwnPropertyDescriptor(process, 'parentPort')
  const port = new EventEmitter()
  const source = join(dir, 'source.mp4')
  const videoDir = join(dir, 'assets', 'video')
  const transcript = join(videoDir, 'whisper.srt')
  const pending = join(videoDir, 'whisper-refresh.pending')
  const previous = '1\n00:00:00,000 --> 00:00:00,900\nKeep your grip.\n'
  const replacement = previous.replace('your grip', 'your elbow close')
  const runtime = join(dir, 'runtime')
  const binary = join(runtime, 'whisper')
  const messages: Message[] = []
  let finish: (() => void) | undefined

  Object.defineProperty(process, 'parentPort', { configurable: true, value: Object.assign(port, {
    postMessage(message: Message) {
      messages.push(message)
      if (message.type === 'completed' || message.type === 'failed') finish?.()
    },
  }) })
  const processVideo = async (forceTranscription = false) => {
    messages.length = 0
    const done = new Promise<void>(resolve => { finish = resolve })
    port.emit('message', { data: { type: 'start', jobId: 'job', videoId: 'video', sourcePath: source,
      assetsRoot: join(dir, 'assets'), logPath: join(dir, 'job.log'), instructionalTitle: 'Guard', videoTitle: 'Lesson', forceTranscription } })
    await done
    await new Promise<void>(resolve => setImmediate(resolve))
    for (const name of ['audio.wav', 'audio.part.wav']) expect(existsSync(join(videoDir, name))).toBe(false)
    return messages.map(message => message.stage ?? message.type)
  }
  // Why a run failed, shown when a run expected to complete did not.
  const why = () => messages.filter(message => message.type === 'failed').map(message => message.message).join('; ') || 'no failure reported'

  try {
    mkdirSync(videoDir, { recursive: true })
    writeFileSync(transcript, previous)
    execFileSync(ffmpegPath!, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32',
      '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1', '-c:v', 'libx264', '-c:a', 'aac', source])
    vi.stubEnv('WHISPER_CPP_ROOT', runtime)
    vi.stubEnv('WHISPER_CPP_BIN', binary)
    await import('../src/main/processor-worker')

    const sheet = join(videoDir, 'previews-v1-0000.jpg')
    const cached = await processVideo()
    expect(cached, why()).toContain('completed')
    expect(cached).not.toContain('extracting_audio')
    // Nothing was read through this time, so the timeline's pictures are left until it is watched.
    expect(existsSync(sheet)).toBe(false)
    writeFileSync(join(videoDir, 'storyboard-v1-0.jpg'), 'truncated frame')
    expect(await processVideo(), why()).toContain('completed')
    expect(messages.find(message => message.type === 'visual_frames')?.frames?.[0]).toMatchObject({ width: 640, height: 640 })

    const failed = await processVideo(true)
    expect(failed).toContain('transcribing')
    expect(failed).toContain('failed')
    // They came with the sound, and nothing half written stayed.
    expect(existsSync(sheet)).toBe(true)
    expect(existsSync(`${sheet}.tmp`)).toBe(false)
    expect(readFileSync(transcript, 'utf8')).toBe(previous)
    expect(existsSync(pending)).toBe(true)

    // The stand-in for whisper.cpp is a Node script, which Windows cannot run as a program.
    if (process.platform !== 'win32') {
      mkdirSync(join(runtime, 'models'), { recursive: true })
      writeFileSync(join(runtime, 'models', 'ggml-small.bin'), '')
      writeFileSync(binary, `#!/usr/bin/env node\nconst out=process.argv[process.argv.indexOf('-of')+1];require('node:fs').writeFileSync(out+'.srt',${JSON.stringify(replacement)});\n`, { mode: 0o755 })
      const retried = await processVideo()
      expect(retried).toContain('transcribing')
      expect(retried, why()).toContain('completed')
      expect(readFileSync(transcript, 'utf8')).toBe(replacement)
      expect(existsSync(pending)).toBe(false)
    }

    rmSync(videoDir, { recursive: true })
    execFileSync(ffmpegPath!, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=size=32x32',
      '-t', '3', '-c:v', 'libx264', source])
    const silent = await processVideo(true)
    expect(silent, why()).toContain('completed')
    expect(silent).toContain('visual_frames')
    expect(messages.find(message => message.type === 'visual_frames')?.frames?.[0]).toMatchObject({ width: 640, height: 640 })
    expect(messages.find(message => message.type === 'visual_frames')?.frames?.map(frame => frame.timestampMs)).toEqual([0, 1_500])
    expect(silent).not.toContain('extracting_audio')
    expect(silent).not.toContain('transcript')
    expect(existsSync(pending)).toBe(false)
    expect(existsSync(join(videoDir, 'storyboard-v1-0.jpg'))).toBe(true)
  } finally {
    if (originalPort) Object.defineProperty(process, 'parentPort', originalPort)
    else Reflect.deleteProperty(process, 'parentPort')
    vi.unstubAllEnvs()
    removeTemp(dir)
  }
})

it('takes the sound out even when the pictures for the timeline cannot be made', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rolla-transcribe-'))
  const originalPort = Object.getOwnPropertyDescriptor(process, 'parentPort')
  const port = new EventEmitter()
  const messages: Message[] = []
  const source = join(dir, 'source.mp4')
  const videoDir = join(dir, 'assets', 'video')
  const blocked = join(videoDir, 'previews-v1-0000.jpg.tmp')
  try {
    // A folder where ffmpeg wants to write the first sheet.
    mkdirSync(join(blocked, 'in the way'), { recursive: true })
    execFileSync(ffmpegPath!, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1', '-c:v', 'libx264', '-c:a', 'aac', source])
    vi.stubEnv('WHISPER_CPP_ROOT', join(dir, 'runtime'))
    vi.stubEnv('WHISPER_CPP_BIN', join(dir, 'runtime', 'whisper'))
    vi.resetModules()
    const done = new Promise<void>(resolve => {
      Object.defineProperty(process, 'parentPort', { configurable: true, value: Object.assign(port, { postMessage(message: Message) { messages.push(message); if (message.type === 'completed' || message.type === 'failed') resolve() } }) })
    })
    await import('../src/main/processor-worker')
    port.emit('message', { data: { type: 'start', jobId: 'job', videoId: 'video', sourcePath: source, assetsRoot: join(dir, 'assets'), logPath: join(dir, 'job.log'), instructionalTitle: 'Guard', videoTitle: 'Lesson' } })
    await done
    // It got as far as transcribing, which has no Whisper here.
    expect(messages.map(message => message.stage)).toContain('transcribing')
    expect(messages.find(message => message.type === 'failed')?.message).toContain('WHISPER_MISSING')
    await vi.waitFor(() => expect(readFileSync(join(dir, 'job.log'), 'utf8')).toContain('Continuing without them'))
  } finally {
    if (originalPort) Object.defineProperty(process, 'parentPort', originalPort)
    else Reflect.deleteProperty(process, 'parentPort')
    vi.unstubAllEnvs()
    removeTemp(dir)
  }
})
