// Opening Rolla as the person logs in to the computer, for phones that should always reach it
// (phone-viewer.ts). macOS and Windows keep a list of their own, which Electron writes to. On Linux it
// is a file in the desktop's autostart folder. Opened this way, Rolla shows no window.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Tells a Rolla on Windows or Linux that it was opened by the login. */
export const AT_LOGIN_ARG = '--at-login'

export interface LoginItem { get(): boolean; set(on: boolean): void }

/** The part of Electron's app this uses. */
interface LoginApp {
  getLoginItemSettings(options?: { args?: string[] }): { openAtLogin: boolean; wasOpenedAtLogin?: boolean }
  setLoginItemSettings(settings: { openAtLogin: boolean; args?: string[] }): void
}

/** The autostart file for a program. A path with a space or a quote in it is quoted as the desktop entry rules say. */
export function autostartEntry(name: string, program: string): string {
  const quoted = `"${program.replace(/(["\\$`])/g, '\\$1')}"`.replace(/\\/g, '\\\\').replace(/%/g, '%%')
  return ['[Desktop Entry]', 'Type=Application', `Name=${name}`, `Exec=${quoted} ${AT_LOGIN_ARG}`, 'X-GNOME-Autostart-enabled=true', ''].join('\n')
}

export function loginItem(app: LoginApp, options: { platform: NodeJS.Platform; name: string; env?: NodeJS.ProcessEnv; execPath?: string }): LoginItem {
  const { platform, name, env = process.env, execPath = process.execPath } = options
  if (platform !== 'linux') {
    const args = platform === 'win32' ? [AT_LOGIN_ARG] : undefined
    return {
      get: () => app.getLoginItemSettings({ args }).openAtLogin,
      set: on => app.setLoginItemSettings({ openAtLogin: on, args }),
    }
  }
  const folder = join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart')
  const file = join(folder, `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.desktop`)
  return {
    get: () => existsSync(file),
    set: on => {
      if (!on) { rmSync(file, { force: true }); return }
      mkdirSync(folder, { recursive: true })
      // An AppImage runs from a mount that is gone by the next login.
      writeFileSync(file, autostartEntry(name, env.APPIMAGE || execPath))
    },
  }
}

/** Whether this Rolla was opened by the login rather than by the person. */
export function openedAtLogin(app: LoginApp, platform: NodeJS.Platform, argv: readonly string[]): boolean {
  return platform === 'darwin' ? app.getLoginItemSettings().wasOpenedAtLogin === true : argv.includes(AT_LOGIN_ARG)
}
