import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppUpdater, CHECK_EVERY_MS, RETRY_AFTER_ERROR_MS, testFeed, updateSettings, type Updater, type UpdaterOptions } from '../src/main/updater'
import { REPOSITORY_URL } from '../src/shared/app-config'
import type { UpdateStatus } from '../src/shared/types'
import { removeTemp } from './helpers/temp'

class FakeUpdater extends EventEmitter {
  autoDownload = true; autoInstallOnAppQuit = true; logger: unknown = null; checks = 0; installs: unknown[][] = []
  checkForUpdates() { this.checks++; return Promise.resolve(null) }
  quitAndInstall(...args: unknown[]) { this.installs.push(args) }
}
const RELEASES_URL = 'https://github.com/someone/their-rolla/releases'
const updaters: AppUpdater[] = []
afterEach(() => { for (const updater of updaters.splice(0)) updater.stop() })
function setup(mode: UpdateStatus['mode'], options: UpdaterOptions = {}) {
  const fake = new FakeUpdater(); const statuses: UpdateStatus[] = []; const opened: string[] = []
  const updater = new AppUpdater(fake as unknown as Updater, mode, RELEASES_URL, status => statuses.push({ ...status }), async url => { opened.push(url) }, options)
  updaters.push(updater)
  return { fake, updater, statuses, opened }
}

describe('AppUpdater', () => {
  it('downloads in the background and installs on restart', async () => {
    const { fake, updater, statuses } = setup('install')
    expect(fake.autoDownload).toBe(true); expect(fake.autoInstallOnAppQuit).toBe(true)
    fake.emit('checking-for-update'); fake.emit('update-available', { version: '0.2.0' }); fake.emit('download-progress', { percent: 41.6 })
    expect(statuses.at(-1)).toEqual({ state: 'downloading', mode: 'install', version: '0.2.0', percent: 42 })
    await updater.install(); expect(fake.installs).toEqual([])
    fake.emit('update-downloaded', { version: '0.2.0' })
    expect(updater.status()).toEqual({ state: 'ready', mode: 'install', version: '0.2.0', percent: 100 })
    await updater.install(); expect(fake.installs).toEqual([[false, true]])
  })

  it('only points to the release page when the build cannot install updates', async () => {
    const { fake, updater, opened } = setup('notify')
    expect(fake.autoDownload).toBe(false); expect(fake.autoInstallOnAppQuit).toBe(false)
    fake.emit('update-available', { version: '0.2.0' })
    expect(updater.status()).toEqual({ state: 'available', mode: 'notify', version: '0.2.0', url: `${RELEASES_URL}/tag/v0.2.0` })
    await updater.openPage()
    expect(opened).toEqual([`${RELEASES_URL}/tag/v0.2.0`])
  })

  it('says it is checking until the check has an outcome, which the Feedback dialog’s button follows', () => {
    const outcomes: Array<[string, unknown]> = [['update-not-available', undefined], ['update-available', { version: '0.2.0' }], ['error', new Error('offline')]]
    for (const mode of ['install', 'notify'] as const) for (const [event, value] of outcomes) {
      const { fake, statuses } = setup(mode)
      fake.emit('checking-for-update')
      expect(statuses.at(-1)?.state).toBe('checking')
      fake.emit(event, value)
      expect(statuses.at(-1)?.state).not.toBe('checking')
    }
  })

  it('keeps a downloaded update through later errors', () => {
    const { fake, updater } = setup('install')
    fake.emit('update-downloaded', { version: '0.2.0' }); fake.emit('error', new Error('offline'))
    expect(updater.status().state).toBe('ready')
    const other = setup('install'); other.fake.emit('error', new Error('offline'))
    expect(other.updater.status()).toMatchObject({ state: 'error', error: 'offline' })
    other.fake.emit('update-not-available')
    expect(other.updater.status()).toEqual({ state: 'idle', mode: 'install' })
  })
})

describe('installing', () => {
  it('ends background work before the installer starts, and only once', async () => {
    const order: string[] = []
    let finish = () => undefined as void
    const { fake, updater } = setup('install', { prepare: () => new Promise(resolve => { finish = () => { order.push('stopped'); resolve() } }) })
    fake.quitAndInstall = () => { order.push('installer') }
    fake.emit('update-downloaded', { version: '0.2.0' })
    const installing = updater.install()
    void updater.install()
    expect(updater.status().state).toBe('installing'); expect(order).toEqual([])
    // A check now must not touch the update being installed.
    await updater.check(); fake.emit('checking-for-update')
    expect(fake.checks).toBe(0); expect(updater.status().state).toBe('installing')
    finish(); await installing
    expect(order).toEqual(['stopped', 'installer'])
  })

  it('starts Rolla again when the installer did not run', async () => {
    const relaunch = vi.fn()
    const { fake, updater } = setup('install', { prepare: async () => undefined, relaunch })
    fake.quitAndInstall = () => { fake.emit('error', new Error('pkexec: dismissed')) }
    fake.emit('update-downloaded', { version: '0.2.0' })
    await updater.install()
    expect(relaunch).toHaveBeenCalledOnce()
    expect(fake.autoInstallOnAppQuit).toBe(false)
  })

  it('starts Rolla again when nothing happens for a minute', async () => {
    vi.useFakeTimers()
    try {
      const relaunch = vi.fn()
      const { fake, updater } = setup('install', { relaunch })
      fake.emit('update-downloaded', { version: '0.2.0' })
      await updater.install()
      expect(relaunch).not.toHaveBeenCalled()
      vi.advanceTimersByTime(60_000)
      expect(relaunch).toHaveBeenCalledOnce()
    } finally { vi.useRealTimers() }
  })

  it('is offered on a Mac only once macOS has accepted the download', async () => {
    const native = new EventEmitter()
    const { fake, updater } = setup('install', { native })
    fake.emit('update-available', { version: '0.2.0' }); fake.emit('update-downloaded', { version: '0.2.0' })
    expect(updater.status().state).toBe('downloading')
    await updater.install(); expect(fake.installs).toEqual([])
    native.emit('update-downloaded')
    expect(updater.status()).toMatchObject({ state: 'ready', version: '0.2.0' })
  })
})

describe('checking by itself', () => {
  it('checks soon after starting, every hour by the clock, and sooner after an error', async () => {
    vi.useFakeTimers()
    try {
      const { fake, updater } = setup('install')
      updater.start()
      await vi.advanceTimersByTimeAsync(15_000); expect(fake.checks).toBe(1)
      fake.emit('update-not-available')
      await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS / 2); expect(fake.checks).toBe(1)
      // Asleep: the clock moves on, the timers don't.
      vi.setSystemTime(Date.now() + 8 * 60 * 60_000)
      await vi.advanceTimersByTimeAsync(5 * 60_000); expect(fake.checks).toBe(2)
      fake.emit('error', new Error('offline'))
      await vi.advanceTimersByTimeAsync(RETRY_AFTER_ERROR_MS); expect(fake.checks).toBe(3)
    } finally { vi.useRealTimers() }
  })
})

describe('updateSettings', () => {
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) removeTemp(dir) })
  const app = (pkg: object) => { const dir = mkdtempSync(join(tmpdir(), 'update-mode-')); dirs.push(dir); writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg)); return dir }
  it('reads what dist recorded in package.json', () => {
    expect(updateSettings(app({ rollaUpdates: 'notify', rollaRepository: 'someone/their-rolla' }))).toEqual({ mode: 'notify', releasesUrl: RELEASES_URL })
    expect(updateSettings(app({ rollaUpdates: 'install', rollaRepository: 'someone/their-rolla' }))).toEqual({ mode: 'install', releasesUrl: RELEASES_URL })
  })
  it('never updates a build that was not told where from', () => {
    const none = { mode: 'off', releasesUrl: `${REPOSITORY_URL}/releases` }
    for (const recorded of [{ rollaUpdates: 'off' }, {}, { rollaUpdates: 'yes' }]) expect(updateSettings(app(recorded))).toEqual(none)
    expect(updateSettings('/nonexistent')).toEqual(none)
  })
})

describe('a failed download', () => {
  it('is reported as an error, and does not end the app', async () => {
    const { fake, updater, statuses } = setup('install')
    // electron-updater rejects the download it started and also emits 'error'.
    fake.checkForUpdates = (() => { fake.checks++; return Promise.resolve({ downloadPromise: Promise.reject(new Error('EACCES: permission denied')) }) }) as never
    await updater.check()
    fake.emit('error', new Error('EACCES: permission denied'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(fake.checks).toBe(1)
    expect(statuses.at(-1)).toMatchObject({ state: 'error', error: 'EACCES: permission denied' })
  })
})

describe('testFeed', () => {
  it('uses GitHub unless the update test points the updater at its own server', () => {
    expect(testFeed({})).toBeNull()
    expect(testFeed({ ROLLA_UPDATE_URL: 'http://127.0.0.1:4100/' })).toEqual({ provider: 'generic', url: 'http://127.0.0.1:4100/' })
  })
})
