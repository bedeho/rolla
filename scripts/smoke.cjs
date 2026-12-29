// End-to-end smoke test of the production build. Run after `npm run build`:
//
//   npm run smoke                                   launch, render the UI, quit
//   SMOKE_LIBRARY=local-data/demo-library npm run smoke
//                                                   also import every instructional folder in that
//                                                   library and wait until each video has a transcript,
//                                                   then play one and jump around in it
//   SMOKE_SCREENSHOT=shot.png                       also save a PNG of the library view at the end
//
// It runs the real app (out/main/index.js) with a throwaway data folder, so it never
// touches your own library or settings, and fails on renderer errors such as CSP violations.
const { app } = require('electron')
const { mkdtempSync, readdirSync, rmSync, statSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const root = resolve(__dirname, '..')
const userData = mkdtempSync(join(tmpdir(), 'rolla-smoke-'))
const library = process.env.SMOKE_LIBRARY ? resolve(root, process.env.SMOKE_LIBRARY) : null
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS || (library ? 10 * 60_000 : 60_000))
const rendererErrors = []
let finished = false

// Not app.setPath(): the app sets the folder itself as it starts, and would open your own library.
process.env.ROLLA_USER_DATA_DIR = userData
// Off the screen of whoever runs it. CI opens a real window; so does ROLLA_HIDE_WINDOW=0.
if (!process.env.CI) process.env.ROLLA_HIDE_WINDOW ??= '1'
const finish = (code, message) => {
  if (finished) return
  finished = true
  console[code ? 'error' : 'log'](`[smoke] ${message}`)
  try { rmSync(userData, { recursive: true, force: true }) } catch { /* best effort */ }
  app.exit(code)
}
setTimeout(() => finish(1, `Timed out after ${Math.round(timeoutMs / 1000)}s.`), timeoutMs).unref()
process.on('uncaughtException', error => finish(1, `Main process error: ${error.stack || error}`))

app.on('browser-window-created', (_event, window) => {
  const contents = window.webContents
  contents.on('console-message', event => { if (event.level === 'error') rendererErrors.push(event.message) })
  contents.on('render-process-gone', (_e, details) => finish(1, `Renderer crashed: ${details.reason}`))
  contents.once('did-fail-load', (_e, code, description) => finish(1, `Renderer failed to load: ${code} ${description}`))
  contents.once('did-finish-load', async () => {
    try {
      const evaluate = code => contents.executeJavaScript(code, true)
      // Give React a moment to mount.
      let rendered = 0
      for (let i = 0; i < 50 && !rendered; i++) { await new Promise(r => setTimeout(r, 200)); rendered = await evaluate("document.getElementById('root')?.childElementCount ?? 0") }
      if (!rendered) return finish(1, 'The renderer loaded but React did not render anything.')
      if (!(await evaluate("typeof window.rolla === 'object'"))) return finish(1, 'The preload API (window.rolla) is missing.')
      console.log('[smoke] UI rendered')

      // A new data folder opens on the first-run notice: agree through it, as a person would.
      if (!(await evaluate("Boolean(document.querySelector('.first-run'))"))) return finish(1, 'The first-run notice (the disclaimer) was not shown.')
      await evaluate("[...document.querySelectorAll('.first-run button')].find(b => b.textContent === 'Agree and continue').click()")
      let opened = false
      // Asked only when a server is set with ROLLA_CREDITS_URL: a smoke test is nobody using Rolla.
      const dontShare = "document.querySelector('.sharing-buttons button:not(:disabled)')?.click()" // The first of the two.
      for (let i = 0; i < 50 && !opened; i++) { await new Promise(r => setTimeout(r, 200)); await evaluate(dontShare); opened = await evaluate("Boolean(document.querySelector('.topbar')) && !document.querySelector('.first-run')") }
      if (!opened) return finish(1, 'Agreeing to the disclaimer did not open the app.')
      if (!(await evaluate('window.rolla.legal.status()')).accepted) return finish(1, 'Agreeing to the disclaimer was not saved.')
      console.log('[smoke] Disclaimer agreed to; the app opened')

      if (library) {
        const folders = readdirSync(library).map(name => join(library, name)).filter(path => statSync(path).isDirectory())
        if (!folders.length) return finish(1, `No instructional folders found in ${library}.`)
        await evaluate(`(async () => { const previews = await window.rolla.library.previewFolders(${JSON.stringify(folders)}); await window.rolla.library.queueFolders(previews.map(p => ({ folder: p.folder, title: p.title }))) })()`)
        console.log(`[smoke] Importing ${folders.length} instructional folder(s)…`)
        let lastReport = ''
        for (;;) {
          await new Promise(r => setTimeout(r, 2000))
          const state = await evaluate(`(async () => { const { videos } = await window.rolla.library.list(); const inspections = await window.rolla.library.inspections(videos.map(v => v.id)); const imports = await window.rolla.library.imports(); return { imports: imports.map(j => j.status), videos: videos.map(v => ({ title: v.title, stage: v.stage, error: v.error, origin: v.transcriptOrigin, segments: inspections.find(i => i.videoId === v.id)?.transcriptSegments ?? 0 })) } })()`)
          const report = state.videos.map(v => `${v.title}: ${v.stage}`).join(', ')
          if (report && report !== lastReport) { console.log(`[smoke]   ${report}`); lastReport = report }
          const importsDone = state.imports.length && state.imports.every(status => !['queued', 'running'].includes(status))
          const settled = ['ready', 'warning', 'failed', 'cancelled']
          if (!importsDone || !state.videos.length || !state.videos.every(v => settled.includes(v.stage))) continue
          const broken = state.videos.filter(v => v.stage !== 'ready' || v.segments === 0)
          if (broken.length) return finish(1, `Some videos did not get a transcript:\n${broken.map(v => `  ${v.title}: ${v.stage}${v.error ? ` (${v.error})` : ''}, ${v.segments} segments`).join('\n')}`)
          console.log(`[smoke] All ${state.videos.length} videos transcribed: ${state.videos.map(v => `${v.title} (${v.origin}, ${v.segments} segments)`).join('; ')}`)
          break
        }
      }

      if (library) {
        const wrong = await checkJumps(contents, evaluate)
        if (wrong) return finish(1, `Jumping in a video: ${wrong}`)
        console.log('[smoke] Jumps in a playing video land where they should')
      }

      if (process.env.SMOKE_SCREENSHOT) {
        // Show the library, then save a PNG of the window (used for README screenshots).
        await evaluate("[...document.querySelectorAll('button.nav')].find(b => b.textContent.includes('Instructionals'))?.click()")
        await new Promise(r => setTimeout(r, 1500))
        require('node:fs').writeFileSync(resolve(process.env.SMOKE_SCREENSHOT), (await contents.capturePage()).toPNG())
        console.log(`[smoke] Saved a screenshot to ${process.env.SMOKE_SCREENSHOT}`)
      }

      if (rendererErrors.length) return finish(1, `Renderer logged errors:\n  ${rendererErrors.join('\n  ')}`)
      finish(0, 'Passed.')
    } catch (error) {
      finish(1, `Smoke test failed: ${error.stack || error}`)
    }
  })
})

/**
 * Opens an instructional and jumps in its first video with the keyboard, as a person would, to places that
 * have loaded and to others. Returns what went wrong, or null. Where the video is comes from the player's
 * timeline, in whole seconds.
 */
async function checkJumps(contents, evaluate) {
  const wait = ms => new Promise(done => setTimeout(done, ms))
  const state = () => evaluate(`(() => { const video = document.querySelector('.watch-stage video'), line = document.querySelector('.watch-stage .player-timeline'); return video && line ? { at: Number(line.getAttribute('aria-valuenow')), length: Number(line.getAttribute('aria-valuemax')), paused: video.paused, ready: video.readyState >= 2 && !video.seeking, error: Boolean(document.querySelector('.watch-error')) } : null })()`)
  const until = async good => { let now; for (let i = 0; i < 150; i++) { now = await state(); if (now && good(now)) return now; await wait(100) } return now }
  const press = keyCode => { for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode }) }
  /** Presses keys, gives the player a moment to go wrong, and says where it is if that isn't `at`. */
  const jump = async (keys, at, paused) => {
    for (const key of keys) { press(key); await wait(60) }
    await wait(700)
    const now = await until(({ ready, error }) => ready || error)
    // Playing, it has played on since.
    const early = now.at - at, late = paused ? 1 : 4
    return now.error || !now.ready || now.paused !== paused || early < -1 || early > late ? `${keys.join(' ')} should have gone to ${at} s${paused ? ', paused' : ''}: ${JSON.stringify(now)}` : null
  }

  await evaluate("[...document.querySelectorAll('button.nav')].find(b => b.textContent.includes('Instructionals')).click()")
  for (let i = 0; i < 50 && !(await evaluate("Boolean(document.querySelector('.instructional-name'))")); i++) await wait(100)
  await evaluate("document.querySelector('.instructional-name').click()")
  // Far enough for a jump back to end between where the video was opened and where it is.
  const playing = await until(({ at, paused }) => !paused && at >= 9)
  if (!playing || playing.paused || playing.at < 9) return `the video did not play: ${JSON.stringify(playing)}`
  if (playing.length < 20) return `the first video has to be 20 seconds or longer, and is ${playing.length}`
  press('Space')
  await until(({ paused }) => paused)
  // The page hears of the pause a moment after the video does.
  await wait(300)
  const { at } = await state()
  return await jump(['Left'], at - 5, true)
    ?? await jump(['.', '.', '.'], at - 5, true)
    ?? await jump(['Right'], at, true)
    ?? await jump(['Right', 'Right', 'Left'], at + 5, true)
    ?? await jump(['End'], playing.length, true)
    ?? await jump(['Home'], 0, true)
    ?? await jump(['Space', 'Right'], 5, false)
    ?? await jump(['Home'], 0, false)
}

try {
  require(join(root, 'out', 'main', 'index.js'))
} catch (error) {
  finish(1, `Could not load out/main/index.js (run \`npm run build\` first): ${error.message}`)
}
