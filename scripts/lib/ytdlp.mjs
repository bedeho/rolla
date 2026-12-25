// The yt-dlp that ships inside Rolla: the program that downloads YouTube videos.
//
// scripts/yt-dlp.json pins one release and the SHA-256 of each file taken from it. `npm run setup`
// and `npm run dist` unpack this platform's build into resources/yt-dlp/ (git-ignored), and
// electron-builder.yml puts that folder in the app. YouTube changes often break older versions, so
// .github/workflows/yt-dlp.yml watches for new ones, moves the pin (scripts/update-ytdlp.mjs) and
// builds a Rolla release with it.
//
// These are yt-dlp's folder builds, not its single files: a single file unpacks itself on every
// start, and macOS cannot check the signatures of what is inside it.
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT, download, info, ok } from './common.mjs'

export const YTDLP_PIN_FILE = join(ROOT, 'scripts', 'yt-dlp.json')
export const YTDLP_REPO = 'yt-dlp/yt-dlp'
/** The release file for each platform Rolla is built for. The Mac one runs on both processors. */
export const YTDLP_ASSETS = { darwin: 'yt-dlp_macos.zip', linux: 'yt-dlp_linux.zip', win32: 'yt-dlp_win.zip' }
/** The program inside each. */
export const YTDLP_PROGRAMS = { darwin: 'yt-dlp_macos', linux: 'yt-dlp_linux', win32: 'yt-dlp.exe' }
/** yt-dlp's own source, published next to Rolla's downloads as the GPL parts of its builds ask. */
export const YTDLP_SOURCE = 'yt-dlp.tar.gz'
/** Every file the pin must hold a checksum for. */
export const YTDLP_FILES = [...Object.values(YTDLP_ASSETS), YTDLP_SOURCE]
/** Versions are dates, and go into addresses and file names: nothing else is accepted. */
export const YTDLP_VERSION = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/

/** Reads and checks the pin. */
export function parsePin(text) {
  const pin = JSON.parse(text)
  if (!YTDLP_VERSION.test(pin.version ?? '')) throw new Error(`scripts/yt-dlp.json has no valid version (${pin.version}).`)
  for (const file of YTDLP_FILES) if (!/^[0-9a-f]{64}$/.test(pin.sha256?.[file] ?? '')) throw new Error(`scripts/yt-dlp.json has no SHA-256 for ${file}.`)
  return pin
}
export const readPin = () => parsePin(readFileSync(YTDLP_PIN_FILE, 'utf8'))
export const releaseUrl = (version, file) => `https://github.com/${YTDLP_REPO}/releases/download/${version}/${file}`

export function ytdlpPaths(platform = process.platform) {
  const root = join(ROOT, 'resources', 'yt-dlp')
  return { root, binary: join(root, YTDLP_PROGRAMS[platform] ?? YTDLP_PROGRAMS.linux), stamp: join(root, 'version.txt'), sources: join(ROOT, 'resources', 'yt-dlp-sources') }
}

/** The version a yt-dlp program reports, or null if it does not run. */
export const ytdlpVersion = binary => startYtdlp(binary).version

/**
 * Starts yt-dlp, for the version it reports or the problem it had. `through` is a Rolla program to start it
 * from: Windows lets nothing but a Microsoft Store app itself start the other programs in its package.
 */
export function startYtdlp(binary, through = null) {
  if (!existsSync(binary)) return { version: null, problem: `There is no ${binary}.` }
  // The first start after unpacking can take a while: macOS and antivirus programs scan every file.
  const options = { encoding: 'utf8', timeout: 120_000 }
  const args = ['--ignore-config', '--version']
  const inside = `const { error, status, stdout, stderr } = require('node:child_process').spawnSync(process.argv[1], ${JSON.stringify(args)}, ${JSON.stringify(options)})
process.stdout.write(stdout ?? ''); process.stderr.write(error?.message ?? stderr); process.exitCode = status ?? 1`
  const { error, status, stdout, stderr } = through
    ? spawnSync(through, ['-e', inside, binary], { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    : spawnSync(binary, args, options)
  const version = status === 0 ? stdout.trim() : ''
  return version ? { version, problem: null } : { version: null, problem: error?.message ?? (stderr.trim() || `It ended with ${status} and said nothing.`) }
}

/**
 * Turns the copies in a Mac framework back into the links they should be. yt-dlp's zip has none:
 * Python.framework holds three full copies of Python, which codesign refuses to sign ("bundle
 * format is ambiguous"). Only identical copies are replaced; anything else stops the build.
 */
export function restoreFrameworkLinks(internal) {
  const framework = join(internal, 'Python.framework')
  if (!existsSync(framework)) return false
  const versions = readdirSync(join(framework, 'Versions')).filter(name => name !== 'Current')
  if (versions.length !== 1) throw new Error(`Expected one Python version in ${framework}, found ${versions.join(', ') || 'none'}.`)
  const [version] = versions
  const real = join(framework, 'Versions', version)
  const link = (path, target, original) => {
    if (existsSync(path)) {
      if (lstatSync(path).isSymbolicLink()) { if (readlinkSync(path) === target) return }
      else if (!sameTree(path, original)) throw new Error(`${path} differs from ${original}, so it is not a copy that can be a link.`)
      rmSync(path, { recursive: true, force: true })
    }
    symlinkSync(target, path)
  }
  link(join(framework, 'Versions', 'Current'), version, real)
  link(join(framework, 'Python'), join('Versions', 'Current', 'Python'), join(real, 'Python'))
  link(join(framework, 'Resources'), join('Versions', 'Current', 'Resources'), join(real, 'Resources'))
  link(join(internal, 'Python'), join('Python.framework', 'Versions', version, 'Python'), join(real, 'Python'))
  return true
}
function sameTree(a, b) {
  const [x, y] = [lstatSync(a), lstatSync(b)]
  if (x.isDirectory() !== y.isDirectory()) return false
  if (!x.isDirectory()) return x.size === y.size && readFileSync(a).equals(readFileSync(b))
  const names = readdirSync(a).sort()
  return names.join('\0') === readdirSync(b).sort().join('\0') && names.every(name => sameTree(join(a, name), join(b, name)))
}

function unpack(archive, folder) {
  mkdirSync(folder, { recursive: true })
  // Windows and macOS have a tar that reads zips; Linux's does not. On Windows, Windows' own: Git
  // Bash's reads "D:\…" as a remote host.
  const [command, args] = process.platform === 'linux' && archive.endsWith('.zip')
    ? ['unzip', ['-q', archive, '-d', folder]]
    : [process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xf', archive, '-C', folder]]
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error) throw new Error(`Could not run ${command} to unpack yt-dlp: ${result.error.message}${command === 'unzip' ? ' (install it with `sudo apt install unzip`)' : ''}`)
  if (result.status !== 0) throw new Error(`Unpacking ${archive} failed: ${result.stderr}`)
}

/** Whether the pinned yt-dlp is already unpacked and runs. */
export function ytdlpReady(pin = readPin(), paths = ytdlpPaths()) {
  return existsSync(paths.sources) && existsSync(paths.stamp) && readFileSync(paths.stamp, 'utf8').trim() === pin.version && ytdlpVersion(paths.binary) === pin.version
}

/** Downloads, checks and unpacks the pinned yt-dlp for this platform. Safe to run again. */
export async function setUpYtdlp() {
  const pin = readPin()
  const paths = ytdlpPaths()
  if (ytdlpReady(pin, paths)) { ok(`yt-dlp ${pin.version} already installed`); return paths }
  const asset = YTDLP_ASSETS[process.platform]
  if (!asset) throw new Error(`There is no yt-dlp build for ${process.platform}.`)
  info(`Downloading yt-dlp ${pin.version}…`)
  mkdirSync(dirname(paths.root), { recursive: true })
  // Next to the destination: a rename across disks fails.
  const work = mkdtempSync(join(dirname(paths.root), '.yt-dlp-'))
  try {
    const [archive, source] = [join(work, asset), join(work, YTDLP_SOURCE)]
    await download(releaseUrl(pin.version, asset), archive, { sha256: pin.sha256[asset], label: asset })
    await download(releaseUrl(pin.version, YTDLP_SOURCE), source, { sha256: pin.sha256[YTDLP_SOURCE], label: YTDLP_SOURCE })
    const unpacked = join(work, 'yt-dlp')
    unpack(archive, unpacked)
    restoreFrameworkLinks(join(unpacked, '_internal'))
    const program = join(unpacked, YTDLP_PROGRAMS[process.platform])
    if (!existsSync(program)) throw new Error(`${asset} has no ${YTDLP_PROGRAMS[process.platform]}.`)
    if (process.platform !== 'win32') chmodSync(program, 0o755)
    const version = ytdlpVersion(program)
    if (version !== pin.version) throw new Error(version ? `${asset} says it is ${version}, not ${pin.version}.` : `The downloaded yt-dlp does not run on this computer.`)
    unpack(source, join(work, 'source'))
    copyFileSync(join(work, 'source', 'yt-dlp', 'LICENSE'), join(unpacked, 'LICENSE.txt'))
    writeFileSync(join(unpacked, 'version.txt'), `${pin.version}\n`)
    rmSync(paths.root, { recursive: true, force: true })
    rmSync(paths.sources, { recursive: true, force: true })
    mkdirSync(paths.sources)
    cpSync(source, join(paths.sources, `yt-dlp-${pin.version}.tar.gz`))
    renameSync(unpacked, paths.root)
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  }
  ok(`yt-dlp ${pin.version}`)
  return paths
}
