// Renders an SVG to a transparent PNG with Electron. Used by scripts/brand.mjs:
//   ROLLA_RENDER_PROFILE=<empty folder> electron scripts/brand-render.cjs <input.svg> <output.png> <size or WxH>
// The SVG is drawn onto a canvas rather than screenshotted, which keeps real transparency
// and avoids the tile seams a page capture can leave in smooth gradients.
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')

// Any failure ends the process with an error. Left alone, Electron would show an error dialog
// (Windows) or keep running, and a build machine would wait for it until the job timed out.
function fail(error) {
  console.error(`Could not render the icon: ${error?.stack ?? error?.message ?? 'the page could not draw the SVG (is it valid?)'}`)
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
setTimeout(() => fail(new Error('timed out after 60 seconds')), 60_000).unref()

// A throwaway profile, so rendering leaves no caches in a shared Electron data folder. scripts/brand.mjs
// makes it inside its own temporary folder and deletes it afterwards: Windows keeps the profile's
// files locked until this process has exited, so this process can't delete them itself.
const profile = process.env.ROLLA_RENDER_PROFILE
if (!profile) fail(new Error('ROLLA_RENDER_PROFILE is not set; run `npm run brand` instead'))
else app.setPath('userData', profile)

const [input, output, sizeArg] = process.argv.slice(-3)
const [width, height = width] = sizeArg.split('x').map(Number)
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await window.loadURL('data:text/html,<!doctype html><title>render</title>')
  const svg = readFileSync(input, 'utf8')
  const dataUrl = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image(); image.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))}
    await image.decode()
    const canvas = document.createElement('canvas'); canvas.width = ${width}; canvas.height = ${height}
    canvas.getContext('2d', { colorSpace: 'srgb' }).drawImage(image, 0, 0, ${width}, ${height})
    return canvas.toDataURL('image/png')
  })()`)
  writeFileSync(output, Buffer.from(dataUrl.split(',')[1], 'base64'))
  app.quit()
}).catch(fail)
