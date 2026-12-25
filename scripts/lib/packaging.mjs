// electron-builder's configuration for one build: electron-builder.yml, plus what depends on whose Rolla
// it is (app.config.json) and on whether it updates itself. scripts/dist.mjs packages with it.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { APP } from './app-config.mjs'
import { ROOT } from './common.mjs'

/**
 * The name Windows knows an installed Store app by, and names its folder under %LOCALAPPDATA%\\Packages:
 * its identity, and the first 65 bits of the publisher's hash (the last one a zero) in letters and digits.
 * Partner Center shows it as the "Package Family Name".
 */
export function packageFamily({ identity, publisher }) {
  const hash = createHash('sha256').update(Buffer.from(publisher, 'utf16le')).digest().subarray(0, 8)
  const bits = `${[...hash].map(byte => byte.toString(2).padStart(8, '0')).join('')}0`
  return `${identity}_${bits.match(/.{5}/g).map(five => '0123456789abcdefghjkmnpqrstvwxyz'[parseInt(five, 2)]).join('')}`
}

/**
 * `updates` is the repository to update from ({ owner, repo }), or null for a build without updates.
 * `canInstallUpdates` is false for an unsigned Mac app, which can only say that there is a new version.
 * `store` makes the Microsoft Store's package instead of the Windows installer. The Store updates it, so it
 * never updates itself (docs/MICROSOFT_STORE.md).
 */
export function packagingConfig({ version, updates, canInstallUpdates, store = false, app = APP }) {
  if (store && (updates || !app.microsoftStore)) throw new Error(updates ? 'A Store package never updates itself.' : 'app.config.json has no "microsoftStore".')
  const config = yaml.load(readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8'))
  const artifactName = rest => `${app.files}-\${version}-${rest}.\${ext}`
  config.appId = app.appId
  config.productName = app.name
  // Goes into the app's package.json, where the app reads its version and how it updates (src/main/updater.ts).
  config.extraMetadata = {
    name: app.slug,
    productName: app.name,
    version,
    rollaUpdates: !updates ? 'off' : canInstallUpdates ? 'install' : 'notify',
    ...(updates ? { rollaRepository: `${updates.owner}/${updates.repo}` } : {}),
    // Read by src/main/microsoft-store.ts.
    ...(store ? { rollaStore: packageFamily(app.microsoftStore) } : {}),
  }
  // Written into the app as app-update.yml, which electron-updater reads. Null, not left out: left out,
  // electron-builder takes the repository from package.json or from git.
  config.publish = updates ? { provider: 'github', ...updates } : null
  config.mac.artifactName = config.dmg.artifactName = artifactName('mac-${arch}')
  config.win.artifactName = artifactName('windows-${arch}-setup')
  config.linux.artifactName = artifactName('linux-${arch}')
  config.dmg.title = app.name
  if (store) {
    const { identity, publisher, publisherName } = app.microsoftStore
    config.win.target = ['appx']
    config.appx = { ...config.appx, identityName: identity, applicationId: app.name.replace(/[^A-Za-z0-9]/g, ''), publisher, publisherDisplayName: publisherName, displayName: app.name, artifactName: artifactName('windows-${arch}-store') }
  }
  return config
}
