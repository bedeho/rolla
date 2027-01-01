// Opening Rolla at login: what each system is asked, and how Rolla tells that it was opened that way.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AT_LOGIN_ARG, autostartEntry, loginItem, openedAtLogin } from '../src/main/login-item'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => { roots.splice(0).forEach(root => removeTemp(root)) })
const electron = (settings: { openAtLogin: boolean; wasOpenedAtLogin?: boolean }) => ({ getLoginItemSettings: vi.fn(() => settings), setLoginItemSettings: vi.fn() })

describe('opening at login', () => {
  it('uses the system’s own list on macOS and Windows', () => {
    const mac = electron({ openAtLogin: true })
    expect(loginItem(mac, { platform: 'darwin', name: 'Rolla' }).get()).toBe(true)
    const windows = electron({ openAtLogin: false })
    loginItem(windows, { platform: 'win32', name: 'Rolla' }).set(true)
    expect(windows.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, args: [AT_LOGIN_ARG] })
  })

  it('writes and removes an autostart file on Linux, for the AppImage rather than what it unpacks to', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-login-')); roots.push(root)
    const item = loginItem(electron({ openAtLogin: false }), { platform: 'linux', name: 'My Rolla', env: { XDG_CONFIG_HOME: root, APPIMAGE: '/home/ana/My apps/Rolla.AppImage' }, execPath: '/tmp/.mount/rolla' })
    const file = join(root, 'autostart', 'my-rolla.desktop')
    expect(item.get()).toBe(false)
    item.set(true)
    expect(item.get()).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain(`Exec="/home/ana/My apps/Rolla.AppImage" ${AT_LOGIN_ARG}\n`)
    item.set(false)
    item.set(false)
    expect(existsSync(file)).toBe(false)
  })

  it('follows the AppImage when an update gives it another name, and changes nothing else', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-login-')); roots.push(root)
    const at = (path: string) => loginItem(electron({ openAtLogin: false }), { platform: 'linux', name: 'Rolla', env: { XDG_CONFIG_HOME: root, APPIMAGE: path }, execPath: '/tmp/.mount/rolla' })
    const file = join(root, 'autostart', 'rolla.desktop')
    at('/home/ana/Rolla-0.4.0.AppImage').renew()
    expect(existsSync(file)).toBe(false)
    at('/home/ana/Rolla-0.4.0.AppImage').set(true)
    const before = readFileSync(file, 'utf8')
    at('/home/ana/Rolla-0.5.0.AppImage').renew()
    expect(readFileSync(file, 'utf8')).toBe(before.replace('0.4.0', '0.5.0'))
    // Turned off in the desktop's own settings, it stays off.
    writeFileSync(file, before.replace('enabled=true', 'enabled=false'))
    const later = at('/home/ana/Rolla-0.6.0.AppImage')
    later.renew()
    expect(later.get()).toBe(false)
    expect(readFileSync(file, 'utf8')).toContain('0.6.0')
  })

  it('quotes what a desktop entry would read as something else', () => {
    expect(autostartEntry('Rolla', '/opt/100%/a"b$c')).toContain('Exec="/opt/100%%/a\\\\"b\\\\$c" ')
  })

  it('knows whether the login opened it', () => {
    expect(openedAtLogin(electron({ openAtLogin: true, wasOpenedAtLogin: true }), 'darwin', [])).toBe(true)
    expect(openedAtLogin(electron({ openAtLogin: true }), 'darwin', [AT_LOGIN_ARG])).toBe(false)
    expect(openedAtLogin(electron({ openAtLogin: true }), 'win32', ['rolla.exe', AT_LOGIN_ARG])).toBe(true)
    expect(openedAtLogin(electron({ openAtLogin: true }), 'linux', ['rolla'])).toBe(false)
  })
})
