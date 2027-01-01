// Opening Rolla as the person logs in to the computer, for phones that should always reach it
// (phone-viewer.ts). macOS and Windows keep a list of their own, which Electron writes to. On Linux it
// is a file in the desktop's autostart folder. Opened this way, Rolla shows no window.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Tells a Rolla on Windows or Linux that it was opened by the login. */
export const AT_LOGIN_ARG = '--at-login'

/** renew: says where Rolla is now, if it opens at login and has moved since that was set. */
export interface LoginItem { get(): boolean; set(on: boolean): void; renew(): void }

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
      renew: () => undefined,
    }
  }
  const folder = join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart')
  const file = join(folder, `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.desktop`)
  // An AppImage runs from a mount that is gone by the next login.
  const entry = autostartEntry(name, env.APPIMAGE || execPath)
  const saved = () => (existsSync(file) ? readFileSync(file, 'utf8') : '')
  const program = (text: string) => text.match(/^Exec=.*$/m)?.[0] ?? ''
  return {
    // A desktop's own settings turn it off in the file rather than take the file away.
    get: () => { const text = saved(); return text !== '' && !/^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/m.test(text) },
    set: on => {
      if (!on) { rmSync(file, { force: true }); return }
      mkdirSync(folder, { recursive: true })
      writeFileSync(file, entry)
    },
    // An update may put a new AppImage, with its version in its name, in place of the old one.
    renew: () => {
      const text = saved()
      if (program(text) && program(text) !== program(entry)) writeFileSync(file, text.replace(program(text), () => program(entry)))
    },
  }
}

/** Whether this Rolla was opened by the login rather than by the person. */
export function openedAtLogin(app: LoginApp, platform: NodeJS.Platform, argv: readonly string[]): boolean {
  return platform === 'darwin' ? app.getLoginItemSettings().wasOpenedAtLogin === true : argv.includes(AT_LOGIN_ARG)
}
