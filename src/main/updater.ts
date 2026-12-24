// Keeps the packaged app up to date from the GitHub releases of the repository it was built to follow
// (electron-updater reads app-update.yml, which scripts/lib/packaging.mjs has electron-builder write).
// A build that was given no repository never updates itself, so that a Rolla someone changed isn't
// replaced by another.
//
// Windows and Linux builds, and signed Mac builds, download a new version in the background and
// install it when Rolla quits (or at once, if the person clicks "Restart"). macOS refuses to install
// an update into an app that is not signed with a Developer ID, so unsigned Mac builds only say that
// a new version is out and open its release page. `npm run dist` records which kind of build this is
// in package.json's `rollaUpdates` field, and the repository in `rollaRepository`.
//
// Installing while Rolla runs takes care, so install() goes in this order: `prepare` first ends all
// background work and saves what it can continue later, and only then does the installer start. The
// Windows installer starts before the app has quit, and would otherwise close Rolla in the middle of
// that. If the installer then doesn't run (say, the password prompt on Linux was cancelled), Rolla
// restarts as it was, since its background work has already ended.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPOSITORY } from '../shared/app-config'
import type { UpdateStatus } from '../shared/types'

const FIRST_CHECK_MS = 15_000
// Timers stand still while the computer sleeps, so a short timer compares the clock instead of one
// long timer waiting out the whole time: after a night's sleep a check is minutes away, not hours.
const TICK_MS = 5 * 60_000
export const CHECK_EVERY_MS = 60 * 60_000
export const RETRY_AFTER_ERROR_MS = 15 * 60_000
const INSTALL_TIMEOUT_MS = 60_000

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

export interface UpdaterOptions {
  /**
   * macOS's own updater (Electron's autoUpdater), on a Mac. It unpacks and checks a download before
   * it can be installed, some seconds after electron-updater calls it downloaded; until then there
   * is nothing to restart into.
   */
  native?: { on(event: 'update-downloaded', listener: () => void): unknown }
  /** Ends background work, before the installer starts. */
  prepare?: () => Promise<void>
  /** Starts Rolla again, when the update did not install after `prepare`. */
  relaunch?: () => void
}

export interface UpdateSettings {
  /** What this build does about updates: `off` when it was not told where to get them. */
  mode: UpdateStatus['mode'] | 'off'
  /** The page of the releases it follows; without updates, that of the repository in app.config.json. */
  releasesUrl: string
}

/** What `npm run dist` recorded in the app's package.json (scripts/lib/packaging.mjs). From source it holds nothing. */
export function updateSettings(appPath: string): UpdateSettings {
  let recorded: { rollaUpdates?: unknown; rollaRepository?: unknown } = {}
  try { recorded = JSON.parse(readFileSync(join(appPath, 'package.json'), 'utf8')) } catch { /* the same as nothing recorded */ }
  const { rollaUpdates: mode, rollaRepository: repository } = recorded
  return {
    mode: mode === 'install' || mode === 'notify' ? mode : 'off',
    releasesUrl: `https://github.com/${typeof repository === 'string' ? repository : REPOSITORY}/releases`,
  }
}

export class AppUpdater {
  private current: UpdateStatus
  private timers: NodeJS.Timeout[] = []
  private checkedAt = 0
  private installTimer: NodeJS.Timeout | undefined

  constructor(private updater: Updater, mode: UpdateStatus['mode'], private releasesUrl: string, private onStatus: (status: UpdateStatus) => void, private openUrl: (url: string) => Promise<void>, private options: UpdaterOptions = {}) {
    this.current = { state: 'idle', mode }
    updater.logger = console
    updater.autoDownload = mode === 'install'
    updater.autoInstallOnAppQuit = mode === 'install'
    updater.on('checking-for-update', () => { if (!this.settled()) this.set({ state: 'checking' }) })
    updater.on('update-not-available', () => this.set({ state: 'idle', version: undefined, percent: undefined }))
    updater.on('update-available', info => this.set(mode === 'install' ? { state: 'downloading', version: info.version, percent: 0 } : { state: 'available', version: info.version, url: `${releasesUrl}/tag/v${info.version}` }))
    updater.on('download-progress', progress => this.set({ state: 'downloading', percent: Math.round(progress.percent) }))
    updater.on('update-downloaded', info => this.set({ state: options.native ? 'downloading' : 'ready', version: info.version, percent: 100 }))
    options.native?.on('update-downloaded', () => { if (this.current.state !== 'installing') this.set({ state: 'ready', percent: 100 }) })
    // Offline, rate-limited or no release yet: say nothing in the app, and try again next time.
    updater.on('error', error => {
      console.warn(`[updates] ${error.message}`)
      if (this.current.state === 'installing') this.installFailed()
      else if (this.current.state !== 'ready') this.set({ state: 'error', error: error.message })
    })
  }

  status(): UpdateStatus { return this.current }

  start(): void {
    const first = setTimeout(() => void this.check(), FIRST_CHECK_MS); first.unref()
    const every = setInterval(() => { if (this.due()) void this.check() }, TICK_MS); every.unref()
    this.timers.push(first, every)
  }

  /** Asks for a newer version, which builds that install updates then download. */
  async check(): Promise<void> {
    if (this.settled() || this.current.state === 'downloading') return
    this.checkedAt = Date.now()
    try {
      const result = await this.updater.checkForUpdates()
      // electron-updater also returns the download it started. A failed download already arrives
      // as an 'error' event; left unhandled, its rejection would end the app.
      void result?.downloadPromise?.catch(() => undefined)
    } catch (error) { console.warn(`[updates] Check failed: ${error instanceof Error ? error.message : error}`) }
  }

  stop(): void { for (const timer of this.timers) clearTimeout(timer); this.timers = [] }

  /** Restart into the downloaded version. Ask first if that would interrupt something: nothing here does. */
  async install(): Promise<void> {
    if (this.current.state !== 'ready') return
    this.set({ state: 'installing' })
    try {
      await this.options.prepare?.()
      this.updater.quitAndInstall(false, true)
    } catch (error) {
      console.error(`[updates] Could not install: ${error instanceof Error ? error.message : error}`)
      this.installFailed()
    }
    // Unless that failed already. The app should be gone long before this.
    if (this.status().state === 'installing') this.installTimer = setTimeout(() => this.installFailed(), INSTALL_TIMEOUT_MS)
  }

  /** For builds that cannot install updates: open the new version's release page. */
  openPage(): Promise<void> { return this.openUrl(this.current.url ?? this.releasesUrl) }

  private installFailed(): void {
    clearTimeout(this.installTimer)
    this.set({ state: 'error', error: 'The update did not install.' })
    // Quitting must not try, and perhaps ask for a password, again: the restarted app offers it anew.
    this.updater.autoInstallOnAppQuit = false
    this.options.relaunch?.()
  }

  /** Whether an update waits to be installed or is being installed: later checks must not disturb it. */
  private settled(): boolean { return this.current.state === 'ready' || this.current.state === 'installing' }

  private due(): boolean { return Date.now() - this.checkedAt >= (this.current.state === 'error' ? RETRY_AFTER_ERROR_MS : CHECK_EVERY_MS) }

  private set(patch: Partial<UpdateStatus>): void {
    this.current = { ...this.current, ...patch }
    if (this.current.state !== 'error') delete this.current.error
    this.onStatus(this.current)
  }
}
