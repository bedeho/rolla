// Where Rolla's installers put the speech model, and the .deb's install scripts that download it.
// The Windows installer has its own in resources/installer/; the .deb's are electron-builder's own
// with the model step added, made here by scripts/dist.mjs. The Mac app carries the model. Also the
// licence page the Windows installer shows, made from DISCLAIMER.md and LICENSE.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, win32 } from 'node:path'
import { APP } from './app-config.mjs'
import { ROOT } from './common.mjs'

/** The licence page's text, which scripts/dist.mjs writes here before packaging (git-ignored). */
export const INSTALLER_LICENSE = join(ROOT, 'resources', 'installer', 'license.txt')

/**
 * DISCLAIMER.md and LICENSE as plain text for the installers' licence page, which shows text as it
 * is: no Markdown, and only ASCII, so the Windows installer reads it right without a byte-order mark.
 */
export function installerLicenseText() {
  const plain = readFileSync(join(ROOT, 'DISCLAIMER.md'), 'utf8')
    .replace(/^# (.*)$/m, (_, title) => title.toUpperCase())
    .replace(/^## (.*)$/gm, (_, heading) => heading.toUpperCase())
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^- /gm, '  * ')
    .trim()
  const text = `Please read this before you install Rolla. By installing Rolla, you agree to the disclaimer and the MIT License below.

${plain}


${readFileSync(join(ROOT, 'LICENSE'), 'utf8').trim()}
`
  const unsupported = text.match(/[^\t\n\r -~]/)
  if (unsupported) throw new Error(`The installer licence page can only hold ASCII; DISCLAIMER.md or LICENSE has "${unsupported[0]}".`)
  return text
}

/** Mirrors installedModelDir() in src/main/whisper.ts (tests/installer.test.ts keeps them equal). */
export function installedModelDir(platform = process.platform, env = process.env) {
  if (platform === 'darwin') return `/Library/Application Support/${APP.name}/whisper`
  if (platform === 'win32') return win32.join(env.LOCALAPPDATA ?? win32.join(env.USERPROFILE ?? 'C:\\Users\\Default', 'AppData', 'Local'), APP.name, 'whisper')
  return `/var/lib/${APP.slug}/whisper`
}

/**
 * The .deb's postinst and postrm: electron-builder's templates, so its own steps (the command-line
 * link, the sandbox helper, AppArmor) stay as they are, followed by Rolla's. electron-builder fills
 * in `${sanitizedProductName}` when it packages them.
 */
export function debScripts() {
  const templates = join(dirname(createRequire(join(ROOT, 'package.json')).resolve('app-builder-lib/package.json')), 'templates', 'linux')
  const dir = installedModelDir('linux')
  const afterInstall = `${readFileSync(join(templates, 'after-install.tpl'), 'utf8').trimEnd()}

# Rolla: install the speech model into ${dir}, where the app looks for it (src/main/whisper.ts).
# A failed download fails the installation; an upgrade keeps a model that is already there and correct.
/bin/sh '/opt/\${sanitizedProductName}/resources/installer/install-whisper-model.sh' '${dir}' || exit 1
`
  const afterRemove = `${readFileSync(join(templates, 'after-remove.tpl'), 'utf8').trimEnd()}

# Rolla: remove the speech model the installation downloaded, but not when upgrading.
case "$1" in
  remove|purge) rm -rf '${dir}'; rmdir '${dirname(dir)}' 2> /dev/null || true ;;
esac
`
  return { afterInstall, afterRemove }
}
