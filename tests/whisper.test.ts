import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODEL_DOWNLOADING_MESSAGE, whisperMissing, whisperMissingMessage, whisperPaths } from '../src/main/whisper'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
const project = () => { const dir = mkdtempSync(join(tmpdir(), 'whisper-paths-')); temporary.push(dir); mkdirSync(join(dir, 'out', 'main', 'chunks'), { recursive: true }); writeFileSync(join(dir, 'package.json'), '{}'); return dir }
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })

describe('whisperPaths', () => {
  it('resolves from the bundle location, not the working directory', () => {
    const root = project()
    const paths = whisperPaths({}, join(root, 'out', 'main'), 'darwin')
    expect(paths.root).toBe(join(root, 'resources', 'whisper'))
    expect(paths.binary).toBe(join(root, 'resources', 'whisper', 'source', 'main'))
    expect(paths.model).toBe(join(root, 'resources', 'whisper', 'models', 'ggml-small.bin'))
  })

  it('finds the project root from a bundler chunk folder', () => {
    const root = project()
    expect(whisperPaths({}, join(root, 'out', 'main', 'chunks')).root).toBe(join(root, 'resources', 'whisper'))
  })

  it('finds a CMake-built whisper-cli when there is no legacy main binary', () => {
    const root = project(); const bin = join(root, 'resources', 'whisper', 'source', 'build', 'bin')
    mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, 'whisper-cli'), '')
    expect(whisperPaths({}, join(root, 'out', 'main'), 'linux').binary).toBe(join(bin, 'whisper-cli'))
  })

  it('looks for .exe binaries on Windows', () => {
    const root = project()
    expect(whisperPaths({}, join(root, 'out', 'main'), 'win32').binary).toBe(join(root, 'resources', 'whisper', 'source', 'main.exe'))
    const bin = join(root, 'resources', 'whisper', 'source', 'build', 'bin')
    mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, 'whisper-cli.exe'), '')
    expect(whisperPaths({}, join(root, 'out', 'main'), 'win32').binary).toBe(join(bin, 'whisper-cli.exe'))
  })

  it('uses the downloaded model in the packaged app, unless one is bundled', () => {
    const root = project(); const downloads = join(root, 'user-data', 'whisper')
    expect(whisperPaths({ ROLLA_WHISPER_MODEL_DIR: downloads }, join(root, 'out', 'main')).model).toBe(join(downloads, 'ggml-small.bin'))
    mkdirSync(join(root, 'resources', 'whisper', 'models'), { recursive: true }); writeFileSync(join(root, 'resources', 'whisper', 'models', 'ggml-small.bin'), '')
    expect(whisperPaths({ ROLLA_WHISPER_MODEL_DIR: downloads }, join(root, 'out', 'main')).model).toBe(join(root, 'resources', 'whisper', 'models', 'ggml-small.bin'))
    expect(whisperPaths({ ROLLA_WHISPER_MODEL_DIR: downloads, WHISPER_CPP_MODEL: '/m.bin' }, join(root, 'out', 'main')).model).toBe('/m.bin')
  })

  it('explains a missing model as a download in progress in the packaged app', () => {
    expect(whisperMissingMessage({ ROLLA_WHISPER_MODEL_DIR: '/data/whisper' })).toBe(MODEL_DOWNLOADING_MESSAGE)
    expect(whisperMissingMessage({})).toMatch(/npm run setup/)
  })

  it('honours environment overrides', () => {
    const paths = whisperPaths({ WHISPER_CPP_ROOT: '/w', WHISPER_CPP_BIN: '/usr/local/bin/whisper-cli', WHISPER_CPP_MODEL: '/m/model.bin' }, '/nowhere')
    expect(paths).toEqual({ root: '/w', binary: '/usr/local/bin/whisper-cli', model: '/m/model.bin' })
  })

  it('reports a missing runtime', () => {
    const root = project()
    const paths = whisperPaths({}, join(root, 'out', 'main'))
    expect(whisperMissing(paths)).toBe(true)
    mkdirSync(join(paths.root, 'source'), { recursive: true }); mkdirSync(join(paths.root, 'models'), { recursive: true })
    writeFileSync(paths.binary, ''); writeFileSync(paths.model, '')
    expect(whisperMissing(paths)).toBe(false)
  })
})
