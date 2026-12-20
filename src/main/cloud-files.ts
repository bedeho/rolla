// Videos in a cloud folder (iCloud Drive, Dropbox, Google Drive, OneDrive…) may be
// "dataless": macOS keeps the file's name and size but its contents are still in the
// cloud. Reading such a file blocks until all of it has downloaded, which for an
// instructional volume takes minutes, so playback checks first and asks macOS for the
// file instead of starting ffmpeg on it.
import { execFile, spawn } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { cloudService } from '../shared/cloud-storage'

export type FileState = 'local' | 'cloud' | 'missing'

/** macOS's mark on a file whose contents are not on disk (SF_DATALESS in <sys/stat.h>). */
const SF_DATALESS = 0x40000000

export interface FileFacts {
  size: number
  blocks: number
  /** The file's BSD flags, or null when they could not be read. */
  flags: number | null
  /** Whether the file sits in a cloud service's synced folder. */
  inCloudFolder: boolean
}

/**
 * Whether a file's contents are on this Mac. A dataless file reports its full size but
 * occupies no disk blocks, and macOS marks it as dataless. Some network and FUSE drives
 * report no blocks for every file, so no blocks alone is not enough: the file must also
 * carry the mark or sit in a cloud folder. Other systems have no such files (and Windows
 * reports no blocks at all), so there every file that exists counts as local.
 */
export function fileStateFrom(facts: FileFacts | null, platform: NodeJS.Platform = process.platform): FileState {
  if (!facts) return 'missing'
  if (platform !== 'darwin' || facts.size === 0 || facts.blocks > 0) return 'local'
  return (facts.flags !== null && (facts.flags & SF_DATALESS) !== 0) || facts.inCloudFolder ? 'cloud' : 'local'
}

/** The file's BSD flags, read without opening it, so a dataless file stays in the cloud. */
function readFlags(path: string): Promise<number | null> {
  return new Promise(resolve => {
    execFile('/usr/bin/stat', ['-f', '%Xf', path], { timeout: 2000 }, (error, stdout) => {
      const flags = error ? NaN : parseInt(stdout.trim(), 16)
      resolve(Number.isFinite(flags) ? flags : null)
    })
  })
}

export async function fileState(path: string): Promise<FileState> {
  const stats = await stat(path).catch(() => null)
  if (!stats) return 'missing'
  // Only a file with a size but no blocks needs the closer look.
  if (process.platform !== 'darwin' || stats.size === 0 || stats.blocks > 0) return 'local'
  const real = await realpath(path).catch(() => path)
  const inCloudFolder = cloudService(real) !== null
  return fileStateFrom({ size: stats.size, blocks: stats.blocks, flags: inCloudFolder ? null : await readFlags(path), inCloudFolder })
}

// When each file was last asked for, so repeated checks don't pile up requests.
const requested = new Map<string, number>()
const REQUEST_AGAIN_MS = 60_000

/**
 * Ask macOS to download a dataless file in the background. `brctl download` returns at
 * once but works only for iCloud Drive; for other services, or if it refuses, reading a
 * byte in a separate process makes macOS fetch the file just the same, without blocking
 * Rolla.
 */
export function requestDownload(path: string, now = Date.now()): boolean {
  if ((requested.get(path) ?? 0) + REQUEST_AGAIN_MS > now) return false
  requested.set(path, now)
  const fallback = () => { spawn('/usr/bin/head', ['-c', '1', path], { stdio: 'ignore' }).on('error', () => undefined) }
  const service = cloudService(path)
  if (service !== null && service !== 'iCloud Drive') { fallback(); return true }
  const child = spawn('/usr/bin/brctl', ['download', path], { stdio: 'ignore' })
  child.on('error', fallback)
  child.on('exit', code => { if (code !== 0) fallback() })
  return true
}
