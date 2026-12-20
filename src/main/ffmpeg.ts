import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'

/**
 * The ffmpeg executable to run.
 *
 * The packaged app ships its own ffmpeg in its resources folder (ffmpeg/ffmpeg, or ffmpeg.exe on Windows), built from source by
 * `npm run dist` (see scripts/build-ffmpeg.mjs). The binary that the ffmpeg-static package
 * downloads is fine for development, but it describes itself as not legally redistributable, so
 * the app never bundles it. When running from a checkout, use ffmpeg-static's binary, and if it
 * was ever packed into an asar archive, point at the unpacked copy (an executable cannot run from
 * inside an archive).
 */
export function resolveFfmpegPath(
  resourcesPath: string | undefined = typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined,
  staticPath: string | null = ffmpegStatic,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (resourcesPath) {
    const bundled = join(resourcesPath, 'ffmpeg', platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
    if (existsSync(bundled)) return bundled
  }
  return staticPath ? staticPath.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`) : null
}

export const ffmpegPath = resolveFfmpegPath()
