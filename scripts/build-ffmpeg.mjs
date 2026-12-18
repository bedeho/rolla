#!/usr/bin/env node
// Builds the ffmpeg that ships inside the packaged Mac app, into resources/ffmpeg/.
//
//   node scripts/build-ffmpeg.mjs        (run for you by `npm run dist`)
//
// Why not ffmpeg-static's binary? It is built with --enable-nonfree and reports itself as
// "not legally redistributable", which is fine for development on your own machine but not
// for an app other people download. This builds FFmpeg (GPL) with x264 from pinned sources,
// with no nonfree parts and no external libraries beyond what macOS provides, and writes
// the licences and exact source locations next to it (GPL obligations travel with the app).
// Takes about 5 minutes; it is skipped when the pinned build is already there.
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { FFMPEG, FFMPEG_STAMP, MACOS_DEPLOYMENT_TARGET, X264, commandWorks, download, fail, ffmpegBuildPaths, hint, info, nativeBuildEnv, ok } from './lib/common.mjs'

const CONFIGURE = [
  '--enable-gpl', '--enable-libx264',
  // Only system libraries, so the binary runs on any Mac. Autodetect would otherwise pick up
  // whatever Homebrew has installed and link it dynamically.
  '--disable-autodetect', '--enable-zlib', '--enable-bzlib', '--enable-iconv',
  '--disable-doc', '--disable-ffplay', '--disable-ffprobe', '--disable-network', '--disable-debug',
  '--pkg-config-flags=--static'
]

function die(message, ...hints) { fail(message); for (const line of hints) hint(line); process.exit(1) }
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: nativeBuildEnv(), ...options })
  if (result.error) die(`Could not run ${command}: ${result.error.message}`)
  if (result.status !== 0) die(`\`${command} ${args.join(' ')}\` exited with code ${result.status}.`)
}
const output = (command, args) => spawnSync(command, args, { encoding: 'utf8' }).stdout ?? ''

export function bundledFfmpegReady(paths = ffmpegBuildPaths()) {
  return existsSync(paths.binary) && existsSync(paths.sources) && existsSync(paths.stamp) && readFileSync(paths.stamp, 'utf8').trim() === FFMPEG_STAMP && commandWorks(paths.binary, ['-hide_banner', '-version'])
}

export async function buildFfmpeg() {
  const paths = ffmpegBuildPaths()
  if (bundledFfmpegReady(paths)) { ok(`ffmpeg ${FFMPEG.version} for the app already built`); return paths }
  for (const tool of ['make', 'git', 'tar']) if (!commandWorks(tool)) die(`\`${tool}\` was not found; it is needed to build ffmpeg.`, 'macOS: run `xcode-select --install`.')

  const jobs = `-j${Math.max(2, Math.min(10, cpus().length))}`
  const work = mkdtempSync(join(tmpdir(), 'rolla-ffmpeg-'))
  const prefix = join(work, 'prefix')
  try {
    info(`Fetching x264 at ${X264.commit.slice(0, 10)}…`)
    const x264 = join(work, 'x264')
    run('git', ['init', '-q', x264])
    run('git', ['-C', x264, 'fetch', '-q', '--depth', '1', X264.repository, X264.commit])
    run('git', ['-C', x264, 'checkout', '-q', '--detach', 'FETCH_HEAD'])
    if (output('git', ['-C', x264, 'rev-parse', 'HEAD']).trim() !== X264.commit) die('The fetched x264 is not the pinned commit.')
    const sources = join(work, 'sources')
    mkdirSync(sources)
    run('git', ['-C', x264, 'archive', '--format=tar.gz', `--prefix=x264-${X264.commit}/`, '-o', join(sources, `x264-${X264.commit}.tar.gz`), 'HEAD'])

    info('Building x264…')
    run('./configure', [`--prefix=${prefix}`, '--enable-static', '--enable-pic', '--disable-cli', '--disable-opencl'], { cwd: x264 })
    run('make', [jobs], { cwd: x264 })
    run('make', ['install'], { cwd: x264 })

    const tarball = join(work, 'ffmpeg.tar.xz')
    await download(FFMPEG.tarballUrl, tarball, { sha256: FFMPEG.tarballSha256, label: `FFmpeg ${FFMPEG.version} source` })
    copyFileSync(tarball, join(sources, `ffmpeg-${FFMPEG.version}.tar.xz`))
    const source = join(work, 'ffmpeg')
    mkdirSync(source)
    run('tar', ['-xJf', tarball, '-C', source, '--strip-components=1'])

    info('Building ffmpeg (a few minutes)…')
    // FFmpeg finds x264 only through pkg-config. Rather than require it (and risk picking up
    // Homebrew's libraries), answer its questions about our x264 alone with a tiny stand-in.
    const pkgConfig = join(work, 'pkg-config')
    writeFileSync(pkgConfig, [
      '#!/bin/sh',
      'for arg in "$@"; do case "$arg" in --version) echo 0.29.2; exit 0;; esac; done',
      'case " $* " in *" x264"*) ;; *) exit 1;; esac',
      'for arg in "$@"; do case "$arg" in',
      `  --cflags) echo "-I${join(prefix, 'include')}"; exit 0;;`,
      `  --libs) echo "-L${join(prefix, 'lib')} -lx264 -lpthread -lm"; exit 0;;`,
      `  --modversion) sed -n 's/^Version: //p' "${join(prefix, 'lib', 'pkgconfig', 'x264.pc')}"; exit 0;;`,
      'esac; done',
      'exit 0',
      ''
    ].join('\n'), { mode: 0o755 })
    const env = nativeBuildEnv()
    const configure = [...CONFIGURE, `--pkg-config=${pkgConfig}`, `--prefix=${prefix}`, `--extra-cflags=-I${join(prefix, 'include')}`, `--extra-ldflags=-L${join(prefix, 'lib')}`]
    if (process.platform === 'darwin') configure.push(`--extra-cflags=-mmacosx-version-min=${MACOS_DEPLOYMENT_TARGET}`, `--extra-ldflags=-mmacosx-version-min=${MACOS_DEPLOYMENT_TARGET}`, '--extra-libs=-liconv')
    run('./configure', configure, { cwd: source, env })
    run('make', [jobs, 'ffmpeg'], { cwd: source, env })

    const built = join(source, 'ffmpeg')
    const version = output(built, ['-hide_banner', '-version'])
    if (!version.startsWith('ffmpeg version')) die('The ffmpeg build finished but the binary does not run.')
    if (/nonfree|not legally redistributable/i.test(output(built, ['-hide_banner', '-L']))) die('The ffmpeg build contains nonfree parts.')
    if (!output(built, ['-hide_banner', '-encoders']).includes('libx264')) die('The ffmpeg build is missing the libx264 encoder.')
    if (process.platform === 'darwin') {
      const foreign = output('otool', ['-L', built]).split('\n').slice(1).map(line => line.trim().split(' ')[0]).filter(lib => lib && !lib.startsWith('/usr/lib/') && !lib.startsWith('/System/'))
      if (foreign.length) die(`ffmpeg links to libraries that are not part of macOS: ${foreign.join(', ')}`)
    }

    rmSync(paths.root, { recursive: true, force: true })
    rmSync(paths.sources, { recursive: true, force: true })
    mkdirSync(paths.licenses, { recursive: true })
    cpSync(sources, paths.sources, { recursive: true })
    copyFileSync(built, paths.binary)
    copyFileSync(join(source, 'COPYING.GPLv2'), join(paths.licenses, 'FFmpeg-COPYING.GPLv2'))
    copyFileSync(join(source, 'LICENSE.md'), join(paths.licenses, 'FFmpeg-LICENSE.md'))
    copyFileSync(join(x264, 'COPYING'), join(paths.licenses, 'x264-COPYING'))
    writeFileSync(join(paths.licenses, 'FFmpeg-SOURCE.txt'), [
      'The ffmpeg program in this app is free software, licensed under the GNU General Public',
      'License version 2 or later (see FFmpeg-COPYING.GPLv2 and x264-COPYING). It was built from',
      'these unmodified sources:',
      '',
      `  FFmpeg ${FFMPEG.version}: ${FFMPEG.tarballUrl}`,
      `    sha256 ${FFMPEG.tarballSha256}`,
      `  x264: ${X264.repository} at commit ${X264.commit}`,
      '',
      `with: ./configure ${CONFIGURE.join(' ')}`,
      `      (x264: ./configure --enable-static --enable-pic --disable-cli --disable-opencl)`,
      `      MACOSX_DEPLOYMENT_TARGET=${MACOS_DEPLOYMENT_TARGET}`,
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
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await buildFfmpeg().catch(error => die(error.message))
