// Adds instructionals bought on BJJ Fanatics to the library: sign in, list the account's
// purchases, and download one into a folder that is imported with its chapters.
// The requests themselves, and why they look the way they do, are in bjjfanatics-api.ts.
//
// Sign-in happens in a window on its own session ('persist:bjjfanatics'), so the BJJ Fanatics
// cookies are kept apart from the app and survive restarts. Rolla never sees the password: it
// reads the members-area token from /account with those cookies, and keeps it in memory only.
import { BrowserWindow, session, shell, type Session } from 'electron'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AppDatabase } from './database'
import type { FanaticsDownload, FanaticsFailure, FanaticsImportStart, FanaticsLibrary, FanaticsMatch, FanaticsProduct, FanaticsResult } from '../shared/bjjfanatics'
import { ACCOUNT_URL, apiRequest, bugReportUrl, FanaticsError, handleize, LibraryResponse, LOGIN_URL, parseProductLink, planVolumes, ProductJs, ProductResponse, requestError, STORE_ORIGIN, SyncResponse, toFailure, tokenFromAccountPage, type Fetch, type LibraryProduct } from './bjjfanatics-api'
import { downloadInstructional, instructionalFolderName, type DownloadedVolume } from './fanatics-download'
import { findMatches, localInstructionals, type LocalInstructional } from './fanatics-match'

const PARTITION = 'persist:bjjfanatics'

export interface FanaticsDeps {
  db: AppDatabase
  /** Where downloaded instructionals are kept. Videos are referenced in place, so they stay there. */
  downloadsRoot: () => string
  ffmpeg: string | null
  appVersion: string
  parentWindow: () => BrowserWindow | null
  log: (message: string) => void
  emit: (download: FanaticsDownload) => void
  /** Adds a finished download to the library and returns the new instructional's id. */
  importDownload: (input: { title: string; coverPath: string | null; volumes: DownloadedVolume[]; sourceUrl: string }) => string
}

export class FanaticsService {
  private token: string | null = null
  private readonly ses: Session
  private readonly downloads = new Map<string, { state: FanaticsDownload; controller: AbortController }>()
  private signingIn: Promise<FanaticsResult<{ signedIn: true }>> | null = null
  private signInWindow: BrowserWindow | null = null
  private library: LibraryProduct[] = []

  constructor(private deps: FanaticsDeps) {
    this.ses = session.fromPartition(PARTITION)
    // Some sign-in providers turn away browsers that announce themselves as Electron.
    this.ses.setUserAgent(this.ses.getUserAgent().replace(/\s(?:Electron|rolla|Rolla)\/\S+/g, ''))
    // Downloads cut short by quitting: offer to continue rather than showing them as running.
    for (const row of deps.db.fanaticsLinks()) {
      if (row.status !== 'downloading') continue
      const error: FanaticsFailure = { kind: 'download', message: 'Rolla was closed during the download. Trying again continues where it stopped.', report: '' }
      deps.db.saveFanaticsLink({ ...row, status: 'failed', error: JSON.stringify(error) })
    }
  }

  // Store pages need the account's cookies; the library API needs only the token.
  private readonly storeFetch: Fetch = (url, init) => this.ses.fetch(url, { ...init, credentials: 'include' })
  private readonly apiFetch: Fetch = (url, init) => this.ses.fetch(url, { ...init, credentials: 'omit' })

  private async run<T>(operation: string, work: () => Promise<T>): Promise<FanaticsResult<T>> {
    try {
      return { ok: true, value: await work() }
    } catch (error) {
      const failure = this.failure(operation, error)
      return { ok: false, error: failure }
    }
  }
  private failure(operation: string, error: unknown): FanaticsFailure {
    const failure = toFailure(error, { operation, appVersion: this.deps.appVersion, platform: `${process.platform} ${process.arch}` })
    if (failure.kind !== 'signed-out' && failure.kind !== 'bad-link' && failure.kind !== 'not-owned') this.deps.log(`BJJ Fanatics: ${failure.report.replace(/\n/g, ' | ')}`)
    return failure
  }

  /** The members-area token, read from the account page with the saved sign-in cookies. */
  private async readToken(): Promise<string> {
    let response: Response
    try {
      response = await this.storeFetch(ACCOUNT_URL, { headers: { Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) })
    } catch (error) {
      throw requestError(error, 'GET /account')
    }
    if (!response.ok) throw new FanaticsError('integration', `The account page answered HTTP ${response.status}`, { request: 'GET /account', status: response.status })
    this.token = tokenFromAccountPage(await response.text(), response.url || ACCOUNT_URL)
    return this.token
  }
  /** Runs a request with the token, reading it again once if BJJ Fanatics no longer accepts it. */
  private async withToken<T>(request: (token: string) => Promise<T>): Promise<T> {
    const cached = this.token
    try {
      return await request(cached ?? (await this.readToken()))
    } catch (error) {
      if (!cached || !(error instanceof FanaticsError) || error.kind !== 'signed-out') throw error
      this.token = null
      return request(await this.readToken())
    }
  }

  signIn(): Promise<FanaticsResult<{ signedIn: true }>> {
    if (this.signInWindow && !this.signInWindow.isDestroyed()) this.signInWindow.focus()
    this.signingIn ??= new Promise<FanaticsResult<{ signedIn: true }>>(resolve => {
      const parent = this.deps.parentWindow() ?? undefined
      const window = new BrowserWindow({ parent, width: 520, height: 760, title: 'Sign in to BJJ Fanatics', autoHideMenuBar: true, webPreferences: { session: this.ses, sandbox: true, contextIsolation: true, nodeIntegration: false } })
      this.signInWindow = window
      let done = false
      const finish = (result: FanaticsResult<{ signedIn: true }>) => {
        if (done) return
        done = true
        this.signingIn = null
        this.signInWindow = null
        if (!window.isDestroyed()) window.close()
        resolve(result)
      }
      // "Sign in with Google" and Shop Pay open popups; keep them in the same session.
      window.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { parent: window, webPreferences: { session: this.ses, sandbox: true, contextIsolation: true, nodeIntegration: false } } }))
      const check = async () => {
        const url = new URL(window.webContents.getURL() || LOGIN_URL)
        // Signed in once the store shows the account page itself.
        if (url.hostname !== new URL(STORE_ORIGIN).hostname || !/^\/account\/?$/.test(url.pathname)) return
        try {
          this.token = null
          await this.readToken()
          finish({ ok: true, value: { signedIn: true } })
        } catch (error) {
          if (error instanceof FanaticsError && error.kind === 'signed-out') return
          finish({ ok: false, error: this.failure('sign in', error) })
        }
      }
      window.webContents.on('did-navigate', () => void check())
      window.webContents.on('did-finish-load', () => void check())
      window.on('closed', () => finish({ ok: false, error: { kind: 'signed-out', message: 'The sign-in window was closed before signing in.', report: '' } }))
      void window.loadURL(LOGIN_URL).catch(error => {
        // A redirect away from the login page (already signed in) also rejects; check() handles that.
        if (!done && !/ERR_ABORTED/.test(String(error))) finish({ ok: false, error: this.failure('open sign-in page', requestError(error, 'GET /account/login')) })
      })
    })
    return this.signingIn
  }

  async signOut(): Promise<void> {
    this.token = null
    this.library = []
    await this.ses.clearStorageData()
    await this.ses.clearCache()
  }

  /** Instructionals in the library, with their length and the product each is linked to. */
  private localLibrary(): LocalInstructional[] {
    return localInstructionals(this.deps.db)
  }

  private downloadState(productId: string): FanaticsDownload | null {
    const active = this.downloads.get(productId)
    if (active) return active.state
    const row = this.deps.db.fanaticsLinks().find(link => link.productId === productId)
    if (row?.status !== 'failed') return null
    let error: FanaticsFailure | null = null
    try { error = row.error ? (JSON.parse(row.error) as FanaticsFailure) : null } catch { /* shown without a reason */ }
    return { productId, title: row.title, status: 'failed', progress: 0, step: '', error }
  }
  downloadsShown(): FanaticsDownload[] {
    const ids = new Set([...this.downloads.keys(), ...this.deps.db.fanaticsLinks().map(link => link.productId)])
    return [...ids].flatMap(id => this.downloadState(id) ?? [])
  }

  listLibrary(sync = false): Promise<FanaticsResult<FanaticsLibrary>> {
    return this.run(sync ? 'refresh library' : 'list library', () => this.loadLibrary(sync))
  }
  private async loadLibrary(sync: boolean): Promise<FanaticsLibrary> {
    const products = await this.withToken(async token => {
      if (sync) {
        // Picking up new purchases is a bonus: the list is still worth showing if it fails.
        await apiRequest(this.apiFetch, token, 'POST', 'library/purchase-sync', SyncResponse).catch(error => {
          if (error instanceof FanaticsError && error.kind === 'signed-out') throw error
          this.deps.log(`BJJ Fanatics: purchase sync failed, listing anyway: ${error instanceof Error ? error.message : error}`)
        })
      }
      return (await apiRequest(this.apiFetch, token, 'GET', 'library/products', LibraryResponse)).products
    })
    this.library = products
    const local = this.localLibrary()
    const view: FanaticsProduct[] = products.map(product => ({ id: product.id, title: product.title, imageUrl: product.image ?? null, match: findMatches(product, local)[0] ?? null, download: this.downloadState(product.id) }))
    return { products: view, fetchedAt: new Date().toISOString() }
  }

  resolveLink(text: string): Promise<FanaticsResult<{ productId: string }>> {
    return this.run('open link', async () => {
      const link = parseProductLink(text)
      if (!link) throw new FanaticsError('bad-link', '')
      if (!this.library.length) await this.loadLibrary(false)
      let productId = 'id' in link ? link.id : this.library.find(product => handleize(product.title) === link.handle)?.id
      if (!productId && 'handle' in link) {
        // The store title changed since the handle was made: ask the store which product it is.
        let response: Response
        try { response = await this.storeFetch(`${STORE_ORIGIN}/products/${link.handle}.js`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }) } catch (error) { throw requestError(error, 'GET /products/<handle>.js') }
        if (response.status === 404) throw new FanaticsError('bad-link', 'There’s no BJJ Fanatics instructional at that link. Check the link and try again.')
        const parsed = ProductJs.safeParse(await response.json().catch(() => null))
        if (!response.ok || !parsed.success) throw new FanaticsError('integration', 'Could not read the product page', { request: 'GET /products/<handle>.js', status: response.status })
        productId = parsed.data.id
      }
      if (!productId || !this.library.some(product => product.id === productId)) throw new FanaticsError('not-owned', 'Not in library', { productId: productId ?? null })
      return { productId }
    })
  }

  startImport(productId: string, force = false): Promise<FanaticsResult<FanaticsImportStart>> {
    return this.run('add instructional', async (): Promise<FanaticsImportStart> => {
      const running = this.downloads.get(productId)
      if (running) return { state: 'started', download: running.state }
      const { product } = await this.withToken(token => apiRequest(this.apiFetch, token, 'GET', `library/products/${encodeURIComponent(productId)}`, ProductResponse))
      const volumes = planVolumes(product)
      const clips = volumes.flatMap(volume => volume.clips)
      const durationMs = clips.every(clip => clip.durationMs) ? clips.reduce((sum, clip) => sum + clip.durationMs!, 0) : 0
      // The library list's title names the instructor ("… by Nick Salles and Danny Maira").
      const title = this.library.find(item => item.id === productId)?.title ?? product.title
      const matches = findMatches({ id: productId, title, durationMs: durationMs || null }, this.localLibrary())
      if (matches[0]?.kind === 'linked') return { state: 'already-linked', match: matches[0] }
      if (matches.length && !force) return { state: 'confirm', matches, volumes: volumes.length, durationMs }
      return { state: 'started', download: this.beginDownload(productId, title, volumes, product.image ?? null) }
    })
  }

  private beginDownload(productId: string, title: string, volumes: ReturnType<typeof planVolumes>, imageUrl: string | null): FanaticsDownload {
    const controller = new AbortController()
    const entry = { state: { productId, title, status: 'downloading', progress: 0, step: 'Starting download', error: null } as FanaticsDownload, controller }
    this.downloads.set(productId, entry)
    const update = (patch: Partial<FanaticsDownload>) => { entry.state = { ...entry.state, ...patch }; this.deps.emit(entry.state) }
    this.deps.db.saveFanaticsLink({ productId, instructionalId: null, title, status: 'downloading', error: null })
    this.deps.log(`BJJ Fanatics: downloading ${title} (${volumes.length} volumes, ${volumes.flatMap(volume => volume.clips).length} chapters)`)
    void (async () => {
      const parent = this.deps.downloadsRoot()
      const staging = join(parent, `.partial-${productId}`)
      try {
        mkdirSync(parent, { recursive: true })
        const result = await downloadInstructional({
          volumes, staging, folder: instructionalFolderName(parent, title), coverUrl: imageUrl, ffmpeg: this.deps.ffmpeg,
          fetch: this.apiFetch, signal: controller.signal, onProgress: (progress, step) => update({ progress, step }),
        })
        update({ progress: 1, step: 'Adding to your library' })
        const instructionalId = this.deps.importDownload({ title, coverPath: result.coverPath, volumes: result.volumes, sourceUrl: `${STORE_ORIGIN}/products/${handleize(title)}` })
        this.deps.db.saveFanaticsLink({ productId, instructionalId, title, status: 'imported', error: null })
        this.deps.log(`BJJ Fanatics: added ${title}`)
        update({ status: 'completed', step: 'Added to your library' })
      } catch (error) {
        // Quitting: keep what was downloaded; the next start offers to continue.
        if (controller.signal.reason === 'quit') return
        if (controller.signal.aborted) {
          rmSync(staging, { recursive: true, force: true })
          this.deps.db.deleteFanaticsLink(productId)
          update({ status: 'cancelled', step: 'Cancelled' })
        } else {
          const failure = this.failure('download instructional', error)
          this.deps.db.saveFanaticsLink({ productId, instructionalId: null, title, status: 'failed', error: JSON.stringify(failure) })
          update({ status: 'failed', error: failure })
        }
      } finally {
        this.downloads.delete(productId)
      }
    })()
    return entry.state
  }

  link(productId: string, instructionalId: string): Promise<FanaticsResult<FanaticsMatch>> {
    return this.run('link instructional', async () => {
      const instructional = this.deps.db.listInstructionals().find(item => item.id === instructionalId)
      if (!instructional) throw new FanaticsError('download', 'That instructional is no longer in your library.')
      const title = this.library.find(item => item.id === productId)?.title ?? instructional.title
      this.deps.db.saveFanaticsLink({ productId, instructionalId, title, status: 'linked', error: null })
      return { kind: 'linked', instructionalId, title: instructional.title, reason: 'You marked this as the same instructional' }
    })
  }

  cancel(productId: string): void {
    const running = this.downloads.get(productId)
    if (running) { running.controller.abort(); return }
    const failed = this.downloadState(productId)
    if (!failed) return
    rmSync(join(this.deps.downloadsRoot(), `.partial-${productId}`), { recursive: true, force: true })
    this.deps.db.deleteFanaticsLink(productId)
    this.deps.emit({ ...failed, status: 'cancelled', step: 'Cancelled', error: null })
  }
  /** Stops downloads when the app quits; they show as interrupted and resume on Retry. */
  /** How many downloads are running now. */
  activeCount(): number { return this.downloads.size }

  shutdown(): void { for (const { controller } of this.downloads.values()) controller.abort('quit') }

  async reportBug(report: string): Promise<void> {
    await shell.openExternal(bugReportUrl(String(report).slice(0, 3000)))
  }
}
