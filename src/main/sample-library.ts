// Generates Rolla's sample instructional, so people can try the app before importing their own.
// It is one folder with a cover and two short videos with test-pattern pictures:
//   01 has an embedded subtitle track, so it gets a transcript without Whisper;
//   02 has spoken narration and no subtitles, so it exercises local Whisper. The narration comes
//      from the system's own voice (see speechCommand). Without `speak`, or where no voice is
//      available, 02 gets subtitles too.
// Used by the app's "Try with a sample" button and by `npm run demo` (scripts/demo.mjs).
//
// Keep this file to node: imports and type annotations only: `npm run demo` loads it directly
// with Node's --experimental-strip-types, which cannot follow imports of other .ts files.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

/**
 * How to read `text` aloud into an audio file with the system's own voice: `say` on macOS, the
 * Windows speech synthesizer through PowerShell, espeak-ng on Linux (installed on many desktops,
 * not all). The text goes to PowerShell in an environment variable, so it needs no quoting.
 */
export function speechCommand(platform: NodeJS.Platform, text: string, base: string): { command: string; args: string[]; env?: NodeJS.ProcessEnv; file: string } {
  if (platform === 'darwin') return { command: 'say', args: ['-r', '165', '-o', `${base}.aiff`, text], file: `${base}.aiff` }
  const file = `${base}.wav`
  if (platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile($env:ROLLA_SPEECH_FILE); $s.Speak($env:ROLLA_SPEECH_TEXT); $s.Dispose()`
    return { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', script], env: { ...process.env, ROLLA_SPEECH_FILE: file, ROLLA_SPEECH_TEXT: text }, file }
  }
  return { command: 'espeak-ng', args: ['-s', '150', '-w', file, text], file }
}

export const SAMPLE_INSTRUCTIONAL_TITLE = 'Demo - Closed Guard Fundamentals'
const COVER = 'cover.jpg'

interface SampleLesson { file: string; spoken: boolean; lines: string[] }
const LESSONS: SampleLesson[] = [
  {
    file: '01 Hip bump sweep.mp4',
    spoken: false,
    lines: [
      'Welcome. In this lesson we cover the hip bump sweep from closed guard.',
      'Start by breaking your opponent\'s posture so their hands come to the mat.',
      'When they sit back up, open your guard and post on your far hand.',
      'Sit up on your elbow, then your hand, and reach over their shoulder.',
      'Drive your hips up and into them, bumping them over onto their back.',
      'Follow the sweep straight into mount and settle your weight.',
      'If they post their arm to stop the sweep, switch to the kimura.',
    ],
  },
  {
    file: '02 Kimura from closed guard.mp4',
    spoken: true,
    lines: [
      'Now the kimura from closed guard.',
      'When your opponent posts a hand on the mat, grab their wrist with your same side hand.',
      'Sit up and reach over their shoulder to grip your own wrist. This is the figure four.',
      'Fall back, pinch your knees, and turn their hand behind their back toward their head.',
      'Keep their elbow tight to your chest and rotate slowly for the submission.',
    ],
  },
]

export interface SampleOptions {
  /** The ffmpeg executable. */
  ffmpeg: string
  /** Narrate the second lesson with the system's voice instead of giving it subtitles. */
  speak: boolean
  /** Called after each video is written, with how it will get its transcript. */
  onLesson?: (file: string, transcript: 'spoken' | 'subtitles') => void
}

/** The folder the sample instructional is written to inside `parent`. */
export const sampleInstructionalFolder = (parent: string): string => join(parent, SAMPLE_INSTRUCTIONAL_TITLE)

/** Whether `parent` already holds a complete sample instructional. */
export function sampleIsComplete(parent: string): boolean {
  const folder = sampleInstructionalFolder(parent)
  return [COVER, ...LESSONS.map(lesson => lesson.file)].every(file => existsSync(join(folder, file)))
}

const SECONDS_PER_LINE = 5
const PICTURE = 'size=640x360:rate=25'
const srtTime = (seconds: number): string => {
  const ms = Math.round(seconds * 1000)
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`
}
// Prefer H.264 (what real instructionals use); fall back to MPEG-4 if this ffmpeg build lacks it.
const VIDEO_CODECS = [['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'], ['-c:v', 'mpeg4', '-q:v', '5']]

/**
 * Writes the sample instructional into `parent` and returns its folder. The videos are built in a
 * staging folder and moved into place at the end, so an interrupted run never leaves a half-written
 * sample for an import to pick up. An existing sample is replaced.
 */
export async function createSampleInstructional(parent: string, options: SampleOptions): Promise<string> {
  const ffmpeg = (args: string[]) => exec(options.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 16 * 1024 * 1024 })
  const encode = async (inputs: string[], maps: string[], extra: string[]) => {
    let lastError: unknown
    for (const codec of VIDEO_CODECS) {
      try { await ffmpeg([...inputs, ...maps, ...codec, ...extra]); return } catch (error) { lastError = error }
    }
    throw lastError
  }
  mkdirSync(parent, { recursive: true })
  // Inside `parent`, so the final rename stays on one filesystem.
  const work = mkdtempSync(join(parent, '.sample-'))
  const staging = join(work, SAMPLE_INSTRUCTIONAL_TITLE)
  mkdirSync(staging)
  try {
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720', '-frames:v', '1', join(staging, COVER)])
    for (const [index, lesson] of LESSONS.entries()) {
      const output = join(staging, lesson.file)
      const pattern = `${index === 0 ? 'testsrc2' : 'smptebars'}=${PICTURE}`
      if (lesson.spoken && options.speak) {
        const speech = speechCommand(process.platform, lesson.lines.join(' '), join(work, `lesson-${index}`))
        const spoke = await exec(speech.command, speech.args, { env: speech.env }).then(() => existsSync(speech.file), () => false)
        if (spoke) {
          await encode(['-f', 'lavfi', '-i', pattern, '-i', speech.file], ['-map', '0:v', '-map', '1:a'], ['-c:a', 'aac', '-ar', '44100', '-shortest', output])
          options.onLesson?.(lesson.file, 'spoken')
          continue
        }
      }
      const duration = lesson.lines.length * SECONDS_PER_LINE
      const srt = join(work, `lesson-${index}.srt`)
      writeFileSync(srt, lesson.lines.map((line, i) => `${i + 1}\n${srtTime(i * SECONDS_PER_LINE)} --> ${srtTime((i + 1) * SECONDS_PER_LINE - 0.2)}\n${line}\n`).join('\n'))
      await encode(
        ['-f', 'lavfi', '-i', `${pattern}:duration=${duration}`, '-f', 'lavfi', '-i', `sine=frequency=330:duration=${duration}`, '-i', srt],
        ['-map', '0:v', '-map', '1:a', '-map', '2:s'],
        ['-c:a', 'aac', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', output],
      )
      options.onLesson?.(lesson.file, 'subtitles')
    }
    const folder = sampleInstructionalFolder(parent)
    rmSync(folder, { recursive: true, force: true })
    renameSync(staging, folder)
    return folder
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
