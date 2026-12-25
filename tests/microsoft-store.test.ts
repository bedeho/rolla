// How a packaged Rolla knows that it is the Microsoft Store's, and where that one keeps its data.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APP } from '../scripts/lib/app-config.mjs'
import { packageFamily, packagingConfig } from '../scripts/lib/packaging.mjs'
import { storeDataFolder, storePackage } from '../src/main/microsoft-store'
import { removeTemp } from './helpers/temp'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) removeTemp(dir) })
const app = (pkg: object) => { const dir = mkdtempSync(join(tmpdir(), 'store-build-')); dirs.push(dir); writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg)); return dir }

describe("the Microsoft Store's Rolla", () => {
  it('knows what it is from what dist recorded', () => {
    const { extraMetadata } = packagingConfig({ version: '1.2.3', updates: null, canInstallUpdates: true, store: true })
    expect(storePackage(app(extraMetadata))).toBe(packageFamily(APP.microsoftStore!))
  })
  it('is no other build', () => {
    expect(storePackage(app(packagingConfig({ version: '1.2.3', updates: null, canInstallUpdates: true }).extraMetadata))).toBeNull()
    expect(storePackage('/nonexistent')).toBeNull()
    // It becomes a path.
    for (const rollaStore of [true, '', '..\\..\\elsewhere', 'Arevo.Rolla']) expect(storePackage(app({ rollaStore }))).toBeNull()
  })
  it("keeps its data in the folder Windows gives it, not in the other Rolla's", () => {
    expect(storeDataFolder('Arevo.Rolla_mwdw4rf2g6fbj', 'local')).toBe(join('local', 'Packages', 'Arevo.Rolla_mwdw4rf2g6fbj', 'LocalState', 'Rolla'))
  })
})
