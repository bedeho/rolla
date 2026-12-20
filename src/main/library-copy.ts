// Copying the video library out of a cloud folder (iCloud Drive) onto a local disk, and
// pointing Rolla's stored paths at the copies. scripts/copy-library.mjs drives this; it
// runs under `node --experimental-strip-types`, so this module imports only Node built-ins.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, type Stats } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'

/** Written next to the copy while it is in progress, renamed once it is verified. */
export const PARTIAL_SUFFIX = '.rolla-partial'
/** Folder inside the destination that holds the copy's log, records and database backups. */
export const STATE_DIR = '.rolla-copy'

const IGNORED_NAMES = new Set(['.DS_Store', '.localized', 'Icon\r'])
// Before macOS 14, iCloud stood in for an undownloaded file with ".Name.icloud".
const OLD_ICLOUD_STUB = /^\..+\.icloud$/

export interface SourceFile {
  /** Path inside the source folder, which is also its path inside the destination. */
  rel: string
  path: string
  size: number
  mtimeMs: number
  /** Only in iCloud: macOS knows its size but its contents are not on this Mac. */
  cloud: boolean
}

/** A file whose contents are in iCloud reports its full size but occupies no disk blocks. */
export function isDataless(stats: Pick<Stats, 'size' | 'blocks'>): boolean {
  return stats.size > 0 && stats.blocks === 0
}

/** Every file under `root`, with what was left out and why. */
export async function scanTree(root: string): Promise<{ files: SourceFile[]; skipped: Array<{ path: string; reason: string }> }> {
  const files: SourceFile[] = []
  const skipped: Array<{ path: string; reason: string }> = []
  const walk = async (folder: string): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const path = join(folder, entry.name)
      if (IGNORED_NAMES.has(entry.name) || entry.name.endsWith(PARTIAL_SUFFIX)) continue
      if (entry.isDirectory()) { if (entry.name !== STATE_DIR) await walk(path); continue }
      if (entry.isSymbolicLink()) { skipped.push({ path, reason: 'symbolic link' }); continue }
      if (!entry.isFile()) { skipped.push({ path, reason: 'not a regular file' }); continue }
      if (OLD_ICLOUD_STUB.test(entry.name)) { skipped.push({ path, reason: 'old-style iCloud placeholder: open the folder in Finder to download it' }); continue }
      const stats = await lstat(path)
      files.push({ rel: relative(root, path), path, size: stats.size, mtimeMs: stats.mtimeMs, cloud: isDataless(stats) })
    }
  }
  await walk(root)
  return { files, skipped }
}

/** A copy is current when it has the source's size and modification time (set when copied). */
export function needsCopy(source: { size: number; mtimeMs: number }, copy: { size: number; mtimeMs: number } | null): boolean {
  return !copy || copy.size !== source.size || Math.abs(copy.mtimeMs - source.mtimeMs) >= 2000
}

export async function statOrNull(path: string): Promise<Stats | null> {
  try { return await stat(path) } catch { return null }
}

async function sha256(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path, { highWaterMark: 8 << 20 }), async (chunks: AsyncIterable<Buffer>) => { for await (const chunk of chunks) hash.update(chunk) }, { signal })
  return hash.digest('hex')
}

/**
 * Copy `source` to `destination` so that a copy never appears half-written: it is
 * written to a partial file, flushed to disk, read back and checked against the
 * source's SHA-256, given the source's modification time and only then renamed into
 * place. On any failure, or when `signal` aborts, the partial file is removed.
 */
export async function copyVerified(source: string, destination: string, options: { expectedSize: number; mtimeMs: number; signal?: AbortSignal; onBytes?: (bytes: number) => void }): Promise<{ sha256: string }> {
  const partial = destination + PARTIAL_SUFFIX
  await mkdir(dirname(destination), { recursive: true })
  await rm(partial, { force: true })
  // Windows can't delete a file that is still open, so a failed copy waits for this to close.
  const output = createWriteStream(partial)
  const closed = new Promise<void>((resolve) => output.once('close', () => resolve()))
  try {
    const hash = createHash('sha256')
    let bytes = 0
    await pipeline(
      createReadStream(source, { highWaterMark: 8 << 20 }),
      async function* (chunks) { for await (const chunk of chunks) { const buffer = chunk as Buffer; hash.update(buffer); bytes += buffer.length; options.onBytes?.(buffer.length); yield buffer } },
      output,
      { signal: options.signal }
    )
    if (bytes !== options.expectedSize) throw new Error(`Read ${bytes} bytes but the file is ${options.expectedSize} bytes; it may have changed while copying`)
    const handle = await open(partial, 'r+')
    try { await handle.sync() } finally { await handle.close() }
    const digest = hash.digest('hex')
    if (await sha256(partial, options.signal) !== digest) throw new Error('The copy does not match the original (checksum differs)')
    const mtime = new Date(options.mtimeMs)
    await utimes(partial, mtime, mtime)
    await rename(partial, destination)
    return { sha256: digest }
  } catch (error) {
    output.destroy()
    await closed
    await rm(partial, { force: true })
    throw error
  }
}

/** Remove partial files a stopped run left behind. Returns how many. */
export async function removePartials(root: string): Promise<number> {
  let removed = 0
  const walk = async (folder: string): Promise<void> => {
    let entries
    try { entries = await readdir(folder, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) { if (entry.name !== STATE_DIR) await walk(path) }
      else if (entry.name.endsWith(PARTIAL_SUFFIX)) { await rm(path, { force: true }); removed++ }
    }
  }
  await walk(root)
  return removed
}

/** Every column where Rolla stores a path to a file (or, for imports, a folder) of the library. */
export const PATH_COLUMNS: ReadonlyArray<{ table: string; column: string; kind: 'file' | 'folder' }> = [
  { table: 'videos', column: 'source_path', kind: 'file' },
  { table: 'videos', column: 'poster_path', kind: 'file' },
  { table: 'instructionals', column: 'cover_path', kind: 'file' },
  { table: 'instructionals', column: 'cover_thumbnail_path', kind: 'file' },
  { table: 'derivatives', column: 'path', kind: 'file' },
  { table: 'visual_frames', column: 'path', kind: 'file' },
  { table: 'folder_import_items', column: 'path', kind: 'file' },
  { table: 'folder_import_jobs', column: 'folder', kind: 'folder' }
]

/** The parts of better-sqlite3 and node:sqlite that repointing needs. */
export interface PathDatabase {
  exec(sql: string): unknown
  prepare(sql: string): { all(...params: unknown[]): unknown[]; run(...params: unknown[]): unknown }
}

export interface RepointCount { table: string; column: string; moved: number; waiting: number }

const trimSeparator = (path: string) => (path.length > 1 && path.endsWith(sep) ? path.slice(0, -1) : path)

/** `path` moved from under `fromRoot` to under `toRoot`, or null when it is not under `fromRoot`. */
export function rebasePath(path: string, fromRoot: string, toRoot: string): string | null {
  const from = trimSeparator(fromRoot)
  if (path !== from && !path.startsWith(from + sep)) return null
  return trimSeparator(toRoot) + path.slice(from.length)
}

/**
 * Point stored paths under `fromRoot` at the same place under `toRoot`, one path at a
 * time, and only when `ready` says the copy is there. Paths whose copy is not ready keep
 * pointing at the original, so this can run after every copy session.
 */
export function repointPaths(db: PathDatabase, fromRoot: string, toRoot: string, options: { ready: (oldPath: string, newPath: string, kind: 'file' | 'folder') => boolean; dryRun?: boolean }): RepointCount[] {
  const from = trimSeparator(fromRoot)
  const counts: RepointCount[] = []
  db.exec('BEGIN')
  try {
    for (const { table, column, kind } of PATH_COLUMNS) {
      const columns = (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{ name: string }>).map(row => row.name)
      if (!columns.includes(column)) continue
      const rows = db.prepare(`SELECT rowid AS id, ${column} AS path FROM ${table} WHERE ${column} = ? OR substr(${column}, 1, ?) = ?`).all(from, from.length + 1, from + sep) as Array<{ id: number; path: string }>
      const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`)
      const count = { table, column, moved: 0, waiting: 0 }
      for (const row of rows) {
        const next = rebasePath(row.path, from, toRoot)
        if (next === null) continue
        if (!options.ready(row.path, next, kind)) { count.waiting++; continue }
        if (!options.dryRun) update.run(next, row.id)
        count.moved++
      }
      if (rows.length) counts.push(count)
    }
    db.exec(options.dryRun ? 'ROLLBACK' : 'COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return counts
}
