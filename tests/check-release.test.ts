import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { checkRelease, folderSource } from '../scripts/check-release.mjs'
import { compareVersions, installerSuffixes, previousRelease } from '../scripts/previous-release.mjs'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })

const sha512 = (content: string) => createHash('sha512').update(content).digest('base64')

/** A release folder with every platform's installers and manifests, as release.yml gathers it. */
function releaseFolder(version = '0.3.0') {
  const dir = mkdtempSync(join(tmpdir(), 'check-release-')); temporary.push(dir)
  const manifest = (names: string[], extra: Record<string, unknown> = {}) => {
    const files: Record<string, unknown>[] = names.map(name => { writeFileSync(join(dir, name), `${name} contents`); return { url: name, sha512: sha512(`${name} contents`), size: `${name} contents`.length, ...extra } })
    return { version, files, path: files[0].url, sha512: files[0].sha512, releaseDate: '2026-12-21T00:00:00.000Z' }
  }
  const exe = `Rolla-${version}-windows-x64-setup.exe`
  const zips = [`Rolla-${version}-mac-arm64.zip`, `Rolla-${version}-mac-x64.zip`]
  writeFileSync(join(dir, 'latest.yml'), yaml.dump(manifest([exe])))
  writeFileSync(join(dir, 'latest-mac.yml'), yaml.dump(manifest(zips)))
  const linux = manifest([`Rolla-${version}-linux-x86_64.AppImage`, `Rolla-${version}-linux-amd64.deb`])
  linux.files[0] = { ...linux.files[0], blockMapSize: 10 }
  writeFileSync(join(dir, 'latest-linux.yml'), yaml.dump(linux))
  for (const name of [exe, ...zips]) writeFileSync(join(dir, `${name}.blockmap`), 'map')
  return dir
}

describe('checking a release', () => {
  it('passes a complete release', async () => {
    expect(await checkRelease(folderSource(releaseFolder()), '0.3.0')).toEqual([])
  })

  it('finds a wrong version, a missing installer, a changed file and a missing blockmap', async () => {
    const dir = releaseFolder()
    expect(await checkRelease(folderSource(dir), '0.3.1')).toHaveLength(3)
    rmSync(join(dir, 'Rolla-0.3.0-mac-x64.zip'))
    writeFileSync(join(dir, 'Rolla-0.3.0-windows-x64-setup.exe'), 'Rolla-0.3.0-windows-x64-setup.exe contentz')
    rmSync(join(dir, 'Rolla-0.3.0-mac-arm64.zip.blockmap'))
    const problems = await checkRelease(folderSource(dir), '0.3.0')
    expect(problems).toEqual([
      'Rolla-0.3.0-windows-x64-setup.exe does not match the checksum in latest.yml.',
      'Rolla-0.3.0-mac-arm64.zip.blockmap is missing, so updates would download the whole file.',
      'latest-mac.yml lists Rolla-0.3.0-mac-x64.zip, which is missing.',
    ])
  })

  it('finds a manifest that leaves a platform out', async () => {
    const dir = releaseFolder()
    rmSync(join(dir, 'latest.yml'))
    const linux = yaml.load((await folderSource(dir).text('latest-linux.yml'))!) as { files: unknown[] }
    linux.files.pop()
    writeFileSync(join(dir, 'latest-linux.yml'), yaml.dump(linux))
    expect(await checkRelease(folderSource(dir), '0.3.0')).toEqual(['latest.yml is missing.', 'latest-linux.yml lists no file ending in -linux-amd64.deb.'])
  })
})

describe('the previous release', () => {
  const release = (tag: string, extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, assets: [], ...extra })

  it('is the newest published release older than the build', () => {
    const releases = [release('v0.2.0'), release('v0.3.0', { draft: true }), release('v0.2.1'), release('v0.1.0', { prerelease: true }), release('v0.10.0')]
    expect(previousRelease(releases, '0.3.0')?.tag_name).toBe('v0.2.1')
    expect(previousRelease(releases, '0.2.1')?.tag_name).toBe('v0.2.0')
    expect(previousRelease(releases, '0.11.0')?.tag_name).toBe('v0.10.0')
    expect(previousRelease(releases, '0.1.0')).toBeNull()
  })

  it('compares versions by number', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('v0.2.1', '0.2.1')).toBe(0)
  })

  it('names each platform\'s installer', () => {
    // A .dmg, or the .pkg of Rolla 0.3.1 and older.
    expect(installerSuffixes('mac', 'arm64')).toEqual(['-mac-arm64.dmg', '-mac-arm64.pkg'])
    expect(installerSuffixes('exe')).toEqual(['-windows-x64-setup.exe'])
    expect(() => installerSuffixes('msi')).toThrow(/Unknown/)
  })
})
