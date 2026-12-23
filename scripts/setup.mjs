#!/usr/bin/env node
// One-time (and safe to re-run) setup after `npm ci`:
//   1. checks Node and the native SQLite binding,
//   2. builds the pinned whisper.cpp release for local transcription,
//   3. downloads the Whisper "small" model (466 MB) and verifies its checksum,
//   4. downloads the pinned yt-dlp, which downloads YouTube videos (scripts/lib/ytdlp.mjs).
//
//   npm run setup                  everything
//   npm run setup -- --skip-whisper  only the checks; the app still runs, but
//                                  videos without embedded subtitles won't be transcribed
import { cpus } from 'node:os'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync, readFileSync, renameSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { EXE, WHISPER, WHISPER_BUILD, WHISPER_CMAKE_FLAGS, WHISPER_MAKE_FLAGS, WHISPER_STAMP, commandWorks, nativeBuildEnv, download, electronBinary, fail, formatBytes, hint, info, nodeVersionProblem, ok, platformSupport, sha256, sqliteLoadsInElectron, warn, whisperPaths, whisperRuns, ROOT } from './lib/common.mjs'
import { setUpYtdlp } from './lib/ytdlp.mjs'

const args = new Set(process.argv.slice(2))
// On Windows, Windows' own tar: a GNU tar from Git Bash or MSYS2 earlier on PATH reads `D:\…` as a remote host.
const TAR = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
const skipWhisper = args.has('--skip-whisper')

function die(message, ...hints) {
  fail(message); for (const line of hints) hint(line)
  process.exit(1)
}

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { stdio: 'inherit', ...options })
  if (result.error) die(`Could not run ${command}: ${result.error.message}`)
  if (result.status !== 0) die(`\`${command} ${commandArgs.join(' ')}\` exited with code ${result.status}.`)
}

console.log('\nRolla setup\n')

// 1. Toolchain
const nodeProblem = nodeVersionProblem()
if (nodeProblem) die(nodeProblem)
ok(`Node ${process.versions.node}`)

const platform = platformSupport()
if (platform.supported) ok(platform.label)
else warn(`${platform.label} is not supported (Rolla is built for macOS, Windows and Linux on x64, and Apple Silicon Macs). Continuing anyway.`)

if (!existsSync(join(ROOT, 'node_modules')) || !electronBinary()) die('Dependencies are not installed.', 'Run `npm ci` first, then `npm run setup`.')
ok('Dependencies installed')

let sqliteProblem = sqliteLoadsInElectron()
if (sqliteProblem) {
  info('Rebuilding the SQLite native module for Electron…')
  run('npm', ['run', 'rebuild'], { cwd: ROOT, shell: process.platform === 'win32' })
  sqliteProblem = sqliteLoadsInElectron()
  if (sqliteProblem) die('better-sqlite3 still does not load in Electron.', sqliteProblem, 'You need a C/C++ toolchain: `xcode-select --install` on macOS, `build-essential` and `python3` on Linux, Visual Studio Build Tools ("Desktop development with C++") on Windows.')
}
ok('SQLite native module loads in Electron')

// 2 + 3. Whisper
if (skipWhisper) {
  warn('Skipped local Whisper (--skip-whisper). Videos with embedded subtitles still work; run `npm run setup` later to transcribe the rest.')
} else {
  const paths = whisperPaths()
  if (process.env.WHISPER_CPP_BIN) {
    if (!whisperRuns(paths.binary)) die(`WHISPER_CPP_BIN is set to ${paths.binary}, but it does not run.`)
    ok(`Using your whisper.cpp binary: ${paths.binary}`)
  } else if (whisperRuns(paths.binary) && existsSync(paths.stamp) && readFileSync(paths.stamp, 'utf8').trim() === WHISPER_STAMP) {
    ok(`whisper.cpp ${WHISPER.version} already built`)
  } else {
    if (WHISPER_BUILD === 'make') {
      if (!commandWorks('make')) die('`make` was not found; it is needed to build whisper.cpp.', 'macOS: run `xcode-select --install`.', 'Or skip it with `npm run setup -- --skip-whisper`.')
      if (!commandWorks('cc') && !commandWorks('clang')) die('No C compiler was found; it is needed to build whisper.cpp.', 'macOS: run `xcode-select --install`.')
    } else {
      if (!commandWorks('cmake')) die('`cmake` was not found; it is needed to build whisper.cpp.', 'macOS: `brew install cmake`.  Linux: install `cmake` and `build-essential`.  Windows: install Visual Studio Build Tools ("Desktop development with C++"), which include CMake.', 'Or skip it with `npm run setup -- --skip-whisper`.')
    }
    info(`Downloading whisper.cpp ${WHISPER.version}…`)
    // Unpack next to the destination: a rename across disks (the system temp folder is often on
    // another volume than the checkout) fails with EXDEV.
    mkdirSync(dirname(paths.source), { recursive: true })
    const work = mkdtempSync(join(dirname(paths.source), '.download-'))
    try {
      const tarball = join(work, 'whisper.tar.gz')
      await download(WHISPER.tarballUrl, tarball, { sha256: WHISPER.tarballSha256, label: `whisper.cpp ${WHISPER.version}` })
      const unpacked = join(work, 'source')
      mkdirSync(unpacked)
      run(TAR, ['-xzf', tarball, '-C', unpacked, '--strip-components=1'])
      rmSync(paths.source, { recursive: true, force: true })
      mkdirSync(dirname(paths.source), { recursive: true })
      renameSync(unpacked, paths.source)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
    info('Building whisper.cpp (about a minute)…')
    const jobs = String(Math.max(2, Math.min(8, cpus().length)))
    if (WHISPER_BUILD === 'make') {
      run('make', ['-C', paths.source, `-j${jobs}`, ...WHISPER_MAKE_FLAGS, 'main'], { env: nativeBuildEnv() })
    } else {
      // CMake puts the binary in build/bin (build/bin/Release with Visual Studio); copy it to
      // source/main like the make build, so the app and the packaging find it in one place.
      const build = join(paths.source, 'build')
      run('cmake', ['-S', paths.source, '-B', build, ...WHISPER_CMAKE_FLAGS], { env: nativeBuildEnv() })
      run('cmake', ['--build', build, '--config', 'Release', '--target', 'main', '--parallel', jobs], { env: nativeBuildEnv() })
      const output = [join(build, 'bin', 'Release', `main${EXE}`), join(build, 'bin', `main${EXE}`)].find(path => existsSync(path))
      if (!output) die('The whisper.cpp build finished, but its `main` program was not found under build/bin.')
      copyFileSync(output, join(paths.source, `main${EXE}`))
    }
    const built = whisperPaths()
    if (!whisperRuns(built.binary)) die(`The build finished but ${built.binary} does not run.`)
    writeFileSync(built.stamp, `${WHISPER_STAMP}\n`)
    ok(`Built whisper.cpp ${WHISPER.version}`)
  }

  if (process.env.WHISPER_CPP_MODEL) {
    if (!existsSync(paths.model)) die(`WHISPER_CPP_MODEL is set to ${paths.model}, but that file does not exist.`)
    ok(`Using your Whisper model: ${paths.model}`)
  } else {
    let valid = false
    if (existsSync(paths.model) && statSync(paths.model).size === WHISPER.modelBytes) {
      info('Verifying the Whisper model checksum…')
      valid = (await sha256(paths.model)) === WHISPER.modelSha256
      if (!valid) warn('The existing Whisper model is corrupt; downloading it again.')
    }
    if (!valid) {
      info(`Downloading the Whisper small model (${formatBytes(WHISPER.modelBytes)}); this is the slowest step…`)
      mkdirSync(dirname(paths.model), { recursive: true })
      await download(WHISPER.modelUrl, paths.model, { sha256: WHISPER.modelSha256, label: 'ggml-small.bin' })
    }
    ok('Whisper model ready')
  }
}

// 4. yt-dlp
try { await setUpYtdlp() } catch (error) { die(`yt-dlp is not set up: ${error.message}`) }

console.log('\nSetup complete. Next:\n')
console.log('  npm run dev        launch the app')
console.log('  npm run demo       create a small demo library to test with')
console.log('  npm run doctor     re-check your environment if something breaks\n')
