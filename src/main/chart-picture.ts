// Takes the picture of a chart that "Copy picture" puts on the clipboard (laid out in
// src/shared/chart-picture.ts), in a window that is never shown.
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import type { ChartPicture } from '../shared/chart-picture'

/** The picture as a PNG. */
export async function takeChartPicture({ html, width, height, scale }: ChartPicture): Promise<Buffer> {
  // The drawing came from model output, so scripts are off, as they are for the PDF.
  const window = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { offscreen: true, sandbox: true, javascript: false } })
  const page = join(app.getPath('temp'), `rolla-chart-${randomUUID()}.html`)
  try {
    writeFileSync(page, html)
    await window.loadFile(page)
    window.webContents.debugger.attach()
    const { data } = await window.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale } }) as { data: string }
    return Buffer.from(data, 'base64')
  } finally {
    if (!window.isDestroyed()) window.destroy()
    rmSync(page, { force: true })
  }
}
