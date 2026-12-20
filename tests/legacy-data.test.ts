import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LEGACY_DATA_FOLDER, migrateLegacyDataFolder, rebaseLegacyDataPaths } from '../src/main/legacy-data'
import { AppDatabase } from '../src/main/database'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) removeTemp(root) })

function setup(): { appData: string; legacy: string; current: string } {
  const appData = mkdtempSync(join(tmpdir(), 'rolla-legacy-')); roots.push(appData)
  const legacy = join(appData, LEGACY_DATA_FOLDER)
  mkdirSync(legacy); writeFileSync(join(legacy, 'library.sqlite'), 'library')
  return { appData, legacy, current: join(appData, 'Rolla') }
}

describe('migrateLegacyDataFolder', () => {
  it('moves the old data folder to the new location', () => {
    const { appData, legacy, current } = setup()
    expect(migrateLegacyDataFolder(appData, current)).toBe('moved')
    expect(existsSync(legacy)).toBe(false)
    expect(readFileSync(join(current, 'library.sqlite'), 'utf8')).toBe('library')
  })

  it('replaces the empty folder Electron creates at startup', () => {
    const { appData, current } = setup()
    mkdirSync(current)
    expect(migrateLegacyDataFolder(appData, current)).toBe('moved')
    expect(readFileSync(join(current, 'library.sqlite'), 'utf8')).toBe('library')
  })

  it('leaves both folders alone when the new one is already in use', () => {
    const { appData, legacy, current } = setup()
    mkdirSync(current); writeFileSync(join(current, 'settings.json'), '{}')
    expect(migrateLegacyDataFolder(appData, current)).toBe('nothing-to-move')
    expect(existsSync(join(legacy, 'library.sqlite'))).toBe(true)
  })

  it('never moves into a data folder set somewhere else', () => {
    const { appData, legacy } = setup()
    const elsewhere = mkdtempSync(join(tmpdir(), 'rolla-smoke-')); roots.push(elsewhere)
    expect(migrateLegacyDataFolder(appData, elsewhere)).toBe('nothing-to-move')
    expect(existsSync(join(legacy, 'library.sqlite'))).toBe(true)
  })

  it('does nothing when there is no old folder', () => {
    const appData = mkdtempSync(join(tmpdir(), 'rolla-legacy-')); roots.push(appData)
    expect(migrateLegacyDataFolder(appData, join(appData, 'Rolla'))).toBe('nothing-to-move')
  })

  it('refuses while the old app still holds the folder', () => {
    const { appData, legacy, current } = setup()
    symlinkSync(`host-${process.pid}`, join(legacy, 'SingletonLock'))
    expect(migrateLegacyDataFolder(appData, current)).toBe('legacy-app-running')
    expect(existsSync(current)).toBe(false)
  })

  it('moves the folder when its lock is stale', () => {
    const { appData, legacy, current } = setup()
    symlinkSync('host-2147483646', join(legacy, 'SingletonLock'))
    expect(migrateLegacyDataFolder(appData, current)).toBe('moved')
  })
})

describe('rebaseLegacyDataPaths', () => {
  const library = (folder: string) => new AppDatabase(join(folder, 'library.sqlite'))

  it('points paths into the old folder at the moved folder, and only those', () => {
    const { appData, legacy, current } = setup()
    rmSync(join(legacy, 'library.sqlite'))
    const db = library(legacy)
    const course = db.createInstructional('Guard', '/Users/me/Guard/cover.jpg')
    db.updateInstructionalCoverThumbnail(course.id, join(legacy, 'assets', 'covers', `${course.id}.jpg`))
    db.createVideo({ instructionalId: course.id, title: 'Recovered', sourcePath: join(legacy, 'assets', 'v1', 'recovered.mp4'), sourceSize: 1, sourceMtimeMs: 1 })
    db.createVideo({ instructionalId: course.id, title: 'Original', sourcePath: '/Users/me/Guard/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.createVideo({ instructionalId: course.id, title: 'Look-alike', sourcePath: `${legacy}-backup/1.mp4`, sourceSize: 1, sourceMtimeMs: 1 })
    db.close()
    expect(migrateLegacyDataFolder(appData, current)).toBe('moved')

    const moved = library(current)
    expect(rebaseLegacyDataPaths(moved, appData, current)).toBe(2)
    expect(moved.listInstructionals()[0]).toMatchObject({ coverPath: '/Users/me/Guard/cover.jpg', coverThumbnailPath: join(current, 'assets', 'covers', `${course.id}.jpg`) })
    expect(moved.listVideos().map(video => video.sourcePath).sort()).toEqual([`${legacy}-backup/1.mp4`, '/Users/me/Guard/1.mp4', join(current, 'assets', 'v1', 'recovered.mp4')].sort())
    expect(rebaseLegacyDataPaths(moved, appData, current)).toBe(0)
    moved.close()
  })

  it('leaves paths alone while the old folder still exists', () => {
    const { appData, current } = setup()
    expect(rebaseLegacyDataPaths({ rebaseDataPaths: () => { throw new Error('should not run') } }, appData, current)).toBe(0)
  })

  it('never rewrites a data folder set somewhere else', () => {
    const appData = mkdtempSync(join(tmpdir(), 'rolla-legacy-')); roots.push(appData)
    const elsewhere = mkdtempSync(join(tmpdir(), 'rolla-smoke-')); roots.push(elsewhere)
    expect(rebaseLegacyDataPaths({ rebaseDataPaths: () => { throw new Error('should not run') } }, appData, elsewhere)).toBe(0)
  })
})
