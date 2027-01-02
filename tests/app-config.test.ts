// Whose Rolla this is: app.config.json, how the scripts and the app read it, and what a build does about updates.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP, appSlug, githubRepository, readAppConfig, updateRepository } from '../scripts/lib/app-config.mjs'
import { ROOT } from '../scripts/lib/common.mjs'
import { packageFamily, packagingConfig } from '../scripts/lib/packaging.mjs'
import { publishTarget } from '../scripts/previous-release.mjs'
import { creditsServer, phoneServer } from '../mobile/phone-server.mjs'
import { APP_NAME, APP_SLUG, REPOSITORY, WEBSITE_NAME, WEBSITE_URL } from '../src/shared/app-config'

const valid = { name: 'Rolla', appId: 'com.example.rolla', repository: 'someone/their-rolla', website: 'https://example.com', discord: '' }
const read = (changes: object) => readAppConfig(JSON.stringify({ ...valid, ...changes }))

describe('app.config.json', () => {
  it('is the same to the app and to the scripts', () => {
    expect({ name: APP_NAME, slug: APP_SLUG, repository: REPOSITORY, website: WEBSITE_URL }).toEqual({ name: APP.name, slug: APP.slug, repository: APP.repository, website: APP.website })
    expect(WEBSITE_NAME).not.toMatch(/^https:|\/$/)
  })

  it('may keep the name and only change the rest, or have a name of its own', () => {
    expect(read({})).toEqual({ ...valid, slug: 'rolla', files: 'Rolla' })
    expect(read({ name: 'Guard Lab 2' })).toMatchObject({ slug: 'guard-lab-2', files: 'Guard-Lab-2' })
    expect(appSlug('Half-Guard')).toBe('half-guard')
  })

  it('says which value is wrong', () => {
    expect(() => read({ name: 'Rolla; rm' })).toThrow(/"name"/)
    expect(() => read({ name: ' Rolla' })).toThrow(/"name"/)
    expect(() => read({ name: undefined })).toThrow(/"name"/)
    expect(() => read({ appId: 'rolla' })).toThrow(/"appId"/)
    expect(() => read({ repository: 'https://github.com/a/b' })).toThrow(/"repository"/)
    expect(() => read({ website: 'example.com' })).toThrow(/"website"/)
    expect(() => read({ discord: 'x' })).toThrow(/"discord"/)
    const microsoftStore = { identity: 'Someone.TheirRolla', publisher: 'CN=1234', publisherName: 'Someone' }
    expect(read({ microsoftStore }).microsoftStore).toEqual(microsoftStore)
    expect(read({ microsoftStore: { ...microsoftStore, productId: '9ABCDEF12345', price: 'Free' } }).microsoftStore).toMatchObject({ productId: '9ABCDEF12345' })
    for (const wrong of [{ identity: 'Their Rolla' }, { publisher: '1234' }, { publisherName: '' }, { productId: 'Rolla' }, { price: '$5' }]) expect(() => read({ microsoftStore: { ...microsoftStore, ...wrong } })).toThrow(new RegExp(`microsoftStore.${Object.keys(wrong)[0]}`))
  })
})

describe('where a build looks for updates', () => {
  it('is nowhere unless it is told', () => {
    expect(updateRepository({})).toBeNull()
    expect(updateRepository({ ROLLA_UPDATE_REPOSITORY: '' })).toBeNull()
    expect(updateRepository({ ROLLA_UPDATE_REPOSITORY: 'someone/their-rolla' })).toEqual({ owner: 'someone', repo: 'their-rolla' })
    expect(() => updateRepository({ ROLLA_UPDATE_REPOSITORY: 'their-rolla' })).toThrow(/owner\/name/)
  })

  it('is also where the release checks look', () => {
    expect(publishTarget({ ROLLA_UPDATE_REPOSITORY: 'someone/their-rolla' })).toEqual({ owner: 'someone', repo: 'their-rolla' })
    const { owner, repo } = publishTarget({})
    expect(`${owner}/${repo}`).toBe(APP.repository)
  })

  it('goes into the packaged app', () => {
    const updates = { owner: 'someone', repo: 'their-rolla' }
    const signed = packagingConfig({ version: '1.2.3', updates, canInstallUpdates: true })
    expect(signed.publish).toEqual({ provider: 'github', owner: 'someone', repo: 'their-rolla' })
    expect(signed.extraMetadata).toMatchObject({ version: '1.2.3', rollaUpdates: 'install', rollaRepository: 'someone/their-rolla' })
    expect(packagingConfig({ version: '1.2.3', updates, canInstallUpdates: false }).extraMetadata.rollaUpdates).toBe('notify')
  })

  it('leaves a build without updates with none at all', () => {
    const config = packagingConfig({ version: '1.2.3', updates: null, canInstallUpdates: true })
    // Left out instead of null, electron-builder would take the repository from package.json.
    expect(config.publish).toBeNull()
    expect(config.extraMetadata.rollaUpdates).toBe('off')
    expect(config.extraMetadata).not.toHaveProperty('rollaRepository')
  })

  it('is what the release workflow sets to the repository it runs in', () => {
    for (const name of ['release', 'release-check']) expect(readFileSync(join(ROOT, `.github/workflows/${name}.yml`), 'utf8')).toContain('ROLLA_UPDATE_REPOSITORY: ${{ github.repository }}')
  })
})

describe("the packaged app's name", () => {
  it('comes from app.config.json, with installers named for each system', () => {
    const app = read({ name: 'Guard Lab' })
    const config = packagingConfig({ version: '1.2.3', updates: null, canInstallUpdates: true, app })
    expect(config).toMatchObject({ appId: 'com.example.rolla', productName: 'Guard Lab', extraMetadata: { name: 'guard-lab', productName: 'Guard Lab' }, dmg: { title: 'Guard Lab' } })
    expect([config.mac.artifactName, config.win.artifactName, config.linux.artifactName]).toEqual(['Guard-Lab-${version}-mac-${arch}.${ext}', 'Guard-Lab-${version}-windows-${arch}-setup.${ext}', 'Guard-Lab-${version}-linux-${arch}.${ext}'])
  })
})

describe('the Microsoft Store package', () => {
  const config = packagingConfig({ version: '1.2.3', updates: null, canInstallUpdates: true, store: true })
  it('is made under the names Partner Center gave Rolla', () => {
    // As its "Product identity" page shows them.
    expect(packageFamily(APP.microsoftStore!)).toBe('Arevo.Rolla_mwdw4rf2g6fbj')
    expect(config.appx).toMatchObject({ identityName: 'Arevo.Rolla', publisher: 'CN=31BD78C8-40FC-415C-B1C4-D0D39E46F155', publisherDisplayName: 'Bedeho Mender', applicationId: 'Rolla', displayName: 'Rolla' })
    expect(config.win.target).toEqual(['appx'])
  })
  it('leaves updates to the Store', () => {
    expect(config.publish).toBeNull()
    expect(config.extraMetadata).toMatchObject({ rollaUpdates: 'off', rollaStore: 'Arevo.Rolla_mwdw4rf2g6fbj' })
    expect(() => packagingConfig({ version: '1.2.3', updates: { owner: 'a', repo: 'b' }, canInstallUpdates: true, store: true })).toThrow(/never updates itself/)
  })
  it('changes nothing about the other builds', () => {
    const other = packagingConfig({ version: '1.2.3', updates: null, canInstallUpdates: true })
    expect(other.win.target).toEqual(['nsis'])
    expect(other.extraMetadata).not.toHaveProperty('rollaStore')
    expect(config.extraResources).toEqual(other.extraResources)
  })
  it('needs an app the Store knows', () => { expect(() => packagingConfig({ version: '1.2.3', updates: null, canInstallUpdates: true, store: true, app: read({}) })).toThrow(/microsoftStore/) })
})

describe('the GitHub repository of a checkout', () => {
  it('is read from its remote, however it was cloned', () => {
    for (const url of ['https://github.com/someone/their-rolla.git', 'https://github.com/someone/their-rolla', 'https://someone@github.com/someone/their-rolla.git', 'git@github.com:someone/their-rolla.git', 'ssh://git@github.com/someone/their-rolla.git']) expect(githubRepository(url)).toBe('someone/their-rolla')
  })
  it('is none for another host', () => {
    for (const url of ['https://gitlab.com/someone/their-rolla.git', 'https://github.com.example.com/a/b', '/Users/me/rolla', '']) expect(githubRepository(url)).toBeNull()
  })
})

describe('the phone server a typed code is for', () => {
  const nowhere = join(ROOT, 'no-such-file')
  it('has no default, so the app then only scans codes', () => { expect(phoneServer({}, nowhere)).toBeNull(); expect(phoneServer({ ROLLA_PHONE_URL: '' }, nowhere)).toBeNull() })
  it('goes by either name', () => {
    expect(phoneServer({ ROLLA_PHONE_URL: 'https://phone.example.com/' }, nowhere)).toBe('https://phone.example.com')
    expect(phoneServer({ MAIN_VITE_ROLLA_PHONE_URL: 'https://phone.example.com' }, nowhere)).toBe('https://phone.example.com')
  })
  it('is apart from the one that takes reports, which can be off', () => {
    expect(creditsServer({ ROLLA_PHONE_URL: 'https://phone.example.com' }, nowhere)).toBeNull()
    expect(creditsServer({ ROLLA_CREDITS_URL: 'off', MAIN_VITE_ROLLA_CREDITS_URL: 'https://credits.example.com' }, nowhere)).toBeNull()
    expect(creditsServer({ MAIN_VITE_ROLLA_CREDITS_URL: 'https://credits.example.com/' }, nowhere)).toBe('https://credits.example.com')
  })
})
