#!/usr/bin/env node
// Generates a tiny sample library so you can try the app without owning an instructional.
//
//   npm run demo                      writes to local-data/demo-library (git-ignored)
//   npm run demo -- /some/other/dir   writes somewhere else
//
// It creates one instructional folder with a cover and two short synthetic videos:
//   01 has an embedded subtitle track, so it gets a transcript without Whisper;
//   02 has spoken narration and no subtitles (macOS `say`), so it exercises local Whisper.
//      On other systems 02 gets subtitles too.
// The pictures are test patterns, so visual answers will not be meaningful; the transcripts are.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { ROOT, commandWorks, ffmpegBinary, fail, info, ok } from './lib/common.mjs'

const target = resolve(process.argv[2] || join(ROOT, 'local-data', 'demo-library'))
const instructional = join(target, 'Demo - Closed Guard Fundamentals')
const ffmpeg = ffmpegBinary()
if (!ffmpeg || !existsSync(ffmpeg)) { fail('FFmpeg is missing. Run `npm ci` first.'); process.exit(1) }

const lessons = [
  {
    file: '01 Hip bump sweep.mp4',
    lines: [
      'Welcome. In this lesson we cover the hip bump sweep from closed guard.',
      'Start by breaking your opponent\'s posture so their hands come to the mat.',
      'When they sit back up, open your guard and post on your far hand.',
      'Sit up on your elbow, then your hand, and reach over their shoulder.',
      'Drive your hips up and into them, bumping them over onto their back.',
      'Follow the sweep straight into mount and settle your weight.',
      'If they post their arm to stop the sweep, switch to the kimura.'
    ]
  },
  {
    file: '02 Kimura from closed guard.mp4',
    spoken: true,
    lines: [
      'Now the kimura from closed guard.',
      'When your opponent posts a hand on the mat, grab their wrist with your same side hand.',
      'Sit up and reach over their shoulder to grip your own wrist. This is the figure four.',
      'Fall back, pinch your knees, and turn their hand behind their back toward their head.',
      'Keep their elbow tight to your chest and rotate slowly for the submission.'
    ]
  }
]

const run = args => {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || `ffmpeg exited with ${result.status}`)
}
const srtTime = seconds => { const ms = Math.round(seconds * 1000); const pad = (n, w = 2) => String(n).padStart(w, '0'); return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}` }
const SECONDS_PER_LINE = 5
const canSpeak = process.platform === 'darwin' && commandWorks('say', ['-v', '?'])
const work = join(tmpdir(), `rolla-demo-${process.pid}`)
mkdirSync(work, { recursive: true })
mkdirSync(instructional, { recursive: true })

// Prefer H.264 (what real instructionals use); fall back to MPEG-4 if this FFmpeg build lacks it.
const videoCodecs = [['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'], ['-c:v', 'mpeg4', '-q:v', '5']]
const encode = (inputs, maps, extra) => {
  let lastError
  for (const codec of videoCodecs) { try { run([...inputs, ...maps, ...codec, ...extra]); return } catch (error) { lastError = error } }
  throw lastError
}

try {
  info(`Writing a sample library to ${target}`)
  run(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720', '-frames:v', '1', join(instructional, 'cover.jpg')])

  for (const [index, lesson] of lessons.entries()) {
    const output = join(instructional, lesson.file)
    const pattern = index === 0 ? 'testsrc2=size=1280x720:rate=30' : 'smptebars=size=1280x720:rate=30'
    if (lesson.spoken && canSpeak) {
      const speech = join(work, `lesson-${index}.aiff`)
      const said = spawnSync('say', ['-r', '165', '-o', speech, lesson.lines.join(' ')])
      if (said.status === 0) {
        encode(['-f', 'lavfi', '-i', pattern, '-i', speech], ['-map', '0:v', '-map', '1:a'], ['-c:a', 'aac', '-ar', '44100', '-shortest', output])
        ok(`${lesson.file} (spoken narration, no subtitles: transcribed by local Whisper)`)
        continue
      }
    }
    const duration = lesson.lines.length * SECONDS_PER_LINE
    const srt = join(work, `lesson-${index}.srt`)
    writeFileSync(srt, lesson.lines.map((line, i) => `${i + 1}\n${srtTime(i * SECONDS_PER_LINE)} --> ${srtTime((i + 1) * SECONDS_PER_LINE - 0.2)}\n${line}\n`).join('\n'))
    encode(['-f', 'lavfi', '-i', `${pattern}:duration=${duration}`, '-f', 'lavfi', '-i', `sine=frequency=330:duration=${duration}`, '-i', srt], ['-map', '0:v', '-map', '1:a', '-map', '2:s'], ['-c:a', 'aac', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', output])
    ok(`${lesson.file} (embedded subtitles: no Whisper needed)`)
  }
} catch (error) {
  fail(`Could not generate the demo: ${error.message}`)
  process.exit(1)
} finally {
  rmSync(work, { recursive: true, force: true })
}

console.log(`\nDone. In the app, import the folder:\n  ${instructional}\n`)
console.log('Or import it without the UI (after `npm run build`):')
console.log(`  npx electron . --import-instructionals-root="${target}"\n`)
