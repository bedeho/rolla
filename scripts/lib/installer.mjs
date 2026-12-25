// What scripts/dist.mjs writes for the installers: the licence page the Windows installer shows, made
// from DISCLAIMER.md and LICENSE, and the script the .deb runs after installing. The Windows
// installer's own step is resources/installer/windows.nsh.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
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

/**
 * The .deb's postinst: electron-builder's template, so its own steps (the command-line link, the sandbox
 * helper, AppArmor) stay as they are, followed by Rolla's. electron-builder fills in the names in it
 * when it packages the .deb.
 */
export function debAfterInstall() {
  const templates = join(dirname(createRequire(join(ROOT, 'package.json')).resolve('app-builder-lib/package.json')), 'templates', 'linux')
  const dir = `/var/lib/${APP.slug}`
  return `${readFileSync(join(templates, 'after-install.tpl'), 'utf8').trimEnd()}

# Rolla 0.3.15 and older downloaded the speech model into ${dir}/whisper. Rolla now carries it inside,
# so that copy (465 MB) is deleted: nothing uses it, and removing Rolla would leave it behind.
rm -rf '${dir}/whisper'
rmdir '${dir}' 2> /dev/null || true
`
}
