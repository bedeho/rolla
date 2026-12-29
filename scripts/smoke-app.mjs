#!/usr/bin/env node
// End-to-end check of the packaged app, the way someone who downloads it would run it.
//
//   npm run smoke:app -- dist/Rolla-0.1.0-mac-arm64.dmg           launch, render the UI, quit
//   npm run smoke:app -- dist/Rolla-0.1.0-mac-arm64.dmg --library local-data/demo-library
//                                     also import that library (`npm run demo` makes one), wait
//                                     for every transcript, and stream a video, which exercises
//                                     the bundled ffmpeg and Whisper
//   npm run smoke:app -- dist/win-unpacked             Windows: the folder the installer installs
//   npm run smoke:app -- dist/linux-unpacked           Linux: the files the .deb contains
//   npm run smoke:app -- /Applications/Rolla.app
//                                     an installed Rolla (CI installs the .dmg, the .deb and the
//                                     Windows installer, then runs this)
//   npm run smoke:app -- "C:\\Program Files\\WindowsApps\\<package>\\app"
//                                     the installed Microsoft Store package (scripts/store-test.ps1)
//
// Accepts a .dmg (its app is run from the opened disk image, without installing anything), a Rolla.app, or an unpacked
// app folder such as those electron-builder leaves next to the Windows and Linux packages. Uses a
// throwaway data folder, so it never touches your own library, and fails on renderer errors. The Store's Rolla
// is tested with the folder Windows gives it, and only where it has no library there yet. The app
// must transcribe with the speech model inside it. Drives the app through the Chrome DevTools Protocol.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { APP } from './lib/app-config.mjs'
import { WHISPER_MODEL, fail, ok, info } from './lib/common.mjs'
import { appExecutable, launchApp, readAsarFile } from './lib/app-driver.mjs'
import { YTDLP_PROGRAMS, startYtdlp } from './lib/ytdlp.mjs'
import disclaimer from './lib/disclaimer.cjs'

const argv = process.argv.slice(2)
const libraryIndex = argv.indexOf('--library')
const library = libraryIndex >= 0 ? resolve(argv[libraryIndex + 1]) : null
const target = argv.find((value, index) => !value.startsWith('--') && (libraryIndex < 0 || index !== libraryIndex + 1))
if (!target) { fail('Pass the path to a Rolla .dmg, Rolla.app or unpacked app folder.'); process.exit(1) }

const work = mkdtempSync(join(tmpdir(), 'rolla-smoke-app-'))
let child = null
let mounted = null
/** The Store's Rolla: its own data folder, once this test has found it empty. */
let ownData = null
/**
 * Whether the app is still there: its own process (one that has exited but isn't collected yet is a
 * "Z") or, when it runs from a .dmg, any of its helper processes, which can outlive it for a moment.
 */
const appRunning = () => {
  if (mounted && spawnSync('pgrep', ['-f', `${mounted}/${APP.name}.app/`]).status === 0) return true
  const { stdout } = spawnSync('ps', ['-o', 'stat=', '-p', String(child.pid)], { encoding: 'utf8' })
  return Boolean(stdout?.trim()) && !stdout.trim().startsWith('Z')
}
/**
 * Quits the app and waits until it has: it stops its background work first, and ejecting a .dmg it
 * still runs from leaves it spinning, using every core and starving whatever is tested next. finish() ends this
 * process, so this waits without returning to the event loop.
 */
const quitApp = () => {
  if (!child || child.exitCode !== null) return
  child.kill()
  // On Windows kill() ends the process at once.
  if (process.platform === 'win32') return
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (const end = Date.now() + 20_000; Date.now() < end; Atomics.wait(pause, 0, 0, 100)) if (!appRunning()) return
  console.warn('The app did not quit within 20 seconds, so it was stopped.')
  child.kill('SIGKILL')
  if (mounted) spawnSync('pkill', ['-9', '-f', `${mounted}/${APP.name}.app/`])
}
const cleanup = () => {
  quitApp()
  if (mounted) spawnSync('hdiutil', ['detach', mounted, '-force'], { stdio: 'ignore' })
  // The app may still be writing its data as it exits.
  if (ownData) try { rmSync(ownData, { recursive: true, force: true, maxRetries: 5 }) } catch (error) { console.warn(`Could not remove ${ownData}: ${error.message}`) }
  try { rmSync(work, { recursive: true, force: true, maxRetries: 5 }) } catch (error) { console.warn(`Could not remove ${work}: ${error.message}`) }
}
const finish = (code, message) => { (code ? fail : ok)(message); cleanup(); process.exit(code) }
process.on('SIGINT', () => finish(130, 'Interrupted.'))
const timeoutMs = library ? 10 * 60_000 : 90_000
setTimeout(() => { reportProgress(); finish(1, `Timed out after ${timeoutMs / 1000}s.`) }, timeoutMs).unref()

/** What a run that timed out was doing: the import's state, the app's logs and the busiest processes. */
let progress = null
function reportProgress() {
  if (progress) info(`Last seen: ${JSON.stringify(progress)}`)
  const logs = join(ownData ?? join(work, 'data'), 'logs')
  for (const name of existsSync(logs) ? readdirSync(logs) : []) {
    try { info(`${name}:\n${readFileSync(join(logs, name), 'utf8').slice(-3000)}`) } catch (error) { info(`${name}: ${error.message}`) }
  }
  if (process.platform !== 'win32') {
    const [header, ...rows] = (spawnSync('ps', ['-Ao', 'pid,ppid,pcpu,etime,comm'], { encoding: 'utf8' }).stdout ?? '').trim().split('\n')
    const cpu = row => Number(row.trim().split(/\s+/)[2]) || 0
    info(`Busiest processes:\n${[header, ...rows.sort((a, b) => cpu(b) - cpu(a)).slice(0, 12)].join('\n')}`)
  }
}

let app = resolve(target)
if (app.endsWith('.dmg')) {
  // The window people see when they open the .dmg: Rolla, the Applications folder to drag it to,
  // Rolla's icon on the volume and the background (electron-builder.yml).
  info(`Opening ${app}…`)
  const mountPoint = join(work, 'dmg')
  const attached = spawnSync('hdiutil', ['attach', app, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mountPoint], { encoding: 'utf8' })
  if (attached.status !== 0) finish(1, `Could not open ${app}: ${attached.stderr}`)
  mounted = mountPoint
  // The window's layout is in .DS_Store; the background is .background.tiff (both sizes in one file).
  const missing = [`${APP.name}.app`, 'Applications', '.VolumeIcon.icns', '.background.tiff', '.DS_Store'].filter(name => !existsSync(join(mountPoint, name)))
  if (missing.length) finish(1, `The .dmg is missing ${missing.join(', ')}.`)
  app = join(mountPoint, `${APP.name}.app`)
}
const executable = appExecutable(app)
if (!executable) finish(1, `No Rolla executable in ${app}.`)
if (app.endsWith('.app')) {
  const verify = spawnSync('codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' })
  if (verify.status !== 0) finish(1, `The app's code signature is invalid: ${verify.stderr}`)
} else {
  const resources = join(app, 'resources')
  for (const name of process.platform === 'win32' ? ['ffmpeg/ffmpeg.exe', 'whisper/source/main.exe'] : ['ffmpeg/ffmpeg', 'whisper/source/main']) if (!existsSync(join(resources, name))) finish(1, `The app is missing resources/${name}.`)
}
// The window icon is read from inside the app (src/main/index.ts); Linux shows it in the taskbar.
const asar = app.endsWith('.app') ? join(app, 'Contents', 'Resources', 'app.asar') : join(app, 'resources', 'app.asar')
// A build that updates itself has the file the auto-updater reads, and one that doesn't has none (scripts/lib/packaging.mjs).
const { rollaUpdates, rollaStore } = JSON.parse(readAsarFile(asar, ['package.json']))
const followsReleases = rollaUpdates !== 'off'
if (existsSync(join(dirname(asar), 'app-update.yml')) !== followsReleases) finish(1, followsReleases ? 'The app is missing app-update.yml, which the auto-updater reads.' : 'The app was built without updates, but has an app-update.yml.')
if (!readAsarFile(asar, ['resources', 'icon.png'])) finish(1, 'The app is missing resources/icon.png, its window icon.')

const env = { ...process.env, ROLLA_USER_DATA_DIR: join(work, 'data'), ROLLA_DISABLE_UPDATES: '1' }
// Off the screen of whoever runs it. CI opens a real window; so does ROLLA_HIDE_WINDOW=0.
if (!process.env.CI) env.ROLLA_HIDE_WINDOW ??= '1'
if (rollaStore) {
  if (followsReleases) finish(1, 'The Store package updates itself, which is the Store\'s to do.')
  const folder = join(process.env.LOCALAPPDATA, 'Packages', rollaStore, 'LocalState', APP.name)
  if (existsSync(folder)) finish(1, `The Store's Rolla already has data in ${folder}, which this test would delete.`)
  ownData = folder
  delete env.ROLLA_USER_DATA_DIR
}
disclaimer.agreeToDisclaimer(ownData ?? join(work, 'data'))
const resourcesDir = app.endsWith('.app') ? join(app, 'Contents', 'Resources') : join(app, 'resources')
const model = join(resourcesDir, 'whisper', 'models', WHISPER_MODEL.file)
if (!existsSync(model)) finish(1, `The app is missing its speech model: no ${model}.`)
if (statSync(model).size !== WHISPER_MODEL.bytes) finish(1, `The speech model ${model} is ${statSync(model).size} bytes, not ${WHISPER_MODEL.bytes}.`)
ok('The app carries its speech model')
delete env.WHISPER_CPP_MODEL
// yt-dlp, which downloads YouTube videos, must start from inside the app.
const ytdlp = join(resourcesDir, 'yt-dlp', YTDLP_PROGRAMS[process.platform])
if (!existsSync(ytdlp)) finish(1, `The app is missing ${ytdlp}.`)
const { version, problem } = startYtdlp(ytdlp, rollaStore ? executable : null)
if (!version) finish(1, `The yt-dlp inside the app does not run: ${problem}`)
ok(`yt-dlp ${version} runs from inside the app`)
let evaluate, rendererErrors, output
try {
  ({ child, evaluate, rendererErrors, output } = await launchApp(executable, env, { onExit: code => finish(1, `The app exited early (code ${code}).`) }))
} catch (error) { finish(1, error.message) }

try {
  if (!(await evaluate("typeof window.rolla === 'object'"))) finish(1, 'The preload API (window.rolla) is missing.')
  const status = await evaluate('window.rolla.app.status()')
  if ('speechModel' in status) finish(1, 'The app reports a speech model download, which it should never do.')
  ok('The packaged app starts and renders')
  if (rollaStore) {
    if (!existsSync(join(ownData, 'library.sqlite'))) finish(1, `The Store's Rolla keeps its library somewhere else than ${ownData}.`)
    ok('It keeps its library in the folder Windows gives it')
  }

  if (library) {
    const folders = readdirSync(library).map(name => join(library, name)).filter(path => statSync(path).isDirectory())
    await evaluate(`(async () => { const previews = await window.rolla.library.previewFolders(${JSON.stringify(folders)}); await window.rolla.library.queueFolders(previews.map(p => ({ folder: p.folder, title: p.title }))) })()`)
    info(`Importing ${folders.length} instructional folder(s)…`)
    let videos
    for (;;) {
      await new Promise(r => setTimeout(r, 2000))
      const state = await evaluate(`(async () => { const { videos } = await window.rolla.library.list(); const inspections = await window.rolla.library.inspections(videos.map(v => v.id)); const imports = await window.rolla.library.imports(); return { imports: imports.map(j => j.status), videos: videos.map(v => ({ id: v.id, title: v.title, stage: v.stage, error: v.error, origin: v.transcriptOrigin, segments: inspections.find(i => i.videoId === v.id)?.transcriptSegments ?? 0 })) } })()`)
      progress = state
      const importsDone = state.imports.length && state.imports.every(status => !['queued', 'running'].includes(status))
      if (!importsDone || !state.videos.length || !state.videos.every(v => ['ready', 'warning', 'failed', 'cancelled'].includes(v.stage))) continue
      const broken = state.videos.filter(v => v.stage !== 'ready' || v.segments === 0)
      if (broken.length) finish(1, `Some videos did not get a transcript:\n${broken.map(v => `  ${v.title}: ${v.stage}${v.error ? ` (${v.error})` : ''}`).join('\n')}`)
      videos = state.videos
      break
    }
    ok(`Transcribed ${videos.length} videos: ${videos.map(v => `${v.title} (${v.origin}, ${v.segments} segments)`).join('; ')}`)
    if (!videos.some(v => v.origin === 'local_whisper')) finish(1, 'No video was transcribed by the bundled Whisper; the demo library should include one without subtitles.')
    // The app plays videos through a <video> element; that request makes the bundled ffmpeg
    // transcode the source with x264 on the fly.
    const playback = await evaluate(`new Promise(resolve => { const video = document.createElement('video'); video.muted = true; const timer = setTimeout(() => resolve({ ok: false, reason: 'timeout', state: video.readyState }), 30000); video.onloadeddata = () => { clearTimeout(timer); resolve({ ok: true, width: video.videoWidth, height: video.videoHeight }); video.removeAttribute('src'); video.load() }; video.onerror = () => { clearTimeout(timer); resolve({ ok: false, reason: video.error?.message || 'error' }) }; video.src = 'rolla-media://playback/${encodeURIComponent(videos[0].id)}?start=0' })`)
    if (!playback.ok) finish(1, `Video playback failed: ${playback.reason}`)
    ok(`Video playback works through the bundled ffmpeg (${playback.width}×${playback.height})`)
  }

  if (rendererErrors.length) finish(1, `The renderer logged errors:\n  ${rendererErrors.join('\n  ')}`)
  finish(0, 'Packaged app passed.')
} catch (error) {
  finish(1, `Smoke test failed: ${error.stack || error}\n${output().slice(-2000)}`)
}
