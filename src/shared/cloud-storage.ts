// Where on a Mac the cloud services keep their synced folders. iCloud Drive lives in
// ~/Library/Mobile Documents; Dropbox, Google Drive, OneDrive and other File Provider
// apps each get a folder in ~/Library/CloudStorage named after the service and account.

/** CloudStorage folder name prefixes, as each service names its folder, and the service's name. */
const CLOUD_STORAGE_SERVICES: Array<[prefix: string, name: string]> = [
  ['Dropbox', 'Dropbox'],
  ['GoogleDrive', 'Google Drive'],
  ['OneDrive', 'OneDrive'],
  ['Box', 'Box'],
  ['ProtonDrive', 'Proton Drive'],
  ['SynologyDrive', 'Synology Drive'],
]

/** The name used for a cloud folder whose service Rolla doesn't recognise. */
export const GENERIC_CLOUD = 'cloud storage'

/**
 * The cloud service whose synced folder holds `path`, or null when it is not in one.
 * A synced folder whose service is unknown gives "cloud storage".
 */
export function cloudService(path: string): string | null {
  const normal = path.replace(/\\/g, '/')
  if (normal.includes('/Library/Mobile Documents/')) return 'iCloud Drive'
  const folder = /\/Library\/CloudStorage\/([^/]+)\//.exec(normal)?.[1]
  if (!folder) return null
  return CLOUD_STORAGE_SERVICES.find(([prefix]) => folder.startsWith(prefix))?.[1] ?? GENERIC_CLOUD
}
