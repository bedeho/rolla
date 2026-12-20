import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ffmpegPath } from '../src/main/ffmpeg'
import { inspectMediaFile } from '../src/main/library-import'
import { createSampleInstructional, SAMPLE_INSTRUCTIONAL_TITLE, sampleIsComplete, speechCommand } from '../src/main/sample-library'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })

describe('sample instructional', () => {
  it('writes a cover and two playable videos, leaving no staging folder behind', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'rolla-sample-')); temporary.push(parent)
    expect(sampleIsComplete(parent)).toBe(false)
    const lessons: string[] = []
    const folder = await createSampleInstructional(parent, { ffmpeg: ffmpegPath!, speak: false, onLesson: (file, transcript) => lessons.push(`${file}: ${transcript}`) })

    expect(folder).toBe(join(parent, SAMPLE_INSTRUCTIONAL_TITLE))
    expect(readdirSync(parent)).toEqual([SAMPLE_INSTRUCTIONAL_TITLE])
    expect(readdirSync(folder).sort()).toEqual(['01 Hip bump sweep.mp4', '02 Kimura from closed guard.mp4', 'cover.jpg'])
    expect(lessons).toEqual(['01 Hip bump sweep.mp4: subtitles', '02 Kimura from closed guard.mp4: subtitles'])
    expect(sampleIsComplete(parent)).toBe(true)
    for (const file of ['01 Hip bump sweep.mp4', '02 Kimura from closed guard.mp4']) {
      expect(await inspectMediaFile(join(folder, file))).toBe('video')
    }
  }, 60_000)

  it('reads the narration aloud with each system\'s own voice', () => {
    expect(speechCommand('darwin', 'Hip bump', '/w/lesson-1')).toMatchObject({ command: 'say', args: ['-r', '165', '-o', '/w/lesson-1.aiff', 'Hip bump'], file: '/w/lesson-1.aiff' })
    expect(speechCommand('linux', 'Hip bump', '/w/lesson-1')).toMatchObject({ command: 'espeak-ng', args: ['-s', '150', '-w', '/w/lesson-1.wav', 'Hip bump'], file: '/w/lesson-1.wav' })
    const windows = speechCommand('win32', "It's a kimura", 'C:\\w\\lesson-1')
    expect(windows.command).toBe('powershell.exe')
    expect(windows.args.join(' ')).not.toContain('kimura')
    expect(windows.env).toMatchObject({ ROLLA_SPEECH_TEXT: "It's a kimura", ROLLA_SPEECH_FILE: 'C:\\w\\lesson-1.wav' })
  })
})
