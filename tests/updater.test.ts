import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppUpdater, RELEASES_URL, testFeed, updateMode, type Updater } from '../src/main/updater'
import type { UpdateStatus } from '../src/shared/types'
import { removeTemp } from './helpers/temp'

class FakeUpdater extends EventEmitter {
  autoDownload = true; autoInstallOnAppQuit = true; logger: unknown = null; checks = 0; installs: unknown[][] = []
  checkForUpdates() { this.checks++; return Promise.resolve(null) }
  quitAndInstall(...args: unknown[]) { this.installs.push(args) }
}
const updaters: AppUpdater[] = []
afterEach(() => { for (const updater of updaters.splice(0)) updater.stop() })
function setup(mode: UpdateStatus['mode']) {
  const fake = new FakeUpdater(); const statuses: UpdateStatus[] = []; const opened: string[] = []
  const updater = new AppUpdater(fake as unknown as Updater, mode, status => statuses.push({ ...status }), async url => { opened.push(url) })
  updaters.push(updater)
  return { fake, updater, statuses, opened }
}

describe('AppUpdater', () => {
  it('downloads in the background and installs on restart', () => {
    const { fake, updater, statuses } = setup('install')
    expect(fake.autoDownload).toBe(true); expect(fake.autoInstallOnAppQuit).toBe(true)
    fake.emit('checking-for-update'); fake.emit('update-available', { version: '0.2.0' }); fake.emit('download-progress', { percent: 41.6 })
    expect(statuses.at(-1)).toEqual({ state: 'downloading', mode: 'install', version: '0.2.0', percent: 42 })
    updater.install(); expect(fake.installs).toEqual([])
    fake.emit('update-downloaded', { version: '0.2.0' })
    expect(updater.status()).toEqual({ state: 'ready', mode: 'install', version: '0.2.0', percent: 100 })
    updater.install(); expect(fake.installs).toEqual([[false, true]])
  })

  it('only points to the release page when the build cannot install updates', async () => {
    const { fake, updater, opened } = setup('notify')
    expect(fake.autoDownload).toBe(false); expect(fake.autoInstallOnAppQuit).toBe(false)
    fake.emit('update-available', { version: '0.2.0' })
    expect(updater.status()).toEqual({ state: 'available', mode: 'notify', version: '0.2.0', url: `${RELEASES_URL}/tag/v0.2.0` })
    await updater.openPage()
    expect(opened).toEqual([`${RELEASES_URL}/tag/v0.2.0`])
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

describe('updateMode', () => {
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) removeTemp(dir) })
  const app = (pkg: object) => { const dir = mkdtempSync(join(tmpdir(), 'update-mode-')); dirs.push(dir); writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg)); return dir }
  it('reads the mode dist recorded in package.json', () => {
    expect(updateMode(app({ rollaUpdates: 'notify' }))).toBe('notify')
    expect(updateMode(app({ rollaUpdates: 'install' }))).toBe('install')
    expect(updateMode(app({}))).toBe('install')
    expect(updateMode('/nonexistent')).toBe('install')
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
