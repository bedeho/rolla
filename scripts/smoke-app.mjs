#!/usr/bin/env node
// End-to-end check of the packaged Mac app, the way someone who downloads it would run it.
//
//   npm run smoke:app -- dist/Rolla-0.1.0-arm64.dmg               launch, render the UI, quit
//   npm run smoke:app -- dist/Rolla-0.1.0-arm64.dmg --library local-data/demo-library
//                                     also import that library (`npm run demo` makes one), wait
//                                     for every transcript, and stream a video, which exercises
//                                     the bundled ffmpeg, Whisper and model
//
// Accepts a .dmg (mounted read-only and copied out, like dragging to Applications) or a
// Rolla.app. Uses a throwaway data folder, so it never touches your own library, and fails on
// renderer errors. It drives the app through the Chrome DevTools Protocol.
import { cpSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fail, ok, info } from './lib/common.mjs'

const argv = process.argv.slice(2)
const libraryIndex = argv.indexOf('--library')
const library = libraryIndex >= 0 ? resolve(argv[libraryIndex + 1]) : null
const target = argv.find((value, index) => !value.startsWith('--') && index !== libraryIndex + 1)
if (!target) { fail('Pass the path to a Rolla .dmg or Rolla.app.'); process.exit(1) }

const work = mkdtempSync(join(tmpdir(), 'rolla-smoke-app-'))
let mountPoint = null
let child = null
const cleanup = () => {
  if (child && child.exitCode === null) child.kill()
  if (mountPoint) spawnSync('hdiutil', ['detach', mountPoint, '-quiet', '-force'])
  rmSync(work, { recursive: true, force: true })
}
const finish = (code, message) => { (code ? fail : ok)(message); cleanup(); process.exit(code) }
process.on('SIGINT', () => finish(130, 'Interrupted.'))
const timeoutMs = library ? 10 * 60_000 : 90_000
setTimeout(() => finish(1, `Timed out after ${timeoutMs / 1000}s.`), timeoutMs).unref()

let app = resolve(target)
if (app.endsWith('.dmg')) {
  mountPoint = join(work, 'mount')
  const attached = spawnSync('hdiutil', ['attach', app, '-nobrowse', '-readonly', '-mountpoint', mountPoint], { encoding: 'utf8' })
  if (attached.status !== 0) finish(1, `Could not mount ${app}: ${attached.stderr}`)
  const bundle = readdirSync(mountPoint).find(name => name.endsWith('.app'))
  if (!bundle) finish(1, 'The DMG has no .app in it.')
  if (!readdirSync(mountPoint).includes('Applications')) finish(1, 'The DMG has no Applications shortcut to drag the app onto.')
  info(`Copying ${bundle} out of the DMG…`)
  cpSync(join(mountPoint, bundle), join(work, bundle), { recursive: true, verbatimSymlinks: true })
  spawnSync('hdiutil', ['detach', mountPoint, '-quiet']); mountPoint = null
  app = join(work, bundle)
}
const verify = spawnSync('codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' })
if (verify.status !== 0) finish(1, `The app's code signature is invalid: ${verify.stderr}`)

const executable = join(app, 'Contents', 'MacOS', readdirSync(join(app, 'Contents', 'MacOS'))[0])
child = spawn(executable, ['--remote-debugging-port=0'], { env: { ...process.env, ROLLA_USER_DATA_DIR: join(work, 'data') }, stdio: ['ignore', 'pipe', 'pipe'] })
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
