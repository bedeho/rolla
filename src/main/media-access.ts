// Which files the rolla-media: scheme may serve to Rolla's page.
import { isAbsolute, relative, resolve } from 'node:path'

/**
 * The file a rolla-media: address names, if the page may have it: something in Rolla's own data
 * folder (frames, clips, cover thumbnails, the sample and downloaded instructionals), or a video
 * or cover image of the library. Null for any other file, so a page that went wrong could not
 * read the rest of the disk through this scheme. The path is made absolute first, so ".." in it
 * cannot climb out of the data folder.
 */
export function servableMediaPath(requested: string | null, dataRoot: string, isLibraryFile: (path: string) => boolean): string | null {
  if (!requested || !isAbsolute(requested)) return null
  const path = resolve(requested)
  const inside = relative(resolve(dataRoot), path)
  if (inside && !inside.startsWith('..') && !isAbsolute(inside)) return path
  return isLibraryFile(path) || isLibraryFile(requested) ? path : null
}
