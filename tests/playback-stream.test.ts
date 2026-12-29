import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { expect, it } from 'vitest'
import { SOFTWARE_ENCODER } from '../src/main/playback-quality'
import { playbackStream, stopPlaybackStreams, type PlaybackVideo } from '../src/main/playback-stream'
import { removeTemp } from './helpers/temp'

it('plays a legacy source from a requested offset without writing a playback copy', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'rolla-playback-'))
  try {
    const source = join(directory, 'lesson.avi')
    execFileSync(ffmpegPath!, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '4', '-c:v', 'mpeg4', '-c:a', 'mp3', source])
    const response = playbackStream(source, 2000, new AbortController().signal)
    const bytes = Buffer.from(await response.arrayBuffer())
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    execFileSync(ffmpegPath!, ['-hide_banner', '-i', 'pipe:0', '-map', '0:v', '-map', '0:a', '-f', 'null', '-'], { input: bytes, stdio: ['pipe', 'ignore', 'pipe'] })
    const pcm = execFileSync(ffmpegPath!, ['-v', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { input: bytes })
    expect(pcm.length / 16_000).toBeCloseTo(2, 0)
    expect(readdirSync(directory)).toEqual(['lesson.avi'])
  } finally {
    stopPlaybackStreams()
    removeTemp(directory)
  }
})

/** When the picture turns white and when the sound starts, after a dark and silent start, as a player plays them. */
function flashAndBeep(stream: Buffer): { flash: number; beep: number } {
  const seen = spawnSync(ffmpegPath!, ['-hide_banner', '-copyts', '-i', 'pipe:0', '-map', '0:v', '-vf', 'blackdetect=d=0.3:pix_th=0.3', '-f', 'null', '-'], { input: stream }).stderr.toString()
  const pcm = execFileSync(ffmpegPath!, ['-v', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { input: stream })
  let sample = 0
  while (sample * 2 + 1 < pcm.length && Math.abs(pcm.readInt16LE(sample * 2)) < 6000) sample++
  return { flash: Number(/black_end:([\d.]+)/.exec(seen)?.[1]), beep: sample / 48_000 }
}

it.each([10, 25, 30])('keeps picture and sound together at %i frames a second', async fps => {
  const directory = mkdtempSync(join(tmpdir(), 'rolla-sync-'))
  try {
    // White and a tone both begin at 3 s. x264 gives the file B-frames, like most instructionals have.
    const source = join(directory, 'lesson.mp4')
    execFileSync(ffmpegPath!, ['-v', 'error', '-f', 'lavfi', '-i', `color=black:size=160x90:rate=${fps},drawbox=c=white:t=fill:enable='gte(t,2.999)'`,
      '-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*gte(t,3)':s=48000", '-t', '5', '-c:v', 'libx264', '-g', String(fps), '-pix_fmt', 'yuv420p', '-c:a', 'aac', source])
    const phone: PlaybackVideo = { kind: 'encode', width: 640, height: 360, encoder: SOFTWARE_ENCODER.args(800) }
    for (const [made, video] of [['for Rolla', undefined], ['for a phone', phone], ['copied', { kind: 'copy' }]] as Array<[string, PlaybackVideo | undefined]>) {
      const bytes = Buffer.from(await playbackStream(source, 2000, new AbortController().signal, video).arrayBuffer())
      const { flash, beep } = flashAndBeep(bytes)
      expect(beep, `${made}: beep`).toBeCloseTo(1, 1)
      expect(Math.abs(flash - beep), `${made}: flash at ${flash} s, beep at ${beep.toFixed(3)} s`).toBeLessThan(1 / fps)
    }
  } finally {
    stopPlaybackStreams()
    removeTemp(directory)
  }
})
