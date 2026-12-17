import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
import { inspectMediaFile } from '../src/main/library-import'

describe('instructional media validation', () => {
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('reports an unreadable source so folder imports can retry it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'rolla-read-test-'))
    try {
      const file = join(directory, 'lesson.mp4')
      writeFileSync(file, 'temporarily unavailable')
      chmodSync(file, 0)
      await expect(inspectMediaFile(file)).rejects.toMatchObject({ code: 'EACCES' })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('rejects ANSI sidecars and single frames, and accepts a movie with a partial-download extension', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'rolla-media-test-'))
    try {
      const sidecar = join(directory, 'release.nfo')
      writeFileSync(sidecar, 'Release information\n'.repeat(80))
      expect(await inspectMediaFile(sidecar)).toBeNull()

      const cover = join(directory, 'cover.jpg')
      execFileSync(ffmpegPath!, ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=32x32', '-frames:v', '1', cover])
      expect(await inspectMediaFile(cover)).toBe('image')

      const movie = join(directory, 'lesson.part')
      const encode = (frames: number) => execFileSync(ffmpegPath!, [
        '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=size=32x32',
        '-frames:v', String(frames), '-c:v', 'libx264', '-f', 'mp4', movie,
      ])
      encode(1)
      expect(await inspectMediaFile(movie)).toBeNull()
      encode(2)
      expect(await inspectMediaFile(movie)).toBe('video')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
