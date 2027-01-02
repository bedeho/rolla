// Whose Rolla this is: app.config.json, at the top of the repository, for the scripts that package and
// release the app. The app's own code reads it with src/shared/app-config.ts. Also which repository's
// releases a build updates itself from.
//
//   node scripts/lib/app-config.mjs >> "$GITHUB_ENV"     gives a workflow APP_NAME, APP_SLUG and APP_FILES,
//                                                        and APP_STORE, the app's Microsoft Store identity or ""
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT } from './common.mjs'

const REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/
const isLink = value => { try { return new URL(value).protocol === 'https:' } catch { return false } }

/** The name where only small letters, digits and dashes will do: the Linux package, the Windows folder. */
export const appSlug = name => name.toLowerCase().replace(/ /g, '-')

/** Reads app.config.json, and says what is wrong with it: a bad value would only show in an installed app. */
export function readAppConfig(text) {
  const { name, appId, repository, website, discord, microsoftStore } = JSON.parse(text)
  const problems = []
  // The name becomes file and folder names on every system, and part of commands.
  if (!/^[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+)*$/.test(name ?? '')) problems.push('"name" may hold only letters, digits, and single spaces or dashes between them')
  if (!/^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/.test(appId ?? '')) problems.push('"appId" must look like com.example.app')
  if (!REPOSITORY.test(repository ?? '')) problems.push('"repository" must be a GitHub repository, as owner/name')
  if (!isLink(website)) problems.push('"website" must be an https:// address')
  if (discord !== '' && !isLink(discord)) problems.push('"discord" must be an https:// address, or "" for none')
  // Partner Center's "Product identity" page gives all three. The Store refuses a package with others.
  if (microsoftStore) {
    if (!/^[A-Za-z0-9.-]{3,50}$/.test(microsoftStore.identity ?? '')) problems.push('"microsoftStore.identity" must be the Package/Identity/Name that Partner Center shows')
    if (!/^CN=\S/.test(microsoftStore.publisher ?? '')) problems.push('"microsoftStore.publisher" must be the Package/Identity/Publisher that Partner Center shows')
    if (!microsoftStore.publisherName) problems.push('"microsoftStore.publisherName" must be the PublisherDisplayName that Partner Center shows')
    // Only for sending releases there (scripts/store-submit.mjs): the package itself can be made without.
    if (microsoftStore.price !== undefined && !/^[A-Za-z0-9]+$/.test(microsoftStore.price)) problems.push('"microsoftStore.price" must be a price the Store knows, such as Free')
    if (microsoftStore.productId !== undefined && !/^9[A-Z0-9]{11}$/.test(microsoftStore.productId)) problems.push('"microsoftStore.productId" must be the Store ID that Partner Center shows, such as 9MT18HJ8LTMH')
  }
  if (problems.length) throw new Error(`app.config.json: ${problems.join('; ')}.`)
  // `files` begins the names of the installers. GitHub changes spaces in the names of a release's
  // files, and the updater would then not find them.
  return { name, appId, repository, website, discord, microsoftStore: microsoftStore || undefined, slug: appSlug(name), files: name.replace(/ /g, '-') }
}
export const APP = readAppConfig(readFileSync(join(ROOT, 'app.config.json'), 'utf8'))

/**
 * The repository whose releases a build updates itself from: ROLLA_UPDATE_REPOSITORY, which the release
 * workflow sets to the repository it runs in. Null when it is not set: the build then has no updates,
 * so that a Rolla someone changed is never replaced by another.
 */
export function updateRepository(env = process.env) {
  const value = env.ROLLA_UPDATE_REPOSITORY
  if (!value) return null
  if (!REPOSITORY.test(value)) throw new Error(`ROLLA_UPDATE_REPOSITORY must be a GitHub repository, as owner/name, not "${value}".`)
  const [owner, repo] = value.split('/')
  return { owner, repo }
}

/** The GitHub repository a git remote's address is for, as owner/name; null when it is somewhere else. */
export const githubRepository = url => /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? null

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) console.log(`APP_NAME=${APP.name}\nAPP_SLUG=${APP.slug}\nAPP_FILES=${APP.files}\nAPP_STORE=${APP.microsoftStore?.identity ?? ''}`)
