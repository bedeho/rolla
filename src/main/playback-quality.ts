// Which picture qualities this machine can send a phone, and which H.264 encoder makes each.
//
// Machines differ, so nothing here is assumed. The ffmpeg Rolla runs may or may not include a
// hardware encoder (the one Rolla ships has Apple's VideoToolbox on macOS, and NVIDIA NVENC, AMD AMF
// and on Windows Media Foundation elsewhere, each working only with the right GPU and driver; a
// development copy may have others), one it includes may not work on this machine, and processors
// differ in how fast x264 runs. So the first time a phone asks, Rolla encodes two seconds of a 1080p
// test picture with the first hardware encoder its ffmpeg lists that works, and with x264, and offers
// a quality only if something here makes it at least MIN_SPEED times faster than it plays.
//
// Up to 720p, x264 makes the picture when it is fast enough: at these bitrates it looks better than
// most hardware encoders. Above 720p, a working hardware encoder makes it, so the computer stays cool.
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { CONVERTED_QUALITIES, QUALITY_SIZES, closestQuality, type ConvertedQuality, type PlaybackOptions, type PlaybackQuality } from '../shared/playback-quality'
import type { PlaybackVideo } from './playback-stream'

export interface Encoder { name: string; label: string; args(kbps: number): string[] }

/** How much faster than it plays a quality must encode to be offered. */
export const MIN_SPEED = 1.5
const TEST_SECONDS = 2

const capped = (kbps: number) => ['-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.5)}k`, '-bufsize', `${kbps * 2}k`]

export const SOFTWARE_ENCODER: Encoder = {
  name: 'libx264', label: 'x264 (software)',
  args: kbps => ['-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '24', '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-profile:v', 'high', '-pix_fmt', 'yuv420p'],
}

/** Hardware encoders worth trying, in order. Each is tested before use, with these same arguments. */
export const HARDWARE_ENCODERS: Encoder[] = [
  { name: 'h264_videotoolbox', label: 'Apple VideoToolbox', args: kbps => ['-c:v', 'h264_videotoolbox', '-b:v', `${kbps}k`, '-profile:v', 'high', '-realtime', '1', '-allow_sw', '0', '-pix_fmt', 'yuv420p'] },
  { name: 'h264_nvenc', label: 'NVIDIA NVENC', args: kbps => ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', ...capped(kbps), '-profile:v', 'high', '-pix_fmt', 'yuv420p'] },
  { name: 'h264_qsv', label: 'Intel Quick Sync', args: kbps => ['-c:v', 'h264_qsv', '-preset', 'veryfast', ...capped(kbps), '-profile:v', 'high', '-pix_fmt', 'nv12'] },
  { name: 'h264_amf', label: 'AMD AMF', args: kbps => ['-c:v', 'h264_amf', '-quality', 'speed', ...capped(kbps), '-profile:v', 'high', '-pix_fmt', 'nv12'] },
  { name: 'h264_mf', label: 'Windows Media Foundation', args: kbps => ['-c:v', 'h264_mf', '-hw_encoding', '1', '-b:v', `${kbps}k`, '-pix_fmt', 'nv12'] },
]

/** What the encoder test found. Speeds are for 1080p, as multiples of real time; 0 when it failed. */
export interface EncoderSurvey { hardware: Encoder | null; hardwareSpeed: number; softwareSpeed: number }

export interface RunResult { ok: boolean; stdout: string; stderr: string; ms: number }
export type RunFfmpeg = (args: string[], timeoutMs: number) => Promise<RunResult>

export function runFfmpeg(ffmpegPath: string | null): RunFfmpeg {
  return (args, timeoutMs) => new Promise(resolve => {
    if (!ffmpegPath) { resolve({ ok: false, stdout: '', stderr: 'FFmpeg is unavailable.', ms: 0 }); return }
    const started = performance.now()
    execFile(ffmpegPath, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr), ms: performance.now() - started })
    })
  })
}

const testArgs = (encoder: Encoder) => [
  '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', String(TEST_SECONDS),
  ...encoder.args(QUALITY_SIZES['1080p'].videoKbps), '-f', 'null', '-',
]

export function listsEncoder(encoders: string, name: string): boolean {
  return new RegExp(`^\\s*V\\S*\\s+${name}\\s`, 'm').test(encoders)
}

export async function surveyEncoders(run: RunFfmpeg): Promise<EncoderSurvey> {
  const listed = await run(['-hide_banner', '-encoders'], 10_000)
  let hardware: Encoder | null = null
  let hardwareSpeed = 0
  for (const encoder of HARDWARE_ENCODERS) {
    if (!listsEncoder(listed.stdout, encoder.name)) continue
    const result = await run(testArgs(encoder), 20_000)
    if (!result.ok) continue
    hardware = encoder
    hardwareSpeed = (TEST_SECONDS * 1000) / result.ms
    break
  }
  const software = await run(testArgs(SOFTWARE_ENCODER), 30_000)
  return { hardware, hardwareSpeed, softwareSpeed: software.ok ? (TEST_SECONDS * 1000) / software.ms : 0 }
}

/** The encoder for a quality on this machine, or null if nothing here makes it fast enough. */
export function encoderFor(quality: ConvertedQuality, survey: EncoderSurvey): Encoder | null {
  const size = QUALITY_SIZES[quality]
  const share = (size.width * size.height) / (1920 * 1080)
  const hardware = survey.hardware && survey.hardwareSpeed / share >= MIN_SPEED ? survey.hardware : null
  // The x264 test failing to run at all says nothing about speed: up to 720p, Rolla's own player uses x264 anyway.
  const software = survey.softwareSpeed <= 0 || survey.softwareSpeed / share >= MIN_SPEED ? SOFTWARE_ENCODER : null
  if (size.height > 720) return hardware ?? (survey.softwareSpeed > 0 ? software : null)
  return software ?? hardware ?? (quality === '360p' ? SOFTWARE_ENCODER : null)
}

/** The first moving picture in ffmpeg's description of a file. */
export interface SourceInfo { codec: string; pixelFormat: string; width: number; height: number }

export function parseSourceInfo(description: string): SourceInfo | null {
  for (const line of description.split(/\r?\n/)) {
    if (!/^\s*Stream #\d+:\d+.*: Video: /.test(line) || line.includes('(attached pic)')) continue
    const match = /: Video: (\w+)[^,]*, (\w+)(?:\([^)]*\))?, (\d+)x(\d+)/.exec(line)
    if (match) return { codec: match[1], pixelFormat: match[2], width: Number(match[3]), height: Number(match[4]) }
  }
  return null
}

export function playbackOptionsFor(source: SourceInfo | null, survey: EncoderSurvey): PlaybackOptions {
  const qualities: ConvertedQuality[] = []
  const encoders: PlaybackOptions['encoders'] = {}
  let reached = false
  for (const quality of CONVERTED_QUALITIES) {
    const height = QUALITY_SIZES[quality].height
    // Don't offer what the file can't fill: 720p for a 576-line DVD plays it at its own size, 1080p doesn't.
    if (reached || (!source && height > 720)) break
    if (source && height >= source.height) reached = true
    const encoder = encoderFor(quality, survey)
    if (!encoder) continue
    qualities.push(quality)
    encoders[quality] = encoder.label
  }
  return {
    qualities,
    original: !!source && source.codec === 'h264' && /^yuvj?420p$/.test(source.pixelFormat),
    sourceHeight: source?.height ?? null,
    encoders,
  }
}

/** Reads ffmpeg's framecrc output: the first video packet's presentation time, in ms. */
export function firstPacketMs(framecrc: string): number | null {
  const base = /^#tb 0: (\d+)\/(\d+)/m.exec(framecrc)
  const packet = /^0,\s*-?\d+,\s*(-?\d+),/m.exec(framecrc)
  if (!base || !packet) return null
  return Math.max(0, Math.floor((Number(packet[1]) * Number(base[1]) * 1000) / Number(base[2])))
}

/** What a phone can get of each file, and how to make it. One per app; it tests the encoders once. */
export class PlaybackQualities {
  private survey: Promise<EncoderSurvey> | null = null
  private sources = new Map<string, { key: string; info: SourceInfo | null }>()

  constructor(private readonly run: RunFfmpeg) {}

  encoders(): Promise<EncoderSurvey> {
    this.survey ??= surveyEncoders(this.run).then(survey => {
      console.info(`[phone] Encoders: ${survey.hardware ? `${survey.hardware.label} at ${survey.hardwareSpeed.toFixed(1)}×` : 'no hardware encoder'}, x264 at ${survey.softwareSpeed.toFixed(1)}× for 1080p.`)
      return survey
    })
    return this.survey
  }

  private async source(path: string): Promise<SourceInfo | null> {
    const details = await stat(path).catch(() => null)
    if (!details) return null
    const key = `${details.size}:${details.mtimeMs}`
    const known = this.sources.get(path)
    if (known?.key === key) return known.info
    // Without an output, ffmpeg describes the file on stderr and exits with an error.
    const info = parseSourceInfo((await this.run(['-nostdin', '-hide_banner', '-i', path], 15_000)).stderr)
    if (this.sources.size > 500) this.sources.clear()
    this.sources.set(path, { key, info })
    return info
  }

  /** What a phone can ask for. A null path (a file still in the cloud) gets the usual qualities. */
  async options(path: string | null): Promise<PlaybackOptions> {
    return playbackOptionsFor(path ? await this.source(path) : null, await this.encoders())
  }

  /** How to make a stream of `quality`, or the closest this machine and file allow. */
  async video(path: string, quality: PlaybackQuality): Promise<PlaybackVideo & { quality: PlaybackQuality }> {
    const options = await this.options(path)
    if (quality === 'original' && options.original) return { kind: 'copy', quality }
    const converted = closestQuality(options.qualities, quality === 'original' ? '1080p' : quality)
    const survey = await this.encoders()
    const encoder = encoderFor(converted, survey) ?? SOFTWARE_ENCODER
    const size = QUALITY_SIZES[converted]
    return { kind: 'encode', width: size.width, height: size.height, encoder: encoder.args(size.videoKbps), quality: converted }
  }

  /** Where a copied stream asked to start at `ms` can really start: the keyframe at or before it. */
  async keyframeAtOrBefore(path: string, ms: number): Promise<number | null> {
    const result = await this.run(['-nostdin', '-v', 'error', '-copyts', '-start_at_zero', '-ss', String(ms / 1000), '-i', path,
      '-map', '0:V:0', '-c', 'copy', '-frames:v', '1', '-f', 'framecrc', '-'], 20_000)
    return result.ok ? firstPacketMs(result.stdout) : null
  }
}
