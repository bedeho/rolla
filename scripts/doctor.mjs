#!/usr/bin/env node
// Diagnoses a local checkout. Exits non-zero only for problems that stop the app from running.
//   npm run doctor             quick checks
//   npm run doctor -- --full   also verifies the Whisper model checksum (reads 466 MB)
import { existsSync, readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { WHISPER, WHISPER_STAMP, electronBinary, fail, ffmpegBinary, formatBytes, hint, nodeVersionProblem, ok, pkg, platformSupport, runInElectron, sha256, sqliteLoadsInElectron, warn, whisperPaths, whisperRuns, ROOT } from './lib/common.mjs'
import { readPin, ytdlpPaths, ytdlpVersion } from './lib/ytdlp.mjs'

const full = process.argv.includes('--full')
let problems = 0
const problem = (message, ...hints) => { problems++; fail(message); hints.forEach(hint) }

console.log(`\nRolla ${pkg.version} doctor\n`)

const nodeProblem = nodeVersionProblem()
if (nodeProblem) problem(nodeProblem); else ok(`Node ${process.versions.node}`)

const platform = platformSupport()
if (platform.supported) ok(`Platform: ${platform.label}`)
else warn(`Platform ${platform.label} is not supported; Rolla is built for macOS (Apple Silicon and Intel), Windows x64 and Linux x64.`)
if (process.platform === 'linux') hint('Saving the API key needs a desktop keyring (GNOME Keyring or KWallet, through libsecret).')

const electron = electronBinary()
if (!existsSync(join(ROOT, 'node_modules')) || !electron) problem('Dependencies are not installed.', 'Run `npm ci`.')
else {
  ok('Dependencies installed')
  const version = runInElectron('process.stdout.write(process.versions.electron)').stdout?.trim()
  ok(`Electron ${version || '(version unknown)'}`)
  const sqlite = sqliteLoadsInElectron()
  if (sqlite) problem('The SQLite native module does not load in Electron.', sqlite, 'Run `npm run rebuild` (needs Xcode Command Line Tools, build-essential, or Visual Studio Build Tools on Windows).')
  else ok('SQLite native module loads in Electron')
  const ffmpeg = ffmpegBinary()
  if (!ffmpeg || spawnSync(ffmpeg, ['-version'], { timeout: 30_000 }).status !== 0) problem('The bundled FFmpeg binary is missing or does not run.', 'Run `npm ci` again; ffmpeg-static downloads it during install.')
  else ok('FFmpeg (ffmpeg-static) runs')
}

const paths = whisperPaths()
if (whisperRuns(paths.binary)) {
  const stamp = existsSync(paths.stamp) ? readFileSync(paths.stamp, 'utf8').trim() : null
  ok(`whisper.cpp runs: ${paths.binary}${stamp && stamp !== WHISPER_STAMP ? ' (built from a different version; run `npm run setup` to update)' : ''}`)
} else {
  warn('Local Whisper is not set up. Videos with embedded subtitles work; others will not get a transcript.')
  hint('Run `npm run setup`, or set WHISPER_CPP_BIN to an existing whisper.cpp binary.')
}
if (!existsSync(paths.model)) {
  warn(`Whisper model not found at ${paths.model}.`)
  hint('Run `npm run setup`, or set WHISPER_CPP_MODEL to a ggml model file.')
} else if (!process.env.WHISPER_CPP_MODEL && statSync(paths.model).size !== WHISPER.modelBytes) {
  warn(`The Whisper model is ${formatBytes(statSync(paths.model).size)}, expected ${formatBytes(WHISPER.modelBytes)}; it is probably incomplete. Run \`npm run setup\`.`)
} else if (full && !process.env.WHISPER_CPP_MODEL) {
  if ((await sha256(paths.model)) === WHISPER.modelSha256) ok('Whisper model checksum verified')
  else warn('The Whisper model checksum does not match. Run `npm run setup` to download it again.')
} else ok(`Whisper model present: ${paths.model}`)

const ytdlp = ytdlpVersion(ytdlpPaths().binary)
if (ytdlp === readPin().version) ok(`yt-dlp ${ytdlp} runs`)
else { warn(ytdlp ? `yt-dlp is ${ytdlp}, but this checkout uses ${readPin().version}.` : 'yt-dlp is not set up, so YouTube videos cannot be added.'); hint('Run `npm run setup`.') }

if (existsSync(join(ROOT, 'out', 'main', 'index.js'))) ok('Production build present (out/)')
else hint('No production build yet; `npm run dev` does not need one, `npm run build` creates it.')

console.log('')
if (problems) { fail(`${problems} problem${problems === 1 ? '' : 's'} found.`); process.exit(1) }
ok('Ready. Run `npm run dev`.')
