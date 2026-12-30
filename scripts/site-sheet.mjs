// Draws the website's printed sheet with the app's own chart and printing code (npm run site:sheet), into
// site/assets/sheet: print.webp is a page of the chart's printout as it comes out of the printer,
// screen.webp the same moves as the app draws them. Run it again when the chart, its colours or the pages'
// layout change. It says where .sheet-pick goes in site/styles.css.
import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'site', 'assets', 'sheet')
/** A4 in CSS pixels, and how wide the pictures are: twice the widest the sheet is shown. */
const PAGE = { width: 793, height: 1121 }
const WIDTH = 1200

const work = mkdtempSync(join(tmpdir(), 'rolla-sheet-'))
const done = code => { rmSync(work, { recursive: true, force: true }); app.exit(code) }
const fail = error => { console.error(error); done(1) }
process.on('unhandledRejection', fail)
process.on('uncaughtException', fail)
app.setPath('userData', join(work, 'profile'))
app.commandLine.appendSwitch('force-color-profile', 'srgb')

async function capture(name, html, fonts) {
  const file = join(work, `${name}.html`)
  writeFileSync(file, html.replace('<style>', () => `<style>${fonts}`))
  const window = new BrowserWindow({ show: false, width: PAGE.width, height: PAGE.height, webPreferences: { offscreen: true } })
  await window.loadFile(file)
  await window.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...[...document.querySelectorAll("image")].map(image => image.decode?.())]).then(() => true)')
  window.webContents.debugger.attach()
  const { data } = await window.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'webp', quality: 84, captureBeyondViewport: true, clip: { x: 0, y: 0, ...PAGE, scale: WIDTH / PAGE.width } })
  const picture = Buffer.from(data, 'base64')
  writeFileSync(join(OUT, `${name}.webp`), picture)
  console.log(`site/assets/sheet/${name}.webp  ${Math.round(picture.length / 1024)} KB`)
}

// The PDF's logo is imported as text, as Vite does it.
const raw = {
  name: 'raw',
  setup(builder) {
    builder.onResolve({ filter: /\?raw$/ }, args => ({ path: resolve(args.resolveDir, args.path.slice(0, -'?raw'.length)), namespace: 'raw' }))
    builder.onLoad({ filter: /.*/, namespace: 'raw' }, args => ({ contents: readFileSync(args.path, 'utf8'), loader: 'text' }))
  },
}

app.whenReady().then(async () => {
  await build({ entryPoints: [join(ROOT, 'src', 'site', 'sheet.tsx')], outdir: work, bundle: true, format: 'iife', target: 'chrome130', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning', plugins: [raw], loader: { '.woff': 'dataurl', '.woff2': 'dataurl' } })
  writeFileSync(join(work, 'draw.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="sheet.css"><body><script src="sheet.js"></script></body>')
  const stills = Object.fromEntries(readdirSync(join(ROOT, 'site', 'assets', 'double-guard')).map(file => [`assets/double-guard/${file}`, `data:image/webp;base64,${readFileSync(join(ROOT, 'site', 'assets', 'double-guard', file), 'base64')}`]))
  const page = new BrowserWindow({ show: false, width: 1400, height: 1000, webPreferences: { offscreen: true } })
  await page.loadFile(join(work, 'draw.html'))
  const { pick, ...pages } = await page.webContents.executeJavaScript(`drawSheet(${JSON.stringify(stills)})`)
  mkdirSync(OUT, { recursive: true })
  const fonts = readFileSync(join(work, 'sheet.css'), 'utf8')
  await Promise.all(Object.entries(pages).map(([name, html]) => capture(name, html, fonts)))
  console.log(`.sheet-pick  ${pick}`)
  done(0)
}).catch(fail)
