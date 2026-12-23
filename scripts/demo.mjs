#!/usr/bin/env node
// Generates a tiny demo library to test the app with, without owning an instructional.
//
//   npm run demo                      writes to local-data/demo-library (git-ignored)
//   npm run demo -- /some/other/dir   writes somewhere else
//
// The demo itself is defined in lib/demo-library.ts. `npm run demo` runs Node with
// --experimental-strip-types so this script can import it directly.
// The pictures are test patterns, so visual answers will not be meaningful; the transcripts are.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ROOT, ffmpegBinary, fail, info, ok } from './lib/common.mjs'
import { createDemoInstructional } from './lib/demo-library.ts'

const target = resolve(process.argv[2] || join(ROOT, 'local-data', 'demo-library'))
const ffmpeg = ffmpegBinary()
if (!ffmpeg || !existsSync(ffmpeg)) { fail('FFmpeg is missing. Run `npm ci` first.'); process.exit(1) }

info(`Writing a demo library to ${target}`)
let instructional
try {
  instructional = await createDemoInstructional(target, {
    ffmpeg,
    // Narrated with the system's voice where there is one; otherwise subtitled.
    speak: true,
    onLesson: (file, transcript) => ok(transcript === 'spoken'
      ? `${file} (spoken narration, no subtitles: transcribed by local Whisper)`
      : `${file} (embedded subtitles: no Whisper needed)`),
  })
} catch (error) {
  fail(`Could not generate the demo: ${error.message}`)
  process.exit(1)
}

console.log(`\nDone. In the app, import the folder:\n  ${instructional}\n`)
console.log('Or import it without the UI (after `npm run build`):')
console.log(`  npx electron . --import-instructionals-root="${target}"\n`)
