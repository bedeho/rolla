import { existsSync, readdirSync, readlinkSync, renameSync, rmdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The app's data folder name from before it was renamed to Rolla. */
export const LEGACY_DATA_FOLDER = 'bjj-instructional-analyser'

export type LegacyDataResult = 'moved' | 'nothing-to-move' | 'legacy-app-running'

function lockOwnerIsAlive(folder: string): boolean {
  // Chromium's SingletonLock is a symlink to "<hostname>-<pid>".
  let target: string
  try { target = readlinkSync(join(folder, 'SingletonLock')) } catch { return false }
  const pid = Number(target.slice(target.lastIndexOf('-') + 1))
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

/**
 * Move the data folder used before the rename to its new location, so the
 * existing library, settings and assets carry over. Electron creates the new
 * folder, empty, before any app code runs, so an empty folder counts as not yet
 * used. Nothing moves when the new folder holds anything, or while the old app
 * still holds the old one. A data folder set elsewhere (tests, smoke runs) is
 * never touched, so a throwaway folder can never receive the real library.
 */
export function migrateLegacyDataFolder(appDataPath: string, userDataPath: string): LegacyDataResult {
  const legacy = join(appDataPath, LEGACY_DATA_FOLDER)
  const currentIsEmpty = !existsSync(userDataPath) || readdirSync(userDataPath).length === 0
  if (dirname(userDataPath) !== appDataPath || legacy === userDataPath || !currentIsEmpty || !existsSync(legacy)) return 'nothing-to-move'
  if (lockOwnerIsAlive(legacy)) return 'legacy-app-running'
  if (existsSync(userDataPath)) rmdirSync(userDataPath)
  renameSync(legacy, userDataPath)
  return 'moved'
}
