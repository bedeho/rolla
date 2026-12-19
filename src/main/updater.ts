// Keeps the packaged app up to date from the GitHub releases of bedeho/rolla (electron-updater reads
// app-update.yml, which electron-builder writes from the `publish` section of electron-builder.yml).
//
// Windows and Linux builds, and signed Mac builds, download a new version in the background and
// install it when Rolla quits (or at once, if the person clicks "Restart"). macOS refuses to install
// an update into an app that is not signed with a Developer ID, so unsigned Mac builds only say that
// a new version is out and open its release page. `npm run dist` records which kind of build this is
// in package.json's `rollaUpdates` field.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UpdateStatus } from '../shared/types'

export const RELEASES_URL = 'https://github.com/bedeho/rolla/releases'
const FIRST_CHECK_MS = 15_000
const CHECK_EVERY_MS = 6 * 60 * 60_000

/** The slice of electron-updater's autoUpdater this uses; tests pass a fake. */
export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  logger: unknown
  on(event: 'checking-for-update' | 'update-not-available', listener: () => void): unknown
  on(event: 'update-available' | 'update-downloaded', listener: (info: { version: string }) => void): unknown
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  checkForUpdates(): Promise<{ downloadPromise?: Promise<unknown> | null } | null>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

/**
 * Where to look for updates instead of GitHub's releases: a folder served over HTTP with the
 * latest*.yml and installers of a newer build. Only scripts/update-test.mjs sets it, to check that
 * an installed Rolla updates itself without publishing a release. Someone who can set this
 * variable for Rolla can already run any program as that person, so it opens nothing new.
 */
export function testFeed(env: NodeJS.ProcessEnv = process.env): { provider: 'generic'; url: string } | null {
  return env.ROLLA_UPDATE_URL ? { provider: 'generic', url: env.ROLLA_UPDATE_URL } : null
}

export function updateMode(appPath: string): UpdateStatus['mode'] {
  try { return JSON.parse(readFileSync(join(appPath, 'package.json'), 'utf8')).rollaUpdates === 'notify' ? 'notify' : 'install' } catch { return 'install' }
}

export class AppUpdater {
  private current: UpdateStatus
  private timers: NodeJS.Timeout[] = []

  constructor(private updater: Updater, mode: UpdateStatus['mode'], private onStatus: (status: UpdateStatus) => void, private openUrl: (url: string) => Promise<void>) {
    this.current = { state: 'idle', mode }
    updater.logger = console
    updater.autoDownload = mode === 'install'
    updater.autoInstallOnAppQuit = mode === 'install'
    updater.on('checking-for-update', () => { if (this.current.state !== 'ready') this.set({ state: 'checking' }) })
    updater.on('update-not-available', () => this.set({ state: 'idle', version: undefined, percent: undefined }))
    updater.on('update-available', info => this.set(mode === 'install' ? { state: 'downloading', version: info.version, percent: 0 } : { state: 'available', version: info.version, url: `${RELEASES_URL}/tag/v${info.version}` }))
    updater.on('download-progress', progress => this.set({ state: 'downloading', percent: Math.round(progress.percent) }))
    updater.on('update-downloaded', info => this.set({ state: 'ready', version: info.version, percent: 100 }))
    // Offline, rate-limited or no release yet: say nothing in the app, and try again next time.
    updater.on('error', error => { console.warn(`[updates] ${error.message}`); if (this.current.state !== 'ready') this.set({ state: 'error', error: error.message }) })
  }

  status(): UpdateStatus { return this.current }

  start(): void {
    const check = () => { void this.check() }
    const first = setTimeout(check, FIRST_CHECK_MS); first.unref()
    const every = setInterval(check, CHECK_EVERY_MS); every.unref()
    this.timers.push(first, every)
  }

  /** Asks for a newer version, which builds that install updates then download. */
  async check(): Promise<void> {
    if (this.current.state === 'ready' || this.current.state === 'downloading') return
    try {
      const result = await this.updater.checkForUpdates()
      // electron-updater also returns the download it started. A failed download already arrives
      // as an 'error' event; left unhandled, its rejection would end the app.
      void result?.downloadPromise?.catch(() => undefined)
    } catch (error) { console.warn(`[updates] Check failed: ${error instanceof Error ? error.message : error}`) }
  }

  stop(): void { for (const timer of this.timers) clearTimeout(timer); this.timers = [] }

  /** Restart into the downloaded version. */
  install(): void { if (this.current.state === 'ready') this.updater.quitAndInstall(false, true) }

  /** For builds that cannot install updates: open the new version's release page. */
  openPage(): Promise<void> { return this.openUrl(this.current.url ?? RELEASES_URL) }

  private set(patch: Partial<UpdateStatus>): void {
    this.current = { ...this.current, ...patch }
    if (this.current.state !== 'error') delete this.current.error
    this.onStatus(this.current)
  }
}
