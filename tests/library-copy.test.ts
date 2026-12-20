import Database from 'better-sqlite3'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PARTIAL_SUFFIX, copyVerified, isDataless, needsCopy, rebasePath, removePartials, repointPaths, scanTree } from '../src/main/library-copy'
import { removeTemp } from './helpers/temp'

// copy-library is a macOS tool for moving a library out of iCloud, which Windows does not have,
// and the tests of how it finds and repoints paths write them the macOS way.
const macOrLinux = process.platform === 'win32' ? describe.skip : describe
const folders: string[] = []
const scratch = () => { const folder = mkdtempSync(join(tmpdir(), 'rolla-copy-')); folders.push(folder); return folder }
afterEach(() => { for (const folder of folders.splice(0)) removeTemp(folder) })

macOrLinux('deciding what to copy', () => {
  it('copies a file that is missing, a different size, or older', () => {
    const source = { size: 100, mtimeMs: 1_700_000_000_000 }
    expect(needsCopy(source, null)).toBe(true)
    expect(needsCopy(source, { size: 99, mtimeMs: source.mtimeMs })).toBe(true)
    expect(needsCopy(source, { size: 100, mtimeMs: source.mtimeMs - 60_000 })).toBe(true)
    expect(needsCopy(source, { size: 100, mtimeMs: source.mtimeMs + 900 })).toBe(false)
  })

  it('recognises a file whose contents are only in iCloud', () => {
    expect(isDataless({ size: 467_482_819, blocks: 0 })).toBe(true)
    expect(isDataless({ size: 722_063_589, blocks: 1_410_288 })).toBe(false)
    expect(isDataless({ size: 0, blocks: 0 })).toBe(false)
  })

  it('lists files with their path inside the library and leaves out clutter', async () => {
    const root = scratch()
    mkdirSync(join(root, 'Passing', 'Vol'), { recursive: true })
    writeFileSync(join(root, 'Passing', 'Vol', 'Part 1.mp4'), 'video')
    writeFileSync(join(root, 'Passing', 'cover.jpg'), 'jpg')
    writeFileSync(join(root, '.DS_Store'), '')
    writeFileSync(join(root, 'Passing', 'Part 2.mp4' + PARTIAL_SUFFIX), 'half')
    symlinkSync(join(root, 'Passing', 'cover.jpg'), join(root, 'link.jpg'))
    const { files, skipped } = await scanTree(root)
    expect(files.map(file => file.rel)).toEqual([join('Passing', 'cover.jpg'), join('Passing', 'Vol', 'Part 1.mp4')])
    expect(files[1]).toMatchObject({ size: 5, cloud: false })
    expect(skipped.map(item => item.reason)).toEqual(['symbolic link'])
  })
})

describe('copying a file', () => {
  it('writes a verified copy with the original modification time and leaves nothing partial', async () => {
    const root = scratch()
    const source = join(root, 'source.mp4')
    writeFileSync(source, Buffer.alloc(3 << 20, 7))
    utimesSync(source, new Date('2025-09-08T00:36:00Z'), new Date('2025-09-08T00:36:00Z'))
    const destination = join(root, 'copy', 'deep', 'source.mp4')
    const stats = statSync(source)
    const { sha256 } = await copyVerified(source, destination, { expectedSize: stats.size, mtimeMs: stats.mtimeMs })
    expect(sha256).toHaveLength(64)
    expect(readFileSync(destination).equals(readFileSync(source))).toBe(true)
    expect(needsCopy(stats, statSync(destination))).toBe(false)
    expect(readdirSync(join(root, 'copy', 'deep'))).toEqual(['source.mp4'])
  })

  it('leaves no file behind when the size is wrong or the copy is stopped', async () => {
    const root = scratch()
    const source = join(root, 'source.mp4')
    writeFileSync(source, Buffer.alloc(1 << 20, 1))
    const destination = join(root, 'copy.mp4')
    await expect(copyVerified(source, destination, { expectedSize: 5, mtimeMs: Date.now() })).rejects.toThrow(/may have changed/)
    const stop = new AbortController(); stop.abort()
    await expect(copyVerified(source, destination, { expectedSize: 1 << 20, mtimeMs: Date.now(), signal: stop.signal })).rejects.toThrow()
    await expect(copyVerified(join(root, 'missing.mp4'), destination, { expectedSize: 1, mtimeMs: Date.now() })).rejects.toThrow()
    expect(readdirSync(root)).toEqual(['source.mp4'])
  })

  it('cleans up partial files from a stopped run', async () => {
    const root = scratch()
    mkdirSync(join(root, 'a'))
    writeFileSync(join(root, 'a', 'x.mp4' + PARTIAL_SUFFIX), 'half')
    writeFileSync(join(root, 'a', 'y.mp4'), 'whole')
    expect(await removePartials(root)).toBe(1)
    expect(readdirSync(join(root, 'a'))).toEqual(['y.mp4'])
  })
})

macOrLinux('pointing Rolla at the copies', () => {
  const ICLOUD = '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/BJJ/Instructionals'
  // Under a folder nothing creates, so the last test can check repointPaths makes no folders,
  // whatever is on the machine running the tests.
  const LOCAL = join(tmpdir(), `rolla-copy-never-created-${randomUUID()}`, 'BJJ Instructionals')

  it('moves a path only from inside the source folder', () => {
    expect(rebasePath(`${ICLOUD}/Passing/Part 1.mp4`, ICLOUD, LOCAL)).toBe(`${LOCAL}/Passing/Part 1.mp4`)
    expect(rebasePath(ICLOUD, `${ICLOUD}/`, LOCAL)).toBe(LOCAL)
    expect(rebasePath(`${ICLOUD} Old/Part 1.mp4`, ICLOUD, LOCAL)).toBeNull()
  })

  function library() {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE videos (id TEXT PRIMARY KEY, source_path TEXT NOT NULL, poster_path TEXT);
      CREATE TABLE instructionals (id TEXT PRIMARY KEY, cover_path TEXT);
      CREATE TABLE folder_import_jobs (id TEXT PRIMARY KEY, folder TEXT NOT NULL);`)
    const video = db.prepare('INSERT INTO videos (id, source_path, poster_path) VALUES (?, ?, ?)')
    video.run('copied', `${ICLOUD}/Passing/Part 1.mp4`, '/Users/me/Library/Application Support/Rolla/assets/p.jpg')
    video.run('waiting', `${ICLOUD}/Passing/Part 2.mp4`, null)
    video.run('elsewhere', `${ICLOUD} Old/Part 1.mp4`, null)
    db.prepare('INSERT INTO instructionals (id, cover_path) VALUES (?, ?)').run('i', `${ICLOUD}/Passing/cover.jpg`)
    db.prepare('INSERT INTO folder_import_jobs (id, folder) VALUES (?, ?)').run('j', `${ICLOUD}/Passing`)
    return db
  }
  const copied = new Set([`${LOCAL}/Passing/Part 1.mp4`, `${LOCAL}/Passing/cover.jpg`, `${LOCAL}/Passing`])
  const paths = (db: Database.Database) => (db.prepare('SELECT id, source_path AS path FROM videos ORDER BY id').all() as Array<{ id: string; path: string }>).map(row => `${row.id}: ${row.path}`)

  it('moves the paths whose copy is in place and leaves the rest on iCloud', () => {
    const db = library()
    const counts = repointPaths(db, ICLOUD, LOCAL, { ready: (_, next) => copied.has(next) })
    expect(counts).toEqual([
      { table: 'videos', column: 'source_path', moved: 1, waiting: 1 },
      { table: 'instructionals', column: 'cover_path', moved: 1, waiting: 0 },
      { table: 'folder_import_jobs', column: 'folder', moved: 1, waiting: 0 }
    ])
    expect(paths(db)).toEqual([`copied: ${LOCAL}/Passing/Part 1.mp4`, `elsewhere: ${ICLOUD} Old/Part 1.mp4`, `waiting: ${ICLOUD}/Passing/Part 2.mp4`])
    expect(db.prepare('SELECT poster_path AS p FROM videos WHERE id = ?').get('copied')).toEqual({ p: '/Users/me/Library/Application Support/Rolla/assets/p.jpg' })
    // Swapping the folders puts everything back.
    repointPaths(db, LOCAL, ICLOUD, { ready: () => true })
    expect(paths(db)).toEqual(paths(library()))
  })

  it('changes nothing on a dry run', () => {
    const db = library()
    const counts = repointPaths(db, ICLOUD, LOCAL, { ready: () => true, dryRun: true })
    expect(counts[0]).toMatchObject({ moved: 2, waiting: 0 })
    expect(paths(db)).toEqual(paths(library()))
  })

  it('rolls back every change when one fails', () => {
    const db = library()
    expect(() => repointPaths(db, ICLOUD, LOCAL, { ready: (_, next) => { if (next.endsWith('cover.jpg')) throw new Error('disk gone'); return true } })).toThrow('disk gone')
    expect(paths(db)).toEqual(paths(library()))
    expect(existsSync(LOCAL)).toBe(false)
  })
})
