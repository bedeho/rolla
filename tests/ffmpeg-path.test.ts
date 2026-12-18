import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveFfmpegPath } from '../src/main/ffmpeg'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })

describe('resolveFfmpegPath', () => {
  it('prefers the ffmpeg bundled in the packaged app', () => {
    const resources = mkdtempSync(join(tmpdir(), 'ffmpeg-path-')); temporary.push(resources)
    mkdirSync(join(resources, 'ffmpeg')); writeFileSync(join(resources, 'ffmpeg', 'ffmpeg'), '')
    expect(resolveFfmpegPath(resources, '/dev/ffmpeg-static/ffmpeg', 'darwin')).toBe(join(resources, 'ffmpeg', 'ffmpeg'))
  })

  it('looks for ffmpeg.exe on Windows', () => {
    const resources = mkdtempSync(join(tmpdir(), 'ffmpeg-path-')); temporary.push(resources)
    mkdirSync(join(resources, 'ffmpeg')); writeFileSync(join(resources, 'ffmpeg', 'ffmpeg.exe'), '')
    expect(resolveFfmpegPath(resources, null, 'win32')).toBe(join(resources, 'ffmpeg', 'ffmpeg.exe'))
    expect(resolveFfmpegPath(resources, null, 'linux')).toBeNull()
  })

  it('uses ffmpeg-static when running from a checkout', () => {
    expect(resolveFfmpegPath('/nonexistent/resources', '/project/node_modules/ffmpeg-static/ffmpeg')).toBe('/project/node_modules/ffmpeg-static/ffmpeg')
  })

  it('points into app.asar.unpacked, since a binary cannot run from inside an archive', () => {
    const asar = join('/App', 'Resources', 'app.asar', 'node_modules', 'ffmpeg-static', 'ffmpeg')
    expect(resolveFfmpegPath(undefined, asar)).toBe(join('/App', 'Resources', 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', 'ffmpeg'))
  })

  it('returns null when there is no ffmpeg at all', () => {
    expect(resolveFfmpegPath(undefined, null)).toBeNull()
  })
})
