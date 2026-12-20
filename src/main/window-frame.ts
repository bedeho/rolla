// How Rolla's window looks on each system, and the menu it has outside macOS.
//
// macOS: no title bar. Rolla's own top bar takes its place, with the window buttons drawn over its
// left end, centred in its height (styles.css --topbar-height, .window-buttons-left).
// Windows: no title bar either. Windows draws its minimise, maximise and close buttons over the top
// bar's right end, in the top bar's colours, and the top bar leaves room for them
// (.window-buttons-right). Hovering over maximise still offers Windows 11's snap layouts.
// Linux: the desktop's own title bar, told that Rolla is dark (index.ts sets nativeTheme), because
// buttons drawn by the app would not match the desktop's, and some window managers do not want them.
import type { BrowserWindowConstructorOptions, Input, MenuItemConstructorOptions } from 'electron'

export const TOP_BAR_COLOUR = '#101410'
/** The colour of the window buttons' symbols on Windows: that of the top bar's page buttons. */
export const WINDOW_BUTTON_COLOUR = '#aeb7ad'
/** The height of Windows' window buttons, which sit at the top of the taller top bar. */
export const WINDOWS_BUTTON_HEIGHT = 40

export function windowFrameOptions(platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  if (platform === 'darwin') return { titleBarStyle: 'hidden', trafficLightPosition: { x: 24, y: 32 }, backgroundColor: TOP_BAR_COLOUR }
  if (platform === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: { color: TOP_BAR_COLOUR, symbolColor: WINDOW_BUTTON_COLOUR, height: WINDOWS_BUTTON_HEIGHT }, backgroundColor: TOP_BAR_COLOUR }
  // The menu bar (File, Edit…) shows only when Alt is pressed.
  return { autoHideMenuBar: true, backgroundColor: TOP_BAR_COLOUR }
}

/** Where the window buttons sit in the page's top bar, or null when the system's title bar holds them. */
export function windowButtonSide(platform: NodeJS.Platform): 'left' | 'right' | null {
  return platform === 'darwin' ? 'left' : platform === 'win32' ? 'right' : null
}

export interface MenuActions { openReleaseNotes: () => void; showAbout: () => void; showLegal: () => void }

/**
 * The menu on Windows and Linux, in place of Electron's own, whose Help menu points at Electron's
 * website. macOS keeps Electron's menu, which names Rolla. Copy, paste and the like work in the
 * page without a menu; the menu lists them so they can be found. Reloading and the developer
 * tools are there only when running from source.
 */
export function appMenuTemplate(actions: MenuActions, fromSource: boolean): MenuItemConstructorOptions[] {
  return [
    { label: '&File', submenu: [{ role: 'quit' }] },
    { label: '&Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }] },
    { label: '&View', submenu: [
      ...(fromSource ? [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] as MenuItemConstructorOptions[] : []),
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }
    ] },
    { label: '&Help', submenu: [{ label: 'Release Notes', click: actions.openReleaseNotes }, { label: 'Licence and Disclaimer', click: actions.showLegal }, { type: 'separator' }, { label: 'About Rolla', click: actions.showAbout }] }
  ]
}

export type WindowShortcut = 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'full-screen'

/**
 * The View menu's shortcuts, for Windows. A window without a title bar there has no menu bar, and
 * Electron then ignores the menu's shortcuts, so the window handles these keys itself.
 */
export function windowShortcut(input: Pick<Input, 'type' | 'key' | 'control' | 'alt' | 'meta'>): WindowShortcut | null {
  if (input.type !== 'keyDown' || input.alt || input.meta) return null
  if (input.key === 'F11' && !input.control) return 'full-screen'
  if (!input.control) return null
  if (input.key === '=' || input.key === '+') return 'zoom-in'
  if (input.key === '-' || input.key === '_') return 'zoom-out'
  if (input.key === '0') return 'zoom-reset'
  return null
}
