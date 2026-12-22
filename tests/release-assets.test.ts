import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { gather, mergeUpdateInfo, refreshManifestEntry } from '../scripts/release-assets.mjs'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })
const folder = () => { const dir = mkdtempSync(join(tmpdir(), 'release-assets-')); temporary.push(dir); return dir }
const mac = (arch: string) => ({ version: '0.2.0', files: [{ url: `Rolla-0.2.0-mac-${arch}.zip`, sha512: arch, size: 1 }], path: `Rolla-0.2.0-mac-${arch}.zip`, sha512: arch, releaseDate: '2026-12-18T00:00:00.000Z' })

describe('release assets', () => {
  it('lists both Macs in one latest-mac.yml', () => {
    const merged = mergeUpdateInfo([mac('arm64'), mac('x64')])
    expect(merged.files.map((file: { url: string }) => file.url)).toEqual(['Rolla-0.2.0-mac-arm64.zip', 'Rolla-0.2.0-mac-x64.zip'])
    expect(() => mergeUpdateInfo([mac('arm64'), { ...mac('x64'), version: '0.1.9' }])).toThrow(/disagree/)
  })

  it('gathers every build into one release folder with checksums', async () => {
    const input = folder(); const output = folder()
    for (const [target, files] of Object.entries({
      'darwin-arm64': { 'Rolla-0.2.0-mac-arm64.dmg': 'dmg-a', 'latest-mac.yml': yaml.dump(mac('arm64')), 'ffmpeg-9.0.3.tar.xz': 'src', 'SHA256SUMS-darwin-arm64.txt': 'x' },
      'darwin-x64': { 'Rolla-0.2.0-mac-x64.dmg': 'dmg-x', 'latest-mac.yml': yaml.dump(mac('x64')), 'ffmpeg-9.0.3.tar.xz': 'src' },
      'win32-x64': { 'Rolla-0.2.0-windows-x64-setup.exe': 'exe', 'latest.yml': yaml.dump({ version: '0.2.0', files: [{ url: 'Rolla-0.2.0-windows-x64-setup.exe' }] }) }
    })) { mkdirSync(join(input, target)); for (const [name, content] of Object.entries(files)) writeFileSync(join(input, target, name), content) }
    const names = await gather(input, output)
    expect(names).toEqual(['Rolla-0.2.0-mac-arm64.dmg', 'Rolla-0.2.0-mac-x64.dmg', 'Rolla-0.2.0-windows-x64-setup.exe', 'ffmpeg-9.0.3.tar.xz', 'latest-mac.yml', 'latest.yml', 'SHA256SUMS.txt'])
    expect((yaml.load(readFileSync(join(output, 'latest-mac.yml'), 'utf8')) as { files: unknown[] }).files).toHaveLength(2)
    expect(readFileSync(join(output, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')).toHaveLength(6)
  })

  it('updates the manifest for a .dmg that changed when its notarization ticket was stapled', async () => {
    const dir = folder(); const manifestPath = join(dir, 'latest-mac.yml'); const dmg = join(dir, 'Rolla-0.2.0-mac-arm64.dmg')
    const manifest = mac('arm64')
    writeFileSync(manifestPath, yaml.dump({ ...manifest, files: [...manifest.files, { url: 'Rolla-0.2.0-mac-arm64.dmg', sha512: 'before', size: 1 }] }))
    writeFileSync(dmg, 'stapled')
    await refreshManifestEntry(manifestPath, dmg)
    const sha512 = createHash('sha512').update('stapled').digest('base64')
    expect(yaml.load(readFileSync(manifestPath, 'utf8'))).toEqual({ ...manifest, files: [...manifest.files, { url: 'Rolla-0.2.0-mac-arm64.dmg', sha512, size: 7 }] })
  })

  it('refuses two different files with the same name', async () => {
    const input = folder()
    for (const [target, content] of [['a', 'one'], ['b', 'two']]) { mkdirSync(join(input, target)); writeFileSync(join(input, target, 'ffmpeg-9.0.3.tar.xz'), content) }
    await expect(gather(input, folder())).rejects.toThrow(/different files/)
  })
})
