import { mkdirSync, mkdtempSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { REINSTALL_MESSAGE, WHISPER_MODEL, whisperMissing, whisperMissingMessage, whisperPaths } from '../src/main/whisper'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
const project = () => { const dir = mkdtempSync(join(tmpdir(), 'whisper-paths-')); temporary.push(dir); mkdirSync(join(dir, 'out', 'main', 'chunks'), { recursive: true }); writeFileSync(join(dir, 'package.json'), '{}'); return dir }
/** A packaged app's resources folder, which holds app.asar (here a folder, as Electron opens a file of that name as an archive); Electron's own, from source, does not. */
const packagedResources = () => { const dir = mkdtempSync(join(tmpdir(), 'whisper-packaged-')); temporary.push(dir); mkdirSync(join(dir, 'app.asar')); return dir }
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

  it('uses the binary and model inside the packaged app', () => {
    const root = project(); const resources = packagedResources(); const bundle = join(root, 'out', 'main')
    expect(whisperPaths({}, bundle, 'linux', resources)).toEqual({ root: join(resources, 'whisper'), binary: join(resources, 'whisper', 'source', 'main'), model: join(resources, 'whisper', 'models', 'ggml-small.bin'), packaged: true })
    expect(whisperPaths({ WHISPER_CPP_MODEL: '/m.bin' }, bundle, 'linux', resources).model).toBe('/m.bin')
    // From source, the resources folder is Electron's own.
    expect(whisperPaths({}, bundle, 'linux', join(root, 'electron')).root).toBe(join(root, 'resources', 'whisper'))
  })

  it('asks for a reinstall when the packaged app has no model', () => {
    const bundle = join(project(), 'out', 'main')
    expect(whisperMissingMessage(whisperPaths({}, bundle, 'linux', packagedResources()))).toBe(REINSTALL_MESSAGE)
    expect(REINSTALL_MESSAGE).toMatch(/Install Rolla again/)
    expect(whisperMissingMessage(whisperPaths({}, bundle, 'linux'))).toMatch(/npm run setup/)
  })

  it("treats the packaged app's model as missing unless it is the full size", () => {
    const paths = whisperPaths({}, join(project(), 'out', 'main'), 'linux', packagedResources())
    mkdirSync(join(paths.root, 'source'), { recursive: true }); mkdirSync(join(paths.root, 'models')); writeFileSync(paths.binary, '')
    expect(whisperMissing(paths, {})).toBe(true)
    writeFileSync(paths.model, 'cut short')
    expect(whisperMissing(paths, {})).toBe(true)
    // Someone's own model can be any size.
    expect(whisperMissing(paths, { WHISPER_CPP_MODEL: paths.model })).toBe(false)
    truncateSync(paths.model, WHISPER_MODEL.bytes)
    expect(whisperMissing(paths, {})).toBe(false)
  })

  it('honours environment overrides', () => {
    const paths = whisperPaths({ WHISPER_CPP_ROOT: '/w', WHISPER_CPP_BIN: '/usr/local/bin/whisper-cli', WHISPER_CPP_MODEL: '/m/model.bin' }, '/nowhere')
    expect(paths).toEqual({ root: '/w', binary: '/usr/local/bin/whisper-cli', model: '/m/model.bin', packaged: false })
  })

  it('reports a missing runtime', () => {
    const root = project()
    const paths = whisperPaths({}, join(root, 'out', 'main'))
    expect(whisperMissing(paths, {})).toBe(true)
    mkdirSync(join(paths.root, 'source'), { recursive: true }); mkdirSync(join(paths.root, 'models'), { recursive: true })
    writeFileSync(paths.binary, ''); writeFileSync(paths.model, '')
    expect(whisperMissing(paths, {})).toBe(false)
  })
})
