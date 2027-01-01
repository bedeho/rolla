import { BrowserWindow, Menu } from 'electron'
import { pathToFileURL } from 'node:url'
import { textFieldMenuTemplate } from './window-frame'

export interface MainWindowOptions {
  constructorOptions: Electron.BrowserWindowConstructorOptions
  /** The dev server's address when running from source, or the built renderer's file. */
  page: { url: string } | { file: string }
  devTools: boolean
  /** Never on screen, for a test copy driven by a script (ROLLA_HIDE_WINDOW). The page runs and draws as if it were. */
  hidden?: boolean
  /** Not on screen until showMainWindow, as if it had been closed. */
  startClosed?: boolean
  /** Opens a web or mail address in the person's own browser or mail program. */
  openExternal: (url: string) => void
  /** Anything else a new window needs before it loads, such as its menu and shortcuts. */
  setUp?: (window: BrowserWindow) => void
  onFullScreen: (fullScreen: boolean) => void
  /** Whether Rolla is quitting, when closing the window really closes it. */
  quitting: () => boolean
  /** The window was closed and is now hidden, with its page still open. */
  onHidden: () => void
  /** The window is gone: Rolla is quitting. */
  onClosed: () => void
}

const EXTERNAL = new Set(['https:', 'http:', 'mailto:'])

/**
 * What to do when Rolla's page asks for a new window: never open one. A link in an answer comes from
 * the model, so its page is never shown inside Rolla, where it would have no address bar and could
 * pass for part of the app: web and mail addresses go to the person's browser. Anything else is refused.
 */
export function windowOpenAction(url: string, openExternal: (url: string) => void): { action: 'deny' } {
  let protocol = ''
  try { protocol = new URL(url).protocol } catch { /* Refused below. */ }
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

/**
 * Closing the window hides it, as in Slack and Spotify: Rolla keeps running, and the window comes back as it
 * was left (showMainWindow). Only quitting really closes it.
 */
function hideOnClose(window: BrowserWindow, options: Pick<MainWindowOptions, 'quitting' | 'onHidden'>): void {
  window.on('close', event => {
    if (options.quitting()) return
    event.preventDefault()
    // A sign-in window belongs to this one, and would be left on its own.
    for (const child of window.getChildWindows()) child.close()
    options.onHidden()
    // On macOS a full-screen window has a space of its own, which would stay behind, black.
    if (process.platform === 'darwin' && window.isFullScreen()) {
      window.once('leave-full-screen', () => window.hide())
      window.setFullScreen(false)
    } else window.hide()
  })
}

/** The options of a window that is never shown. Chromium would slow the page's timers and animations down in it. */
function hiddenWindowOptions(options: Electron.BrowserWindowConstructorOptions): Electron.BrowserWindowConstructorOptions {
  return { ...options, show: false, webPreferences: { ...options.webPreferences, backgroundThrottling: false } }
}

/** Opens Rolla's window and wires its events. */
export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const window = new BrowserWindow(options.hidden ? hiddenWindowOptions(options.constructorOptions) : { ...options.constructorOptions, ...(options.startClosed ? { show: false } : {}) })
  // Nobody could tell where the sound of a video came from.
  if (options.hidden) window.webContents.setAudioMuted(true)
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
  // Electron shows no menu on a right click; a text field in any other app has one.
  window.webContents.on('context-menu', (_event, params) => {
    const template = textFieldMenuTemplate(params, word => window.webContents.replaceMisspelling(word))
    if (template) Menu.buildFromTemplate(template).popup({ window })
  })
  hideOnClose(window, options)
  window.once('closed', options.onClosed)
  window.on('enter-full-screen', () => options.onFullScreen(true))
  window.on('leave-full-screen', () => options.onFullScreen(false))
  options.setUp?.(window)
  if ('url' in options.page) void window.loadURL(options.page.url)
  else void window.loadFile(options.page.file)
  if (options.devTools && !options.hidden) window.webContents.openDevTools({ mode: 'detach' })
  return window
}

/** Brings Rolla's window to the front: hidden by closing it, minimised or behind others. */
export function showMainWindow(window: BrowserWindow): void {
  // A page that crashed, perhaps while hidden, would be blank.
  if (window.webContents.isCrashed()) window.webContents.reload()
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}
