// The Rolla people get from the Microsoft Store (docs/MICROSOFT_STORE.md). It is the same app without the
// updater, as the Store updates it, and with a data folder of its own.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_NAME } from '../shared/app-config'

/**
 * The package family this build was made for, which names its folder in Windows; null for every other
 * build. `npm run dist -- --store` records it in the app's package.json (scripts/lib/packaging.mjs).
 */
export function storePackage(appPath: string): string | null {
  try {
    const { rollaStore: family } = JSON.parse(readFileSync(join(appPath, 'package.json'), 'utf8')) as { rollaStore?: unknown }
    return typeof family === 'string' && /^[A-Za-z0-9.-]+_[a-z0-9]{13}$/.test(family) ? family : null
  } catch { return null }
}

/**
 * Where the Store's Rolla keeps its data: the folder Windows gives the package, which goes when Rolla is
 * uninstalled. Not %APPDATA%, where the other Rolla keeps its library. Windows would let this one change
 * the files that are there, but put every new one somewhere else, unseen by other programs: a library
 * shared that way would end up split in two.
 */
export function storeDataFolder(family: string, localAppData: string): string {
  return join(localAppData, 'Packages', family, 'LocalState', APP_NAME)
}
