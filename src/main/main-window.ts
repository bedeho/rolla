import { BrowserWindow } from 'electron'

export interface MainWindowOptions {
  constructorOptions: Electron.BrowserWindowConstructorOptions
  url: string
  devTools: boolean
  onFullScreen: (fullScreen: boolean) => void
  onClosed: (window: BrowserWindow) => void
}

// Opens Rolla's window and wires its events. It can run more than once: on macOS the app keeps running after its
// window is closed, and the Dock icon opens a new one (see reopenMainWindow).
export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const window = new BrowserWindow(options.constructorOptions)
  window.webContents.on('console-message', event => console.error(`[renderer:${event.level}] ${event.sourceId}:${event.lineNumber} ${event.message}`))
  window.webContents.on('did-fail-load', (_event, code, description, url) => console.error(`[renderer] Failed to load ${url}: ${code} ${description}`))
  window.once('closed', () => options.onClosed(window))
  window.on('enter-full-screen', () => options.onFullScreen(true))
  window.on('leave-full-screen', () => options.onFullScreen(false))
  void window.loadURL(options.url)
  if (options.devTools) window.webContents.openDevTools({ mode: 'detach' })
  return window
}

// For the app's activate event (a click on the Dock icon): open a window only when none is open.
export function reopenMainWindow(create: () => void): void {
  if (BrowserWindow.getAllWindows().length === 0) create()
}
