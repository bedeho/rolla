import { BrowserWindow } from 'electron'
import { pathToFileURL } from 'node:url'

export interface MainWindowOptions {
  constructorOptions: Electron.BrowserWindowConstructorOptions
  /** The dev server's address when running from source, or the built renderer's file. */
  page: { url: string } | { file: string }
  devTools: boolean
  /** Opens a web or mail address in the person's own browser or mail program. */
  openExternal: (url: string) => void
  /** Anything else a new window needs before it loads, such as its menu and shortcuts. */
  setUp?: (window: BrowserWindow) => void
  onFullScreen: (fullScreen: boolean) => void
  onClosed: (window: BrowserWindow) => void
}

const EXTERNAL = new Set(['https:', 'http:', 'mailto:'])

/**
 * What to do when Rolla's page asks for a new window. A link in an answer comes from the model, so
 * its page is never shown inside Rolla, where it would have no address bar and could pass for part
 * of the app: web and mail addresses go to the person's browser. A clip of their own library
 * (rolla-media:) opens in a plain window with none of Rolla's own access. Anything else is refused.
 */
export function windowOpenAction(url: string, openExternal: (url: string) => void): { action: 'deny' } | { action: 'allow'; overrideBrowserWindowOptions: Electron.BrowserWindowConstructorOptions } {
  let protocol = ''
  try { protocol = new URL(url).protocol } catch { /* Refused below. */ }
  if (protocol === 'rolla-media:') return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { preload: undefined, sandbox: true, contextIsolation: true, nodeIntegration: false } } }
  if (EXTERNAL.has(protocol)) openExternal(url)
  return { action: 'deny' }
}

/** Whether the window may load this address: only Rolla's own page, which a reload loads again. */
export function isOwnPage(url: string, page: MainWindowOptions['page']): boolean {
  try {
    const target = new URL(url)
    const own = new URL('url' in page ? page.url : pathToFileURL(page.file).href)
    return target.protocol === own.protocol && target.host === own.host && ('url' in page || target.pathname === own.pathname)
  } catch { return false }
}

// Opens Rolla's window and wires its events. It can run more than once: on macOS the app keeps running after its
// window is closed, and the Dock icon opens a new one (see reopenMainWindow).
export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const window = new BrowserWindow(options.constructorOptions)
  window.webContents.on('console-message', event => console.error(`[renderer:${event.level}] ${event.sourceId}:${event.lineNumber} ${event.message}`))
  window.webContents.on('did-fail-load', (_event, code, description, url) => console.error(`[renderer] Failed to load ${url}: ${code} ${description}`))
  window.webContents.setWindowOpenHandler(({ url }) => windowOpenAction(url, options.openExternal))
  // The window only ever shows Rolla's own page: a link, a dropped file or a redirect must not
  // put another page in it, where that page could reach everything Rolla's page can.
  window.webContents.on('will-navigate', (event, url) => {
    if (isOwnPage(url, options.page)) return
    event.preventDefault()
    try { if (EXTERNAL.has(new URL(url).protocol)) options.openExternal(url) } catch { /* Not an address: nothing to open. */ }
  })
  window.once('closed', () => options.onClosed(window))
  window.on('enter-full-screen', () => options.onFullScreen(true))
  window.on('leave-full-screen', () => options.onFullScreen(false))
  options.setUp?.(window)
  if ('url' in options.page) void window.loadURL(options.page.url)
  else void window.loadFile(options.page.file)
  if (options.devTools) window.webContents.openDevTools({ mode: 'detach' })
  return window
}

// For the app's activate event (a click on the Dock icon): open a window only when none is open.
// Windows that are never shown, such as the phone viewer's (phone-viewer.ts), don't count.
export function reopenMainWindow(create: () => void, background: (window: BrowserWindow) => boolean = () => false): void {
  if (BrowserWindow.getAllWindows().every(background)) create()
}
