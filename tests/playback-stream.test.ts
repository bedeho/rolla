import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { expect, it } from 'vitest'
import { playbackStream, stopPlaybackStreams } from '../src/main/playback-stream'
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
