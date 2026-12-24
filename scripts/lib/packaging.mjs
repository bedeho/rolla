// electron-builder's configuration for one build: electron-builder.yml, plus what depends on whose Rolla
// it is (app.config.json) and on whether it updates itself. scripts/dist.mjs packages with it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { APP } from './app-config.mjs'
import { ROOT } from './common.mjs'

/**
 * `updates` is the repository to update from ({ owner, repo }), or null for a build without updates.
 * `canInstallUpdates` is false for an unsigned Mac app, which can only say that there is a new version.
 */
export function packagingConfig({ version, updates, canInstallUpdates, app = APP }) {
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
  }
  // Written into the app as app-update.yml, which electron-updater reads. Null, not left out: left out,
  // electron-builder takes the repository from package.json or from git.
  config.publish = updates ? { provider: 'github', ...updates } : null
  config.mac.artifactName = config.dmg.artifactName = artifactName('mac-${arch}')
  config.win.artifactName = artifactName('windows-${arch}-setup')
  config.linux.artifactName = artifactName('linux-${arch}')
  config.dmg.title = app.name
  return config
}
