// Prints a page Rolla made as a PDF, in a window that is never shown.
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'

export async function printPdf(html: string): Promise<Buffer> {
  // The drawing came from model output, so scripts are off.
  const printer = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
  // A file, not a data: URL: a large diagram (or one with frames) is past Chromium's 2 MB URL limit.
  const page = join(app.getPath('temp'), `rolla-diagram-${randomUUID()}.html`)
  try {
    writeFileSync(page, html)
    await printer.loadFile(page)
    return await printer.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 } })
  } finally {
    if (!printer.isDestroyed()) printer.destroy()
    rmSync(page, { force: true })
  }
}
