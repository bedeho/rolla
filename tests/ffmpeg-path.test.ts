import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveFfmpegPath } from '../src/main/ffmpeg'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('resolveFfmpegPath', () => {
  it('prefers the ffmpeg bundled in the packaged app', () => {
    const resources = mkdtempSync(join(tmpdir(), 'ffmpeg-path-')); temporary.push(resources)
    mkdirSync(join(resources, 'ffmpeg')); writeFileSync(join(resources, 'ffmpeg', 'ffmpeg'), '')
    expect(resolveFfmpegPath(resources, '/dev/ffmpeg-static/ffmpeg')).toBe(join(resources, 'ffmpeg', 'ffmpeg'))
  })

  it('uses ffmpeg-static when running from a checkout', () => {
    expect(resolveFfmpegPath('/nonexistent/resources', '/project/node_modules/ffmpeg-static/ffmpeg')).toBe('/project/node_modules/ffmpeg-static/ffmpeg')
  })

  it('points into app.asar.unpacked, since a binary cannot run from inside an archive', () => {
    expect(resolveFfmpegPath(undefined, '/App/Resources/app.asar/node_modules/ffmpeg-static/ffmpeg')).toBe('/App/Resources/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg')
  })

  it('returns null when there is no ffmpeg at all', () => {
    expect(resolveFfmpegPath(undefined, null)).toBeNull()
  })
})
