// How Rolla's window looks on each system, and its menus.
//
// macOS: no title bar. Rolla's own top bar takes its place, with the window buttons drawn over its
// left end, centred in its height (styles.css --topbar-height, .window-buttons-left).
// Windows: no title bar either. Windows draws its minimise, maximise and close buttons over the top
// bar's right end, in the top bar's colours, and the top bar leaves room for them
// (.window-buttons-right). Hovering over maximise still offers Windows 11's snap layouts.
// Linux: the desktop's own title bar, told that Rolla is dark (index.ts sets nativeTheme), because
// buttons drawn by the app would not match the desktop's, and some window managers do not want them.
import type { BrowserWindowConstructorOptions, ContextMenuParams, Input, MenuItemConstructorOptions } from 'electron'
import { APP_NAME } from '../shared/app-config'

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

export interface MenuActions {
  openReleaseNotes: () => void; showAbout: () => void; showLegal: () => void; checkForUpdates: () => void
  setCrashReports: (send: boolean) => void; setSharing: (share: boolean) => void
}
/** What Rolla may send its team, as ticked in its menus. Null: this copy has nowhere to send it, so the menus leave it out. */
export interface MenuChoices { crashReports: boolean | null; sharing: boolean | null }

const checkForUpdatesItem = (actions: MenuActions): MenuItemConstructorOptions => ({ label: 'Check for Updates…', click: actions.checkForUpdates })
const legalItem = (actions: MenuActions): MenuItemConstructorOptions => ({ label: 'Licence and Disclaimer', click: actions.showLegal })

/** The only place to change either choice later, which docs/PRIVACY.md promises. Ends with a separator, if there is anything. */
function choiceItems({ crashReports, sharing }: MenuChoices, actions: MenuActions): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [
    ...(crashReports === null ? [] : [{ label: 'Send Crash Reports Automatically', type: 'checkbox' as const, checked: crashReports, click: () => actions.setCrashReports(!crashReports) }]),
    ...(sharing === null ? [] : [{ label: `Share Which Days I Open ${APP_NAME}`, type: 'checkbox' as const, checked: sharing, click: () => actions.setSharing(!sharing) }])
  ]
  return items.length ? [...items, { type: 'separator' }] : []
}

/**
 * Rolla's menu, in place of Electron's own, which has a web page's Reload and developer tools (and
 * on Windows and Linux a Help menu that points at Electron's website). Copy, paste and the like
 * need the Edit menu on macOS; elsewhere they work without it, and it lists them so they can be
 * found. Reloading and the developer tools are there only when running from source.
 */
export function appMenuTemplate(actions: MenuActions, choices: MenuChoices, fromSource: boolean, platform: NodeJS.Platform): MenuItemConstructorOptions[] {
  const view: MenuItemConstructorOptions[] = [
    ...(fromSource ? [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] as MenuItemConstructorOptions[] : []),
    { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }
  ]
  const help: MenuItemConstructorOptions[] = [{ label: 'Release Notes', click: actions.openReleaseNotes }, legalItem(actions)]
  // On macOS, About and Quit are in the app's own menu, and the Edit menu is the system's usual one.
  // Written out rather than `role: 'appMenu'`, to put Check for Updates where Mac apps have it.
  const appMenu: MenuItemConstructorOptions = { label: APP_NAME, submenu: [
    { role: 'about' }, checkForUpdatesItem(actions), { type: 'separator' }, ...choiceItems(choices, actions), { role: 'services' }, { type: 'separator' },
    { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }
  ] }
  if (platform === 'darwin') return [appMenu, { role: 'fileMenu' }, { role: 'editMenu' }, { label: 'View', submenu: view }, { role: 'windowMenu' }, { role: 'help', submenu: help }]
  return [
    { label: '&File', submenu: [{ role: 'quit' }] },
    { label: '&Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }] },
    { label: '&View', submenu: view },
    { label: '&Help', submenu: [...help, { type: 'separator' }, ...choiceItems(choices, actions), checkForUpdatesItem(actions), { label: `About ${APP_NAME}`, click: actions.showAbout }] }
  ]
}

/**
 * The menu of Rolla's icon beside the clock, on Windows and Linux (tray.ts). A window on Windows has no
 * menu bar, so there this is the way to everything in it that is not a shortcut or in the page.
 */
export function trayMenuTemplate(actions: MenuActions & { open: () => void; quit: () => void }, choices: MenuChoices): MenuItemConstructorOptions[] {
  return [
    { label: `Open ${APP_NAME}`, click: actions.open }, { type: 'separator' },
    ...choiceItems(choices, actions),
    legalItem(actions), checkForUpdatesItem(actions), { type: 'separator' },
    { label: `Quit ${APP_NAME}`, click: actions.quit }
  ]
}

/** The right-click menu of a text field, with spelling suggestions first; null anywhere else. */
export function textFieldMenuTemplate(params: Pick<ContextMenuParams, 'isEditable' | 'editFlags' | 'misspelledWord' | 'dictionarySuggestions'>, replaceMisspelling: (word: string) => void): MenuItemConstructorOptions[] | null {
  if (!params.isEditable) return null
  const { canUndo, canRedo, canCut, canCopy, canPaste, canSelectAll } = params.editFlags
  const suggestions: MenuItemConstructorOptions[] = params.misspelledWord ? params.dictionarySuggestions.map(word => ({ label: word, click: () => replaceMisspelling(word) })) : []
  return [
    ...suggestions, ...(suggestions.length ? [{ type: 'separator' }] as MenuItemConstructorOptions[] : []),
    { role: 'undo', enabled: canUndo }, { role: 'redo', enabled: canRedo }, { type: 'separator' },
    { role: 'cut', enabled: canCut }, { role: 'copy', enabled: canCopy }, { role: 'paste', enabled: canPaste }, { type: 'separator' },
    { role: 'selectAll', enabled: canSelectAll }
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
