// Videos in iCloud Drive may be "dataless": macOS keeps the file's name and size but
// has moved its contents to iCloud. Reading such a file blocks until all of it has
// downloaded, which for an instructional volume takes minutes, so playback checks
// first and asks iCloud for the file instead of starting ffmpeg on it.
import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'

export type FileState = 'local' | 'cloud' | 'missing'

/**
 * Whether a file's contents are on this Mac. A dataless file reports its full size
 * but occupies no disk blocks. Other systems have no such files (and Windows
 * reports no blocks at all), so there every file that exists counts as local.
 */
export function fileStateFromStat(stat: { size: number; blocks: number } | null, platform: NodeJS.Platform = process.platform): FileState {
  if (!stat) return 'missing'
  if (platform !== 'darwin') return 'local'
  return stat.size > 0 && stat.blocks === 0 ? 'cloud' : 'local'
}

export function fileState(path: string): FileState {
  try { return fileStateFromStat(statSync(path)) } catch { return 'missing' }
}

// When each file was last asked for, so repeated checks don't pile up requests.
const requested = new Map<string, number>()
const REQUEST_AGAIN_MS = 60_000

/**
 * Ask iCloud to download a dataless file in the background. `brctl download`
 * returns at once; if it is unavailable or refuses, reading a byte in a separate
 * process makes macOS fetch the file just the same, without blocking Rolla.
 */
export function requestDownload(path: string, now = Date.now()): boolean {
  if ((requested.get(path) ?? 0) + REQUEST_AGAIN_MS > now) return false
  requested.set(path, now)
  const fallback = () => { spawn('/usr/bin/head', ['-c', '1', path], { stdio: 'ignore' }).on('error', () => undefined) }
  const child = spawn('/usr/bin/brctl', ['download', path], { stdio: 'ignore' })
  child.on('error', fallback)
  child.on('exit', code => { if (code !== 0) fallback() })
  return true
}
