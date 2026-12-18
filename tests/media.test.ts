import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { extractAnalysisFrame, normalizeSrt } from '../src/main/media'
import { removeTemp } from './helpers/temp'

describe('normalizeSrt', () => {
  it('clips the final caption to the video and omits cues outside its runtime', () => {
    const captions = '1\n00:00:00,750 --> 00:00:08,000\nUse the grip.\n\n2\n00:00:08,000 --> 00:00:10,000\nAfter the video.'
    expect(normalizeSrt(captions, 1_000)).toEqual([{ startMs: 750, endMs: 1_000, text: 'Use the grip.', language: null }])
  })
  it('preserves timestamped subtitle text and strips markup', () => {
    expect(normalizeSrt('1\n00:00:01,250 --> 00:00:03,500\n<font>Control the wrist</font>\n\n2\n00:00:04,000 --> 00:00:05,000\nThen step over')).toEqual([
      { startMs: 1250, endMs: 3500, text: 'Control the wrist', language: null },
      { startMs: 4000, endMs: 5000, text: 'Then step over', language: null }
    ])
  })
})

describe('extractAnalysisFrame', () => {
  it('decodes the end of a transport stream without a later keyframe', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'rolla-seek-'))
    try {
      const source = join(directory, 'lesson.mp4')
      execFileSync(ffmpegPath!, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=25:duration=12',
        '-c:v', 'libx264', '-g', '250', '-sc_threshold', '0', '-f', 'mpegts', source])
      const frame = await extractAnalysisFrame(source, 11_500)
      expect(frame?.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
    } finally {
      removeTemp(directory)
    }
  })
})
