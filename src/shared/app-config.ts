// Whose Rolla this is: app.config.json, at the top of the repository, for the app's code. Someone who
// makes their own version changes that file (docs/YOUR_OWN_VERSION.md). The scripts that package the
// app read it with scripts/lib/app-config.mjs, which also checks it.
import config from '../../app.config.json'

/** The app's name: its file, its menu and its data folder. */
export const APP_NAME = config.name
/** The name where only small letters, digits and dashes will do. Mirrors appSlug() in scripts/lib/app-config.mjs. */
export const APP_SLUG = config.name.toLowerCase().replace(/ /g, '-')
/** The GitHub repository, as owner/name. */
export const REPOSITORY = config.repository
export const REPOSITORY_URL = `https://github.com/${REPOSITORY}`
export const WEBSITE_URL = config.website
/** The website as people read it: rolla.one. */
export const WEBSITE_NAME = config.website.replace(/^https:\/\/|\/$/g, '')
