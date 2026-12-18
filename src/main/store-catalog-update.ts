// Newer store catalogues between releases, from the Rolla server (server/src/catalog.ts).
//
// The app ships a catalogue (store-catalog.ts). Now and then it asks the Rolla server whether it
// has a newer one of the same file format, and if so downloads it into the user data folder. The
// app uses whichever of the shipped and downloaded copies was compiled last. Only our server is
// ever contacted, never a store, and nothing about the user or their library is sent.
//
// A download is written to a temporary file, checked (size, SHA-256, that it opens and is the
// catalogue the server described) and then renamed into place, so a half-written or damaged file is
// never used. Each catalogue gets its own file name, so the copy the app has open is never written
// over; older downloads are deleted once the new one is in use.
import Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'

export interface CatalogMeta { format: number; compiledAt: string | null; stores: Record<string, number> }

/** What GET /catalog/v<format> answers. */
export interface CatalogManifest { format: number; compiledAt: string; bytes: number; sha256: string; stores?: Record<string, number>; download: string }

const DOWNLOAD = /^store-catalog-(\d{8}T\d{6}Z)\.sqlite$/
/** Far bigger than any catalogue: a guard against a server that sends something else. */
const MAX_BYTES = 200 * 1024 * 1024

/** The format, compile time and store counts recorded in a catalogue file, or null if it cannot be read. */
export function readCatalogMeta(file: string): CatalogMeta | null {
  if (!existsSync(file)) return null
  let db: Database.Database | null = null
  try {
    db = new Database(file, { readonly: true, fileMustExist: true })
    const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as Array<{ key: string; value: string }>).map(row => [row.key, row.value]))
    const format = Number(meta.get('format'))
    if (!Number.isInteger(format)) return null
    return { format, compiledAt: meta.get('compiled_at') ?? null, stores: JSON.parse(meta.get('stores') ?? '{}') as Record<string, number> }
  } catch { return null }
  finally { db?.close() }
}

const time = (at: string | null | undefined) => { const ms = at ? Date.parse(at) : NaN; return Number.isNaN(ms) ? -Infinity : ms }

/** The file name a download compiled at this time is kept under. */
export const downloadName = (compiledAt: string) => `store-catalog-${new Date(compiledAt).toISOString().replace(/[-:]|\.\d+/g, '')}.sqlite`

/** Downloaded catalogues in a folder, newest name first. */
export function downloadedCatalogs(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(name => DOWNLOAD.test(name)).sort().reverse().map(name => join(dir, name))
}

/**
 * The catalogue to open: the shipped one or a downloaded one, whichever of the right format was
 * compiled last. The shipped one wins a tie, and is returned when nothing is usable, so the
 * catalogue reports it as missing.
 */
export function newestCatalog(bundled: string, downloadDir: string, format: number): string {
  let best = { file: bundled, at: -Infinity }
  for (const file of [bundled, ...downloadedCatalogs(downloadDir)]) {
    const meta = readCatalogMeta(file)
    if (meta?.format === format && time(meta.compiledAt) > best.at) best = { file, at: time(meta.compiledAt) }
  }
  return best.file
}

/** Deletes downloaded catalogues other than this one, and unfinished downloads. A file still open elsewhere is left for next time. */
export function removeOtherDownloads(dir: string, keep: string | null): void {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    if (file !== keep && (DOWNLOAD.test(name) || name.endsWith('.partial'))) {
      try { rmSync(file, { force: true }) } catch { /* Windows keeps open files; tried again next launch. */ }
    }
  }
}

type Fetch = (url: string, init: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>

export interface CatalogUpdaterOptions {
  /** The Rolla server. Null turns updates off. */
  url: string | null
  /** Where downloads are kept: a folder of their own in the user data folder. */
  dir: string
  /** The file format this version of the app reads. */
  format: number
  /** When the catalogue in use was compiled. */
  current: () => string | null
  /** Called with a newer catalogue, written and checked, for the app to switch to. */
  onUpdate: (file: string) => void
  fetch?: Fetch
  log?: (message: string) => void
  /** The first check, this long after start(): launching stays quick. */
  firstCheckMs?: number
  /** Between checks while the app stays open. */
  intervalMs?: number
}

export type CheckResult = 'off' | 'none' | 'current' | 'updated'

export class CatalogUpdater {
  private readonly url: string | null
  private readonly fetch: Fetch
  private etag: string | null = null
  private running: Promise<CheckResult> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private options: CatalogUpdaterOptions) {
    this.url = options.url ? options.url.replace(/\/+$/, '') : null
    this.fetch = options.fetch ?? ((url, init) => fetch(url, init))
  }

  /** Checks a little after launch, then every intervalMs. Errors are only logged: the catalogue in use stays. */
  start(): void {
    if (!this.url || this.timer) return
    const run = (delay: number) => {
      this.timer = setTimeout(() => {
        void this.check().catch(error => this.options.log?.(`Could not check for a newer store catalogue: ${error instanceof Error ? error.message : String(error)}`))
          .finally(() => { if (this.timer) run(this.options.intervalMs ?? 12 * 3_600_000) })
      }, delay)
      this.timer.unref?.()
    }
    run(this.options.firstCheckMs ?? 60_000)
  }

  stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = null }

  /** Asks the server once, downloading a newer catalogue if it has one. */
  check(): Promise<CheckResult> {
    this.running ??= this.checkNow().finally(() => { this.running = null })
    return this.running
  }

  private async checkNow(): Promise<CheckResult> {
    if (!this.url) return 'off'
    const { format } = this.options
    const response = await this.fetch(`${this.url}/catalog/v${format}`, {
      headers: { Accept: 'application/json', ...(this.etag ? { 'If-None-Match': this.etag } : {}) },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.status === 304) return 'current'
    if (response.status === 404 || response.status === 503) return 'none'
    if (!response.ok) throw new Error(`the Rolla server answered HTTP ${response.status}`)
    const manifest = await response.json() as Partial<CatalogManifest>
    if (manifest.format !== format || typeof manifest.compiledAt !== 'string' || typeof manifest.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.sha256)
      || typeof manifest.bytes !== 'number' || manifest.bytes <= 0 || manifest.bytes > MAX_BYTES || typeof manifest.download !== 'string' || !manifest.download.startsWith('/catalog/')
      || Number.isNaN(Date.parse(manifest.compiledAt))) throw new Error('the Rolla server described its catalogue in a way this version does not understand')
    const etag = response.headers.get('ETag')
    if (time(manifest.compiledAt) <= time(this.options.current())) { this.etag = etag; return 'current' }

    const file = await this.download(manifest as CatalogManifest)
    this.etag = etag
    this.options.log?.(`Downloaded the store catalogue compiled at ${manifest.compiledAt}.`)
    this.options.onUpdate(file)
    removeOtherDownloads(this.options.dir, file)
    return 'updated'
  }

  /** Downloads the file the manifest describes, checks it, and moves it into place. */
  private async download(manifest: CatalogManifest): Promise<string> {
    mkdirSync(this.options.dir, { recursive: true })
    const target = join(this.options.dir, downloadName(manifest.compiledAt))
    const partial = join(this.options.dir, `${randomUUID()}.partial`)
    try {
      const response = await this.fetch(`${this.url}${manifest.download}`, { signal: AbortSignal.timeout(15 * 60_000) })
      if (!response.ok || !response.body) throw new Error(`the Rolla server answered HTTP ${response.status} for the catalogue file`)
      const hash = createHash('sha256')
      const fd = openSync(partial, 'w')
      let size = 0
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          size += chunk.byteLength
          if (size > manifest.bytes) throw new Error('the catalogue file is larger than the server said')
          hash.update(chunk)
          for (let offset = 0; offset < chunk.byteLength;) offset += writeSync(fd, chunk, offset)
        }
        fsyncSync(fd)
      } finally { closeSync(fd) }
      if (size !== manifest.bytes) throw new Error('the catalogue file was cut short')
      if (hash.digest('hex') !== manifest.sha256) throw new Error('the catalogue file is not the one the server described')
      const meta = readCatalogMeta(partial)
      if (meta?.format !== this.options.format || time(meta.compiledAt) !== time(manifest.compiledAt)) throw new Error('the downloaded catalogue does not open, or is not the one the server described')
      renameSync(partial, target)
      return target
    } finally { rmSync(partial, { force: true }) }
  }
}
