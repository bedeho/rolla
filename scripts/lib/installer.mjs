// Where Rolla's installers put the speech model, and the .deb's install scripts that download it.
// The macOS .pkg and the Windows installer have theirs in resources/installer/; the .deb's are
// electron-builder's own with the model step added, made here by scripts/dist.mjs.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, win32 } from 'node:path'
import { ROOT } from './common.mjs'

/** Mirrors installedModelDir() in src/main/whisper.ts (tests/installer.test.ts keeps them equal). */
export function installedModelDir(platform = process.platform, env = process.env) {
  if (platform === 'darwin') return '/Library/Application Support/Rolla/whisper'
  if (platform === 'win32') return win32.join(env.LOCALAPPDATA ?? win32.join(env.USERPROFILE ?? 'C:\\Users\\Default', 'AppData', 'Local'), 'Rolla', 'whisper')
  return '/var/lib/rolla/whisper'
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
