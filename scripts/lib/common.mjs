// Helpers shared by the setup, doctor, demo and test scripts.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const require = createRequire(join(ROOT, 'package.json'))

/** Reads the speech model's definition: KEY=value lines (resources/installer/whisper-model.conf). */
export function parseWhisperModel(text) {
  const values = Object.fromEntries(text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  return { file: values.WHISPER_MODEL_FILE, url: values.WHISPER_MODEL_URL, sha256: values.WHISPER_MODEL_SHA256, bytes: Number(values.WHISPER_MODEL_BYTES) }
}
// The speech model is defined once, in the file the installers read too.
export const WHISPER_MODEL = parseWhisperModel(readFileSync(join(ROOT, 'resources', 'installer', 'whisper-model.conf'), 'utf8'))

// Pinned so that every developer builds and downloads exactly the same bytes.
// The tarball is GitHub's archive of the v1.5.5 tag.
export const WHISPER = {
  version: 'v1.5.5',
  commit: '7395c70a748753e3800b63e3422a2b558a097c80',
  tarballUrl: 'https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/7395c70a748753e3800b63e3422a2b558a097c80',
  tarballSha256: 'a04395cb9772a77f7ad77e2248f950fc281f37be65cd3dc343952d27ad20ddc1',
  modelUrl: WHISPER_MODEL.url,
  modelSha256: WHISPER_MODEL.sha256,
  modelBytes: WHISPER_MODEL.bytes
}

// Supported targets. Each is built and tested on its own CI runner (see .github/workflows).
export const TARGETS = {
  'darwin-arm64': 'macOS on Apple Silicon',
  'darwin-x64': 'macOS on Intel',
  'linux-x64': 'Linux (x64)',
  'win32-x64': 'Windows (x64)'
}
export const TARGET = `${process.platform}-${process.arch}`
export const EXE = process.platform === 'win32' ? '.exe' : ''

// How whisper.cpp is built here. On Apple Silicon, `make` with the Metal shaders compiled into
// the binary (WHISPER_METAL_EMBED_LIBRARY), so the executable runs from any folder, including
// inside the packaged app. Everywhere else, CMake: its x86 build enables a fixed instruction set
// (AVX2, FMA, F16C; no AVX-512) rather than the build machine's own (the Makefile reads
// /proc/cpuinfo), so the binary runs on any x64 CPU from about 2013 on, not just CI's. It is
// linked statically (and on Windows with the static C runtime), so it needs no DLLs beside it.
// Intel Macs use Accelerate rather than Metal, which their GPUs handle poorly in this release.
// The stamp records all of this, so a build made another way is rebuilt by `npm run setup`.
// Binaries target the oldest macOS that Electron supports, so the packaged app runs there too.
export const MACOS_DEPLOYMENT_TARGET = '12.0'
export const nativeBuildEnv = () => (process.platform === 'darwin' ? { ...process.env, MACOSX_DEPLOYMENT_TARGET: MACOS_DEPLOYMENT_TARGET } : process.env)
export const WHISPER_BUILD = TARGET === 'darwin-arm64' ? 'make' : 'cmake'
export const WHISPER_MAKE_FLAGS = process.platform === 'darwin' ? ['WHISPER_METAL_EMBED_LIBRARY=1'] : []
export const WHISPER_CMAKE_FLAGS = [
  '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_EXAMPLES=ON',
  ...(process.platform === 'darwin' ? ['-DWHISPER_METAL=OFF', `-DCMAKE_OSX_DEPLOYMENT_TARGET=${MACOS_DEPLOYMENT_TARGET}`] : []),
  ...(process.platform === 'win32' ? ['-DCMAKE_POLICY_DEFAULT_CMP0091=NEW', '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded'] : [])
]
export const WHISPER_STAMP = (WHISPER_BUILD === 'make'
  ? [WHISPER.commit, ...WHISPER_MAKE_FLAGS, ...(process.platform === 'darwin' ? [`macOS>=${MACOS_DEPLOYMENT_TARGET}`] : [])]
  : [WHISPER.commit, TARGET, 'cmake', ...WHISPER_CMAKE_FLAGS]).join(' ')

// The ffmpeg shipped inside the packaged app (`npm run dist`), built from these exact sources:
// FFmpeg's release tarball and x264's stable branch at a fixed commit. GPL build, no nonfree parts.
export const FFMPEG = {
  version: '9.0.3',
  tarballUrl: 'https://ffmpeg.org/releases/ffmpeg-9.0.3.tar.xz',
  tarballSha256: 'ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da'
}
export const X264 = {
  repository: 'https://code.videolan.org/videolan/x264.git',
  commit: 'b35605ace3ddf7c1a5d67a2eb553f034aef41d55'
}
// Windows has no system zlib, so the Windows ffmpeg links this one, built from source.
export const ZLIB = {
  version: '1.3.1',
  // zlib's GitHub release: zlib.net answered GitHub's Windows runners with something else.
  tarballUrl: 'https://github.com/madler/zlib/releases/download/v1.3.1/zlib-1.3.1.tar.gz',
  tarballSha256: '9a93b2b7dfdac77ceba5a558a580e74667dd6fede4585b91eefb60f03b72df23'
}
// Headers for the GPU encoders of the Windows and Linux ffmpeg: NVIDIA's NVENC and AMD's AMF. Both
// are headers only (MIT licence): the encoders load the graphics driver's library when used, so
// ffmpeg still runs on a machine without that GPU or driver. NVENC's API version sets the oldest
// driver that works, so this is the oldest branch FFmpeg 9.0 accepts (11.1: NVIDIA drivers 470 and
// later, from 2021; 12.1 would need 530 and 13.0 would need 570). AMF 1.5.2 is the oldest FFmpeg 9.0
// accepts. Both are the projects' own release archives, so their bytes do not change.
export const NV_CODEC_HEADERS = {
  version: '11.1.5.4',
  tarballUrl: 'https://github.com/FFmpeg/nv-codec-headers/releases/download/n11.1.5.4/nv-codec-headers-11.1.5.4.tar.gz',
  tarballSha256: '3651b887e2ada1d71b579b3dea22a7fda74e44919cf70dcff79b5b17fadc2078'
}
export const AMF_HEADERS = {
  version: '1.5.2',
  tarballUrl: 'https://github.com/GPUOpen-LibrariesAndSDKs/AMF/releases/download/v1.5.2/AMF-headers-v1.5.2.tar.gz',
  tarballSha256: 'd3c12eb324edf05e214608b6a395a51dd95770ed9d45520185d6c3a206811c99'
}
/** Whether this platform's ffmpeg has NVENC and AMF (Windows and Linux; a Mac has VideoToolbox). */
export const FFMPEG_GPU_HEADERS = process.platform === 'win32' || process.platform === 'linux'
// What the build is made of; a build with another stamp is rebuilt.
export const FFMPEG_STAMP = [
  `ffmpeg ${FFMPEG.version} ${FFMPEG.tarballSha256} x264 ${X264.commit}`,
  ...(process.platform === 'win32' ? [`zlib ${ZLIB.version}`, 'mediafoundation'] : []),
  ...(FFMPEG_GPU_HEADERS ? [`nvenc ${NV_CODEC_HEADERS.version}`, `amf ${AMF_HEADERS.version}`] : []),
  ...(process.platform === 'darwin' ? ['videotoolbox'] : []),
  ...(TARGET === 'darwin-arm64' ? [] : [TARGET])
].join(' ')
export function ffmpegBuildPaths() {
  const root = join(ROOT, 'resources', 'ffmpeg')
  // `sources` holds the exact source archives; they are published next to the installers, not inside them.
  return { root, binary: join(root, `ffmpeg${EXE}`), stamp: join(root, '.rolla-ffmpeg-build'), licenses: join(root, 'licenses'), sources: join(ROOT, 'resources', 'ffmpeg-sources') }
}

/** Mirrors src/main/whisper.ts so the scripts and the app look in the same places. */
export function whisperPaths(env = process.env) {
  const root = env.WHISPER_CPP_ROOT || join(ROOT, 'resources', 'whisper')
  const source = join(root, 'source')
  // `npm run setup` leaves the binary at source/main(.exe) on every platform; the others are where
  // a whisper.cpp built by hand puts it.
  const candidates = [join(source, `main${EXE}`), join(source, 'build', 'bin', `whisper-cli${EXE}`), join(source, 'build', 'bin', `main${EXE}`)]
  const binary = env.WHISPER_CPP_BIN || candidates.find(path => existsSync(path)) || candidates[0]
  const model = env.WHISPER_CPP_MODEL || join(root, 'models', WHISPER_MODEL.file)
  return { root, source, binary, model, stamp: join(source, '.bjj-whisper-commit') }
}

export const color = process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
export const ok = text => console.log(`${paint(32, '✔')} ${text}`)
export const warn = text => console.log(`${paint(33, '!')} ${text}`)
export const fail = text => console.log(`${paint(31, '✖')} ${text}`)
export const info = text => console.log(`${paint(36, '›')} ${text}`)
export const hint = text => console.log(`    ${paint(2, text)}`)

export function nodeVersionProblem() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major !== 22 || minor < 12) return `Node ${process.versions.node} found; this project needs Node 22.12 or newer 22.x (${pkg.engines.node}). Run \`nvm install\` in the project folder.`
  return null
}

export function platformSupport(target = TARGET) {
  return TARGETS[target] ? { supported: true, label: TARGETS[target] } : { supported: false, label: target }
}

export function electronBinary() {
  try { return require('electron') } catch { return null }
}

/** Runs a snippet with Electron's bundled Node, which is the ABI the app's native modules are built for. */
export function runInElectron(code, options = {}) {
  const binary = electronBinary()
  if (!binary) return { status: 1, stdout: '', stderr: 'Electron is not installed.' }
  return spawnSync(binary, ['-e', code], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...options.env } })
}

export function sqliteLoadsInElectron() {
  const result = runInElectron("const Database = require('better-sqlite3'); const db = new Database(':memory:'); db.prepare('select 1').get(); db.close()")
  return result.status === 0 ? null : (result.stderr || result.stdout || 'better-sqlite3 failed to load').trim().split('\n').slice(0, 4).join('\n')
}

export function ffmpegBinary() {
  try { return require('ffmpeg-static') } catch { return null }
}

export function commandWorks(command, args = ['--version']) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000 })
  return result.status === 0
}

export function whisperRuns(binary) {
  if (!existsSync(binary)) return false
  // whisper.cpp prints usage and exits 0 for --help.
  const result = spawnSync(binary, ['--help'], { encoding: 'utf8', timeout: 30_000 })
  return result.status === 0
}

export const formatBytes = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`)

export async function sha256(path) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/** Downloads to a temporary file with a progress line, verifies its SHA-256, then moves it into place. */
export async function download(url, destination, { sha256: expected, label = url } = {}) {
  const temporary = `${destination}.download`
  rmSync(temporary, { force: true })
  let response
  try { response = await fetch(url, { redirect: 'follow' }) } catch (error) { throw new Error(`Could not reach ${new URL(url).host} to download ${label}: ${error.cause?.message ?? error.message}. Check your network connection and run \`npm run setup\` again.`) }
  if (!response.ok || !response.body) throw new Error(`Downloading ${label} failed with HTTP ${response.status} from ${url}.`)
  const total = Number(response.headers.get('content-length')) || 0
  const hash = createHash('sha256')
  let received = 0; let lastPrinted = -1; const started = Date.now()
  const progress = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length; hash.update(chunk)
      const percent = total ? Math.floor((received / total) * 100) : -1
      const step = process.stdout.isTTY ? percent : Math.floor(percent / 10) * 10
      if (step !== lastPrinted) {
        lastPrinted = step
        const rate = received / Math.max(1, (Date.now() - started) / 1000)
        const line = total ? `  ${label}: ${percent}% of ${formatBytes(total)} (${formatBytes(rate)}/s)` : `  ${label}: ${formatBytes(received)}`
        if (process.stdout.isTTY) process.stdout.write(`\r${line}   `); else console.log(line)
      }
      callback(null, chunk)
    }
  })
  try {
    await pipeline(Readable.fromWeb(response.body), progress, createWriteStream(temporary))
  } catch (error) {
    rmSync(temporary, { force: true })
    throw new Error(`Download of ${label} was interrupted: ${error.message}. Run \`npm run setup\` again to retry.`)
  }
  if (process.stdout.isTTY) process.stdout.write('\n')
  const actual = hash.digest('hex')
  if (expected && actual !== expected) {
    rmSync(temporary, { force: true })
    throw new Error(`Checksum mismatch for ${label}.\n    expected ${expected}\n    got      ${actual}\n    The file was deleted. Retry; if it keeps failing, the upstream file has changed, so please open an issue.`)
  }
  renameSync(temporary, destination)
  return statSync(destination).size
}
