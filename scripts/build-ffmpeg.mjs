#!/usr/bin/env node
// Builds the ffmpeg that ships inside the packaged app, into resources/ffmpeg/.
//
//   node scripts/build-ffmpeg.mjs        (run for you by `npm run dist`)
//
// Why not ffmpeg-static's binary? It is built with --enable-nonfree and reports itself as
// "not legally redistributable", which is fine for development on your own machine but not
// for an app other people download. This builds FFmpeg (GPL) with x264 from pinned sources,
// with no nonfree parts and no external libraries beyond what the operating system provides,
// and writes the licences and exact source locations next to it (GPL obligations travel with
// the app). Takes about 5 minutes (15 on Windows); it is skipped when the pinned build is
// already there.
//
// Per platform:
//   macOS    the system's zlib, bzip2 and iconv; checked with otool to link nothing else. Intel
//            Macs need nasm for x264's assembly (`brew install nasm`).
//   Linux    glibc's iconv and the system zlib (libz.so.1, on every desktop Linux); needs nasm
//            and zlib's headers (`apt install nasm zlib1g-dev`).
//   Windows  built in MSYS2's MINGW64 shell (set MSYS2_ROOT if it is not in C:\msys64; needs the
//            mingw-w64-x86_64-gcc, make, nasm and diffutils packages), statically linked, with
//            zlib built from pinned source, so ffmpeg.exe needs only Windows' own DLLs.
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FFMPEG, FFMPEG_STAMP, MACOS_DEPLOYMENT_TARGET, TARGET, X264, ZLIB, commandWorks, download, fail, ffmpegBuildPaths, hint, info, nativeBuildEnv, ok } from './lib/common.mjs'

const WINDOWS = process.platform === 'win32'
const LINUX = process.platform === 'linux'
const MAC = process.platform === 'darwin'

const CONFIGURE = [
  '--enable-gpl', '--enable-libx264',
  // Only system libraries, so the binary runs on any machine. Autodetect would otherwise pick up
  // whatever Homebrew (or the distribution) has installed and link it dynamically.
  '--disable-autodetect', '--enable-zlib',
  // VideoToolbox is part of macOS: it gives phone viewing a hardware H.264 encoder where the Mac
  // has one. Rolla tests it before use (src/main/playback-quality.ts), so a Mac without one is fine.
  ...(MAC ? ['--enable-bzlib', '--enable-iconv', '--enable-videotoolbox'] : []),
  ...(LINUX ? ['--enable-iconv'] : []),
  ...(WINDOWS ? ['--enable-w32threads'] : []),
  '--disable-doc', '--disable-ffplay', '--disable-ffprobe', '--disable-network', '--disable-debug',
  '--pkg-config-flags=--static'
]
const X264_CONFIGURE = ['--enable-static', '--disable-cli', '--disable-opencl', ...(WINDOWS ? [] : ['--enable-pic'])]

function die(message, ...hints) { fail(message); for (const line of hints) hint(line); process.exit(1) }
function check(result, what) {
  if (result.error) die(`Could not run ${what}: ${result.error.message}`)
  if (result.status !== 0) die(`\`${what}\` exited with code ${result.status}.`)
}
function run(command, args, options = {}) {
  check(spawnSync(command, args, { stdio: 'inherit', env: nativeBuildEnv(), ...options }), `${command} ${args.join(' ')}`)
}
const output = (command, args) => spawnSync(command, args, { encoding: 'utf8' }).stdout ?? ''

// The configure scripts and Makefiles need a POSIX shell: `sh` here, MSYS2's bash on Windows.
const msysBash = () => process.env.MSYS2_BASH || join(process.env.MSYS2_ROOT || 'C:\\msys64', 'usr', 'bin', 'bash.exe')
/** A path as the shell sees it: C:\a\b is /c/a/b in MSYS2. */
export const posix = (path, windows = WINDOWS) => (windows ? path.replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`).replaceAll('\\', '/') : path)
export const quote = value => `'${String(value).replaceAll("'", `'\\''`)}'`
function sh(script, cwd, { capture = false } = {}) {
  const options = { cwd, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit' }
  const result = WINDOWS
    ? spawnSync(msysBash(), ['-lc', script], { ...options, env: { ...process.env, MSYSTEM: 'MINGW64', CHERE_INVOKING: '1' } })
    : spawnSync('sh', ['-c', script], { ...options, env: nativeBuildEnv() })
  if (capture) return result.status === 0 ? result.stdout : ''
  check(result, script.length > 120 ? `${script.slice(0, 120)}…` : script)
}

export function bundledFfmpegReady(paths = ffmpegBuildPaths()) {
  return existsSync(paths.binary) && existsSync(paths.sources) && existsSync(paths.stamp) && readFileSync(paths.stamp, 'utf8').trim() === FFMPEG_STAMP && commandWorks(paths.binary, ['-hide_banner', '-version'])
}

function checkTools() {
  if (WINDOWS) {
    if (!existsSync(msysBash())) die(`MSYS2 was not found at ${msysBash()}; it is needed to build ffmpeg on Windows.`, 'Install it from https://www.msys2.org, then in its MINGW64 shell run:', '  pacman -S --needed make diffutils tar xz mingw-w64-x86_64-gcc mingw-w64-x86_64-nasm', 'Set MSYS2_ROOT if it is not in C:\\msys64.')
    for (const tool of ['make', 'gcc', 'nasm', 'tar']) if (!sh(`command -v ${tool}`, process.cwd(), { capture: true }).trim()) die(`\`${tool}\` was not found in MSYS2's MINGW64 shell.`, 'Run: pacman -S --needed make diffutils tar xz mingw-w64-x86_64-gcc mingw-w64-x86_64-nasm')
  } else {
    for (const tool of ['make', 'tar']) if (!commandWorks(tool)) die(`\`${tool}\` was not found; it is needed to build ffmpeg.`, MAC ? 'Run `xcode-select --install`.' : 'Install `build-essential`.')
    // x264's x86 assembly needs nasm; on Apple Silicon it uses the system's assembler.
    if ((LINUX || process.arch === 'x64') && !commandWorks('nasm', ['-v'])) die('`nasm` was not found; x264 needs it for its fast assembly.', LINUX ? 'Run `sudo apt install nasm zlib1g-dev` (or your distribution\'s equivalent).' : 'Run `brew install nasm`.')
  }
  if (!commandWorks('git')) die('`git` was not found; it is needed to fetch x264.')
}

/** Libraries the binary loads that are not part of the operating system. */
function foreignLibraries(binary) {
  if (MAC) return output('otool', ['-L', binary]).split('\n').slice(1).map(line => line.trim().split(' ')[0]).filter(lib => lib && !lib.startsWith('/usr/lib/') && !lib.startsWith('/System/'))
  if (LINUX) {
    // The dynamic loader is named for the architecture, such as ld-linux-x86-64.so.2.
    const system = /^(linux-vdso|ld-linux(-[\w-]+)?|libc|libm|libpthread|libdl|librt|libz)\.so/
    return output('ldd', [binary]).split('\n').map(line => line.trim().split(' ')[0]).filter(lib => lib && !system.test(lib.replace(/^\/.*\//, '')))
  }
  // Windows: any DLL that MinGW or a package would ship (libwinpthread-1.dll, zlib1.dll, …).
  return sh(`objdump -p ${quote(posix(binary))}`, process.cwd(), { capture: true }).split('\n').map(line => /DLL Name: (\S+)/.exec(line)?.[1]).filter(dll => dll && /^(lib|zlib)/i.test(dll))
}

export async function buildFfmpeg() {
  const paths = ffmpegBuildPaths()
  if (bundledFfmpegReady(paths)) { ok(`ffmpeg ${FFMPEG.version} for the app already built`); return paths }
  checkTools()

  const jobs = `-j${Math.max(2, Math.min(10, cpus().length))}`
  const work = mkdtempSync(join(tmpdir(), 'rolla-ffmpeg-'))
  const prefix = join(work, 'prefix')
  const licenses = join(work, 'licenses')
  mkdirSync(licenses)
  try {
    info(`Fetching x264 at ${X264.commit.slice(0, 10)}…`)
    const x264 = join(work, 'x264')
    run('git', ['init', '-q', x264])
    run('git', ['-C', x264, 'fetch', '-q', '--depth', '1', X264.repository, X264.commit])
    run('git', ['-C', x264, 'checkout', '-q', '--detach', 'FETCH_HEAD'])
    if (output('git', ['-C', x264, 'rev-parse', 'HEAD']).trim() !== X264.commit) die('The fetched x264 is not the pinned commit.')
    const sources = join(work, 'sources')
    mkdirSync(sources)
    // Every platform publishes this archive under the same name, so it must come out byte-identical:
    // line-ending conversion off (Git for Windows would write CRLF into it) and no compression (gzip
    // output differs between git builds).
    run('git', ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-C', x264, 'archive', '--format=tar', `--prefix=x264-${X264.commit}/`, '-o', join(sources, `x264-${X264.commit}.tar`), 'HEAD'])
    copyFileSync(join(x264, 'COPYING'), join(licenses, 'x264-COPYING'))

    info('Building x264…')
    sh(`./configure --prefix=${quote(posix(prefix))} ${X264_CONFIGURE.join(' ')} && make ${jobs} && make install`, x264)

    if (WINDOWS) {
      info(`Building zlib ${ZLIB.version}…`)
      const tarball = join(sources, `zlib-${ZLIB.version}.tar.gz`)
      await download(ZLIB.tarballUrl, tarball, { sha256: ZLIB.tarballSha256, label: `zlib ${ZLIB.version} source` })
      const zlib = join(work, 'zlib')
      mkdirSync(zlib)
      sh(`tar -xzf ${quote(posix(tarball))} -C ${quote(posix(zlib))} --strip-components=1 && make -f win32/Makefile.gcc ${jobs} libz.a && mkdir -p ${quote(posix(join(prefix, 'include')))} ${quote(posix(join(prefix, 'lib')))} && cp zlib.h zconf.h ${quote(posix(join(prefix, 'include')))} && cp libz.a ${quote(posix(join(prefix, 'lib')))}`, zlib)
      copyFileSync(join(zlib, 'LICENSE'), join(licenses, 'zlib-LICENSE'))
    }

    const tarball = join(work, 'ffmpeg.tar.xz')
    await download(FFMPEG.tarballUrl, tarball, { sha256: FFMPEG.tarballSha256, label: `FFmpeg ${FFMPEG.version} source` })
    copyFileSync(tarball, join(sources, `ffmpeg-${FFMPEG.version}.tar.xz`))
    const source = join(work, 'ffmpeg')
    mkdirSync(source)
    sh(`tar -xJf ${quote(posix(tarball))} -C ${quote(posix(source))} --strip-components=1`, work)

    info('Building ffmpeg (a few minutes)…')
    // FFmpeg finds x264 only through pkg-config. Rather than require it (and risk picking up
    // Homebrew's libraries), answer its questions about our x264 alone with a tiny stand-in.
    const pkgConfig = join(work, 'pkg-config')
    const x264Libs = WINDOWS ? '-lx264' : '-lx264 -lpthread -lm'
    writeFileSync(pkgConfig, [
      '#!/bin/sh',
      'for arg in "$@"; do case "$arg" in --version) echo 0.29.2; exit 0;; esac; done',
      'case " $* " in *" x264"*) ;; *) exit 1;; esac',
      'for arg in "$@"; do case "$arg" in',
      `  --cflags) echo "-I${posix(join(prefix, 'include'))}"; exit 0;;`,
      `  --libs) echo "-L${posix(join(prefix, 'lib'))} ${x264Libs}"; exit 0;;`,
      `  --modversion) sed -n 's/^Version: //p' "${posix(join(prefix, 'lib', 'pkgconfig', 'x264.pc'))}"; exit 0;;`,
      'esac; done',
      'exit 0',
      ''
    ].join('\n'), { mode: 0o755 })
    const configure = [...CONFIGURE, `--pkg-config=${posix(pkgConfig)}`, `--prefix=${posix(prefix)}`, `--extra-cflags=-I${posix(join(prefix, 'include'))}`, `--extra-ldflags=-L${posix(join(prefix, 'lib'))}`]
    if (MAC) configure.push(`--extra-cflags=-mmacosx-version-min=${MACOS_DEPLOYMENT_TARGET}`, `--extra-ldflags=-mmacosx-version-min=${MACOS_DEPLOYMENT_TARGET}`, '--extra-libs=-liconv')
    if (WINDOWS) configure.push('--extra-ldflags=-static')
    sh(`./configure ${configure.map(quote).join(' ')} && make ${jobs} ffmpeg${WINDOWS ? '.exe' : ''}`, source)

    const built = join(source, `ffmpeg${WINDOWS ? '.exe' : ''}`)
    const version = output(built, ['-hide_banner', '-version'])
    if (!version.startsWith('ffmpeg version')) die('The ffmpeg build finished but the binary does not run.')
    if (/nonfree|not legally redistributable/i.test(output(built, ['-hide_banner', '-L']))) die('The ffmpeg build contains nonfree parts.')
    if (!output(built, ['-hide_banner', '-encoders']).includes('libx264')) die('The ffmpeg build is missing the libx264 encoder.')
    const foreign = foreignLibraries(built)
    if (foreign.length) die(`ffmpeg links to libraries that are not part of the operating system: ${foreign.join(', ')}`)

    rmSync(paths.root, { recursive: true, force: true })
    rmSync(paths.sources, { recursive: true, force: true })
    mkdirSync(paths.root, { recursive: true })
    cpSync(licenses, paths.licenses, { recursive: true })
    cpSync(sources, paths.sources, { recursive: true })
    copyFileSync(built, paths.binary)
    copyFileSync(join(source, 'COPYING.GPLv2'), join(paths.licenses, 'FFmpeg-COPYING.GPLv2'))
    copyFileSync(join(source, 'LICENSE.md'), join(paths.licenses, 'FFmpeg-LICENSE.md'))
    writeFileSync(join(paths.licenses, 'FFmpeg-SOURCE.txt'), [
      'The ffmpeg program in this app is free software, licensed under the GNU General Public',
      'License version 2 or later (see FFmpeg-COPYING.GPLv2 and x264-COPYING). It was built from',
      'these unmodified sources:',
      '',
      `  FFmpeg ${FFMPEG.version}: ${FFMPEG.tarballUrl}`,
      `    sha256 ${FFMPEG.tarballSha256}`,
      `  x264: ${X264.repository} at commit ${X264.commit}`,
      ...(WINDOWS ? [`  zlib ${ZLIB.version}: ${ZLIB.tarballUrl}`, `    sha256 ${ZLIB.tarballSha256} (see zlib-LICENSE)`] : []),
      '',
      `for ${TARGET}, with: ./configure ${CONFIGURE.join(' ')}`,
      `      (x264: ./configure ${X264_CONFIGURE.join(' ')})`,
      ...(MAC ? [`      MACOSX_DEPLOYMENT_TARGET=${MACOS_DEPLOYMENT_TARGET}`] : []),
      ...(WINDOWS ? ['      in MSYS2\'s MINGW64 environment, linked with -static'] : []),
      '',
      'The build script is scripts/build-ffmpeg.mjs in the Rolla source repository. Copies of the',
      'exact source archives are published next to each Rolla download; you may also ask the',
      'Rolla maintainers for them, for at least three years after the release.',
      ''
    ].join('\n'))
    writeFileSync(paths.stamp, `${FFMPEG_STAMP}\n`)
    ok(`Built ffmpeg ${FFMPEG.version} with x264 → ${paths.binary}`)
    return paths
  } finally {
    // Windows can keep the new ffmpeg.exe locked for a moment (an antivirus scan), so retry, and
    // leave the temporary folder behind rather than fail a finished build.
    try { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }) } catch (error) { console.warn(`Could not remove the temporary folder ${work}: ${error.message}`) }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await buildFfmpeg().catch(error => die(error.message))
