import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import { closestQuality, isPlaybackQuality } from '../src/shared/playback-quality'
import {
  HARDWARE_ENCODERS, PlaybackQualities, SOFTWARE_ENCODER, encoderFor, firstPacketMs, listsEncoder, parseSourceInfo, playbackOptionsFor, runFfmpeg, surveyEncoders,
  type EncoderSurvey, type RunFfmpeg,
} from '../src/main/playback-quality'
import { playbackArgs, playbackStream, stopPlaybackStreams } from '../src/main/playback-stream'
import { removeTemp } from './helpers/temp'

const videoToolbox = HARDWARE_ENCODERS[0]
const fastMac: EncoderSurvey = { hardware: videoToolbox, hardwareSpeed: 8, softwareSpeed: 1.2 }
const noHardware: EncoderSurvey = { hardware: null, hardwareSpeed: 0, softwareSpeed: 1.2 }

describe('source description', () => {
  it('reads the first moving picture, skipping cover art', () => {
    const description = [
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'lesson.mp4':",
      '  Stream #0:0[0x1](und): Video: mjpeg (Baseline), yuvj420p(pc, bt470bg/unknown/unknown), 600x600, 90k tbr (attached pic)',
      '  Stream #0:1[0x2](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 4500 kb/s, 29.97 fps',
      '  Stream #0:2[0x3](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s',
    ].join('\n')
    expect(parseSourceInfo(description)).toEqual({ codec: 'h264', pixelFormat: 'yuv420p', width: 1920, height: 1080 })
    expect(parseSourceInfo('  Stream #0:0: Video: mpeg2video (Main), yuv420p(tv, top first), 720x576 [SAR 16:15 DAR 4:3], 25 fps')).toMatchObject({ codec: 'mpeg2video', height: 576 })
    expect(parseSourceInfo('  Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv), 3840x2160, 25 fps')).toMatchObject({ codec: 'hevc', pixelFormat: 'yuv420p10le' })
    expect(parseSourceInfo('Invalid data found when processing input')).toBeNull()
  })
})

describe('qualities', () => {
  const h264 = (height: number) => ({ codec: 'h264', pixelFormat: 'yuv420p', width: Math.round((height * 16) / 9), height })

  it('offers 1080p only for big enough files, made by a working hardware encoder', () => {
    expect(playbackOptionsFor(h264(1080), fastMac)).toEqual({
      qualities: ['360p', '480p', '720p', '1080p'], original: true, sourceHeight: 1080,
      encoders: { '360p': 'x264 (software)', '480p': 'x264 (software)', '720p': 'x264 (software)', '1080p': 'Apple VideoToolbox' },
    })
    expect(playbackOptionsFor(h264(720), fastMac).qualities).toEqual(['360p', '480p', '720p'])
    // A 576-line DVD can fill 720p's frame at its own size, but not 1080p's.
    expect(playbackOptionsFor({ codec: 'mpeg2video', pixelFormat: 'yuv420p', width: 720, height: 576 }, fastMac)).toMatchObject({ qualities: ['360p', '480p', '720p'], original: false })
  })

  it('assumes nothing about the machine: no hardware and slow x264 means no 1080p', () => {
    expect(playbackOptionsFor(h264(1080), noHardware).qualities).toEqual(['360p', '480p', '720p'])
    // Fast x264 alone can make 1080p.
    expect(encoderFor('1080p', { hardware: null, hardwareSpeed: 0, softwareSpeed: 3 })).toBe(SOFTWARE_ENCODER)
    // A very slow machine still gets the smallest picture.
    expect(playbackOptionsFor(h264(1080), { hardware: null, hardwareSpeed: 0, softwareSpeed: 0.2 }).qualities).toEqual(['360p'])
    // A hardware encoder too slow for 1080p isn't used for it.
    expect(encoderFor('1080p', { hardware: videoToolbox, hardwareSpeed: 1.1, softwareSpeed: 0.5 })).toBeNull()
    // x264 that didn't run at all: up to 720p as Rolla's own player does, never 1080p.
    expect(playbackOptionsFor(h264(1080), { hardware: null, hardwareSpeed: 0, softwareSpeed: 0 }).qualities).toEqual(['360p', '480p', '720p'])
  })

  it('offers the usual qualities for a file it can not read yet, and only H.264 8-bit as original', () => {
    expect(playbackOptionsFor(null, fastMac)).toMatchObject({ qualities: ['360p', '480p', '720p'], original: false, sourceHeight: null })
    expect(playbackOptionsFor({ codec: 'h264', pixelFormat: 'yuv420p10le', width: 1920, height: 1080 }, fastMac).original).toBe(false)
  })

  it('picks the closest quality at or below the one wanted', () => {
    expect(closestQuality(['360p', '480p', '720p'], '1080p')).toBe('720p')
    expect(closestQuality(['480p', '720p'], '360p')).toBe('480p')
    expect(isPlaybackQuality('original')).toBe(true)
    expect(isPlaybackQuality('4k')).toBe(false)
  })
})

describe('encoder survey', () => {
  it('uses the first listed hardware encoder that works, and times x264', async () => {
    const tried: string[] = []
    const run: RunFfmpeg = async args => {
      if (args.includes('-encoders')) return { ok: true, stdout: ' V....D libx264   libx264 H.264\n V....D h264_nvenc   NVIDIA NVENC\n V....D h264_videotoolbox   VideoToolbox\n', stderr: '', ms: 5 }
      const encoder = args[args.indexOf('-c:v') + 1]
      tried.push(encoder)
      // This ffmpeg lists NVENC, but the machine has no NVIDIA card.
      return encoder === 'h264_nvenc' ? { ok: false, stdout: '', stderr: 'Cannot load libcuda', ms: 50 } : { ok: true, stdout: '', stderr: '', ms: encoder === 'libx264' ? 1000 : 250 }
    }
    expect(await surveyEncoders(run)).toEqual({ hardware: videoToolbox, hardwareSpeed: 8, softwareSpeed: 2 })
    // Encoders are tried in order; videotoolbox comes first and works, so nvenc is never tried.
    expect(tried).toEqual(['h264_videotoolbox', 'libx264'])
  })

  it('reads encoder listings and framecrc output', () => {
    expect(listsEncoder(' V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)', 'h264_videotoolbox')).toBe(true)
    expect(listsEncoder(' V....D libx264    libx264', 'h264_videotoolbox')).toBe(false)
    expect(firstPacketMs('#tb 0: 1/12800\n#media_type 0: video\n0,      62976,      64000,      512,     6111, 0xa4bdc8e7\n')).toBe(5000)
    expect(firstPacketMs('')).toBeNull()
  })
})

describe('streams', () => {
  it('keeps Rolla\'s own player at 720p by x264, and scales a phone quality by its encoder', () => {
    const own = playbackArgs('/v.mp4', 1000)
    expect(own).toContain("scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2")
    expect(own.slice(own.indexOf('-c:v'), own.indexOf('-c:v') + 2)).toEqual(['-c:v', 'libx264'])
    const phone = playbackArgs('/v.mp4', 1000, { kind: 'encode', width: 1920, height: 1080, encoder: videoToolbox.args(5000) })
    expect(phone).toContain("scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2")
    expect(phone).toContain('h264_videotoolbox')
    expect(playbackArgs('/v.mp4', 5000, { kind: 'copy' })).toEqual(expect.arrayContaining(['-ss', '5', '-c:v', 'copy']))
  })

  it('copies a file\'s own video from the keyframe before a position, with sound in step', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'rolla-quality-'))
    try {
      const source = join(directory, 'lesson.mp4')
      // A keyframe every 5 s.
      execFileSync(ffmpegPath!, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '12', '-c:v', 'libx264', '-g', '50', '-c:a', 'aac', source])
      const qualities = new PlaybackQualities(runFfmpeg(ffmpegPath))
      expect(await qualities.keyframeAtOrBefore(source, 7000)).toBe(5000)
      const response = playbackStream(source, 5000, new AbortController().signal, { kind: 'copy' })
      const bytes = Buffer.from(await response.arrayBuffer())
      // Both tracks start at the stream's start and run to the end of the file: 7 s.
      const pcm = execFileSync(ffmpegPath!, ['-v', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { input: bytes })
      expect(pcm.length / 16_000).toBeCloseTo(7, 0)
      const frames = execFileSync(ffmpegPath!, ['-v', 'error', '-i', 'pipe:0', '-map', '0:v', '-f', 'framecrc', '-'], { input: bytes }).toString().split('\n').filter(line => /^0,/.test(line))
      expect(frames.length).toBe(70)
    } finally {
      stopPlaybackStreams()
      removeTemp(directory)
    }
  })
})
