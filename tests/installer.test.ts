// The speech model inside every package, kept in step with where the app looks for it, and what the
// installers do besides installing Rolla: delete the copy that older versions downloaded.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ROOT, WHISPER, WHISPER_MODEL as SCRIPTS_MODEL, whisperPaths as scriptsWhisperPaths } from '../scripts/lib/common.mjs'
import { debAfterInstall } from '../scripts/lib/installer.mjs'
import { packagingConfig } from '../scripts/lib/packaging.mjs'
import { WHISPER_MODEL } from '../src/main/whisper'
import { APP_SLUG } from '../src/shared/app-config'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })

describe('the speech model', () => {
  it('is the same for the app, the scripts and `npm run setup`', () => {
    expect(WHISPER_MODEL).toEqual({ file: 'ggml-small.bin', url: expect.stringMatching(/^https:\/\//), sha256: expect.stringMatching(/^[0-9a-f]{64}$/), bytes: expect.any(Number) })
    expect(SCRIPTS_MODEL).toEqual(WHISPER_MODEL)
    expect({ url: WHISPER.modelUrl, sha256: WHISPER.modelSha256, bytes: WHISPER.modelBytes }).toEqual({ url: WHISPER_MODEL.url, sha256: WHISPER_MODEL.sha256, bytes: WHISPER_MODEL.bytes })
  })

  it('is inside every package, where the app looks for it', () => {
    const config = packagingConfig({ version: '1.0.0', updates: null, canInstallUpdates: true }) as { extraResources: { from: string; to: string }[]; mac: { target: string[] }; win: { target: string[] }; linux: { target: string[] } }
    expect(config.extraResources).toContainEqual({ from: `resources/whisper/models/${WHISPER_MODEL.file}`, to: `whisper/models/${WHISPER_MODEL.file}` })
    expect(join(ROOT, `resources/whisper/models/${WHISPER_MODEL.file}`)).toBe(scriptsWhisperPaths({}).model)
    expect([config.mac.target, config.win.target, config.linux.target]).toEqual([['dmg', 'zip'], ['nsis'], ['AppImage', 'deb']])
  })

  it('is never downloaded by an installer', () => {
    const folder = join(ROOT, 'resources', 'installer')
    for (const name of readdirSync(folder).filter(name => name.endsWith('.nsh') || name.endsWith('.sh'))) expect(readFileSync(join(folder, name), 'utf8')).not.toMatch(/https?:|curl|wget|powershell/i)
    expect(debAfterInstall()).not.toMatch(/curl|wget/)
  })
})

describe("the .deb's install script", () => {
  it("is electron-builder's own, with Rolla's step after it", () => {
    const script = debAfterInstall()
    expect(script).toMatch(/^#!\/bin\/bash/)
    expect(script).toContain('update-alternatives --install')
    // electron-builder fills in ${name} itself and fails on a name it doesn't know.
    for (const [, name] of script.matchAll(/\$\{([a-zA-Z]+)\}/g)) expect(['executable', 'sanitizedProductName']).toContain(name)
  })

  // Rolla's own part, run on a folder standing in for /var/lib.
  it.skipIf(process.platform === 'win32')('deletes the speech model an older version downloaded, and nothing else', () => {
    const own = debAfterInstall().split('\n').filter(line => line.includes(`/var/lib/${APP_SLUG}`) && !line.startsWith('#')).join('\n')
    const run = (varLib: string) => execFileSync('/bin/bash', ['-ec', own.replaceAll('/var/lib', varLib)])
    const varLib = mkdtempSync(join(tmpdir(), 'rolla-installer-')); temporary.push(varLib)
    const folder = join(varLib, APP_SLUG)
    run(varLib)
    mkdirSync(join(folder, 'whisper'), { recursive: true }); writeFileSync(join(folder, 'whisper', WHISPER_MODEL.file), '')
    run(varLib)
    expect(existsSync(folder)).toBe(false)
    mkdirSync(join(folder, 'whisper'), { recursive: true }); writeFileSync(join(folder, 'other'), '')
    run(varLib)
    expect(readdirSync(folder)).toEqual(['other'])
  })
})
