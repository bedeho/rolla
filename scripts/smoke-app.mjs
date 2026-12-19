#!/usr/bin/env node
// End-to-end check of the packaged app, the way someone who downloads it would run it.
//
//   npm run smoke:app -- dist/Rolla-0.1.0-mac-arm64.pkg           launch, render the UI, quit
//   npm run smoke:app -- dist/Rolla-0.1.0-mac-arm64.pkg --library local-data/demo-library
//                                     also import that library (`npm run demo` makes one), wait
//                                     for every transcript, and stream a video, which exercises
//                                     the bundled ffmpeg and Whisper
//   npm run smoke:app -- dist/win-unpacked             Windows: the folder the installer installs
//   npm run smoke:app -- dist/linux-unpacked           Linux: the files the .deb contains
//   npm run smoke:app -- /Applications/Rolla.app --installed
//                                     an installed Rolla, with the speech model its installer
//                                     downloaded (CI installs the .pkg, the .deb and the Windows
//                                     installer, then runs this)
//
// Accepts a .pkg (its app is unpacked without installing anything), a Rolla.app, or an unpacked
// app folder such as those electron-builder leaves next to the Windows and Linux packages. Uses a
// throwaway data folder, so it never touches your own library, and fails on renderer errors. It
// drives the app through the Chrome DevTools Protocol. Without --installed, when the installer's
// speech model is not on this computer, the app uses the one `npm run setup` downloaded
// (WHISPER_CPP_MODEL).
import { closeSync, mkdtempSync, openSync, readSync, readdirSync, rmSync, statSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { WHISPER_MODEL, fail, ok, info, whisperPaths } from './lib/common.mjs'
import { installedModelDir } from './lib/installer.mjs'

const argv = process.argv.slice(2)
const libraryIndex = argv.indexOf('--library')
const library = libraryIndex >= 0 ? resolve(argv[libraryIndex + 1]) : null
const installed = argv.includes('--installed')
const target = argv.find((value, index) => !value.startsWith('--') && index !== libraryIndex + 1)
if (!target) { fail('Pass the path to a Rolla .pkg, Rolla.app or unpacked app folder.'); process.exit(1) }

const work = mkdtempSync(join(tmpdir(), 'rolla-smoke-app-'))
let child = null
const cleanup = () => {
  if (child && child.exitCode === null) child.kill()
  // The app may still be writing its data as it exits.
  try { rmSync(work, { recursive: true, force: true, maxRetries: 5 }) } catch (error) { console.warn(`Could not remove ${work}: ${error.message}`) }
}
const finish = (code, message) => { (code ? fail : ok)(message); cleanup(); process.exit(code) }
process.on('SIGINT', () => finish(130, 'Interrupted.'))
const timeoutMs = library ? 10 * 60_000 : 90_000
setTimeout(() => finish(1, `Timed out after ${timeoutMs / 1000}s.`), timeoutMs).unref()

let app = resolve(target)
if (app.endsWith('.pkg')) {
  // The app as the .pkg would install it, without installing it (or running its postinstall).
  info(`Unpacking ${app}…`)
  const expanded = join(work, 'pkg')
  const unpacked = spawnSync('pkgutil', ['--expand-full', app, expanded], { encoding: 'utf8' })
  if (unpacked.status !== 0) finish(1, `Could not unpack ${app}: ${unpacked.stderr}`)
  const component = readdirSync(expanded).find(name => name.endsWith('.pkg') && existsSync(join(expanded, name, 'Payload', 'Rolla.app')))
  if (!component) finish(1, 'The .pkg has no Rolla.app in it.')
  const scripts = join(expanded, component, 'Scripts')
  for (const name of ['rolla-postinstall', 'install-whisper-model.sh', 'whisper-model.conf']) if (!existsSync(join(scripts, name))) finish(1, `The .pkg is missing its ${name} script.`)
  app = join(expanded, component, 'Payload', 'Rolla.app')
}
let executable
if (app.endsWith('.app')) {
  const verify = spawnSync('codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' })
  if (verify.status !== 0) finish(1, `The app's code signature is invalid: ${verify.stderr}`)
  executable = join(app, 'Contents', 'MacOS', readdirSync(join(app, 'Contents', 'MacOS'))[0])
} else {
  executable = [join(app, 'Rolla.exe'), join(app, 'rolla')].find(path => existsSync(path))
  if (!executable) finish(1, `No Rolla executable in ${app}.`)
  const resources = join(app, 'resources')
  for (const name of process.platform === 'win32' ? ['ffmpeg/ffmpeg.exe', 'whisper/source/main.exe'] : ['ffmpeg/ffmpeg', 'whisper/source/main']) if (!existsSync(join(resources, name))) finish(1, `The app is missing resources/${name}.`)
  if (!existsSync(join(resources, 'app-update.yml'))) finish(1, 'The app is missing resources/app-update.yml, which the auto-updater reads.')
}
// The window icon is read from inside the app (src/main/index.ts); Linux shows it in the taskbar.
const asar = app.endsWith('.app') ? join(app, 'Contents', 'Resources', 'app.asar') : join(app, 'resources', 'app.asar')
if (!asarHas(asar, ['resources', 'icon.png'])) finish(1, 'The app is missing resources/icon.png, its window icon.')

const env = { ...process.env, ROLLA_USER_DATA_DIR: join(work, 'data'), ROLLA_DISABLE_UPDATES: '1' }
// The model the app will use: the one inside it (the AppImage), or the one its installer downloaded.
const resourcesDir = app.endsWith('.app') ? join(app, 'Contents', 'Resources') : join(app, 'resources')
const appModel = [join(resourcesDir, 'whisper', 'models', WHISPER_MODEL.file), join(installedModelDir(), WHISPER_MODEL.file)].find(path => existsSync(path))
if (installed) {
  delete env.WHISPER_CPP_MODEL
  if (!appModel) finish(1, `The speech model is not installed: no ${join(installedModelDir(), WHISPER_MODEL.file)}.`)
  if (statSync(appModel).size !== WHISPER_MODEL.bytes) finish(1, `The installed speech model ${appModel} is ${statSync(appModel).size} bytes, not ${WHISPER_MODEL.bytes}.`)
  ok(`The speech model is installed: ${appModel}`)
} else if (!env.WHISPER_CPP_MODEL && !appModel && existsSync(whisperPaths().model)) {
  info(`No installed speech model on this computer, so the app uses ${whisperPaths().model} (npm run setup).`)
  env.WHISPER_CPP_MODEL = whisperPaths().model
}
// Chromium's sandbox needs a setuid helper that an unpacked folder (and CI) does not have.
const args = ['--remote-debugging-port=0', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])]
child = spawn(executable, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
child.on('exit', code => finish(1, `The app exited early (code ${code}).`))
let output = ''
const port = await new Promise(resolvePort => {
  const read = chunk => { output += chunk; const match = output.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//); if (match) resolvePort(Number(match[1])) }
  child.stderr.on('data', read); child.stdout.on('data', read)
})

let page
for (let i = 0; i < 100 && !page; i++) {
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json()).catch(() => [])
  page = targets.find(item => item.type === 'page' && item.url.endsWith('index.html'))
  if (!page) await new Promise(r => setTimeout(r, 200))
}
if (!page) finish(1, 'The app did not open its window.')

const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolveOpen, reject) => { socket.onopen = resolveOpen; socket.onerror = reject })
let nextId = 1
const pending = new Map()
const rendererErrors = []
socket.onmessage = event => {
  const message = JSON.parse(event.data)
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); return }
  if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') rendererErrors.push(message.params.args.map(arg => arg.value ?? arg.description).join(' '))
  if (message.method === 'Runtime.exceptionThrown') rendererErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') rendererErrors.push(message.params.entry.text)
}
const send = (method, params = {}) => new Promise(resolveSend => { const id = nextId++; pending.set(id, resolveSend); socket.send(JSON.stringify({ id, method, params })) })
const evaluate = async expression => {
  const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}
await send('Runtime.enable'); await send('Log.enable')

try {
  let rendered = 0
  for (let i = 0; i < 50 && !rendered; i++) { await new Promise(r => setTimeout(r, 200)); rendered = await evaluate("document.getElementById('root')?.childElementCount ?? 0") }
  if (!rendered) finish(1, 'The window opened but the UI did not render.')
  if (!(await evaluate("typeof window.rolla === 'object'"))) finish(1, 'The preload API (window.rolla) is missing.')
  const status = await evaluate('window.rolla.app.status()')
  if ('speechModel' in status) finish(1, 'The app reports a speech model download, which it should never do.')
  ok('The packaged app starts and renders')

  if (library) {
    const folders = readdirSync(library).map(name => join(library, name)).filter(path => statSync(path).isDirectory())
    await evaluate(`(async () => { const previews = await window.rolla.library.previewFolders(${JSON.stringify(folders)}); await window.rolla.library.queueFolders(previews.map(p => ({ folder: p.folder, title: p.title }))) })()`)
    info(`Importing ${folders.length} instructional folder(s)…`)
    let videos
    for (;;) {
      await new Promise(r => setTimeout(r, 2000))
      const state = await evaluate(`(async () => { const { videos } = await window.rolla.library.list(); const inspections = await window.rolla.library.inspections(videos.map(v => v.id)); const imports = await window.rolla.library.imports(); return { imports: imports.map(j => j.status), videos: videos.map(v => ({ id: v.id, title: v.title, stage: v.stage, error: v.error, origin: v.transcriptOrigin, segments: inspections.find(i => i.videoId === v.id)?.transcriptSegments ?? 0 })) } })()`)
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
  finish(1, `Smoke test failed: ${error.stack || error}\n${output.slice(-2000)}`)
}

/** Whether the app.asar archive at `path` contains the file at `parts`, read from its JSON header. */
function asarHas(path, parts) {
  const fd = openSync(path, 'r')
  try {
    // The header: a 16-byte prefix whose last four bytes give the length of the JSON that follows.
    const prefix = Buffer.alloc(16); readSync(fd, prefix, 0, 16, 0)
    const json = Buffer.alloc(prefix.readUInt32LE(12)); readSync(fd, json, 0, json.length, 16)
    let node = JSON.parse(json.toString('utf8'))
    for (const part of parts) node = node?.files?.[part]
    return Boolean(node && !node.files)
  } finally { closeSync(fd) }
}
