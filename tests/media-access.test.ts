import { describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { servableMediaPath } from '../src/main/media-access'

describe('files the rolla-media scheme serves', () => {
  const dataRoot = resolve('/data/Rolla')
  const video = resolve('/Volumes/Library/Guard/Volume 1.mp4')
  const library = (path: string) => path === video

  it('serves what Rolla keeps in its data folder', () => {
    const frame = join(dataRoot, 'assets', 'video-1', 'frame.jpg')
    expect(servableMediaPath(frame, dataRoot, library)).toBe(frame)
  })

  it('serves a video or cover of the library, wherever it is', () => {
    expect(servableMediaPath(video, dataRoot, library)).toBe(video)
  })

  it('serves no other file', () => {
    expect(servableMediaPath(resolve('/etc/passwd'), dataRoot, library)).toBeNull()
    expect(servableMediaPath(resolve('/Volumes/Library/Guard/Volume 2.mp4'), dataRoot, library)).toBeNull()
    expect(servableMediaPath(dataRoot, dataRoot, library)).toBeNull()
    expect(servableMediaPath(null, dataRoot, library)).toBeNull()
    expect(servableMediaPath('relative/file.jpg', dataRoot, library)).toBeNull()
  })

  it('does not let ".." climb out of the data folder', () => {
    expect(servableMediaPath(`${dataRoot}/assets/../../../etc/passwd`, dataRoot, library)).toBeNull()
    expect(servableMediaPath(`${dataRoot}-other/file.jpg`, dataRoot, library)).toBeNull()
  })
})
