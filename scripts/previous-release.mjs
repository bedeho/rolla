#!/usr/bin/env node
// Downloads this platform's installer from the newest published release older than the version
// being built, so the release workflow can install it and check that it updates itself to the new
// build: the update people with Rolla installed will actually get (scripts/update-test.mjs).
//
//   node scripts/previous-release.mjs <mac|deb|appimage|exe> <folder>
//
// Prints the downloaded file's path, or nothing when no older release exists. The installer's .blockmap,
// if it has one, is put next to it: the Windows updater needs it to download only what changed. Uses
// GH_TOKEN, when set, so CI isn't held to GitHub's limit for anonymous requests.
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { APP, updateRepository } from './lib/app-config.mjs'

/**
 * The installer file name's possible endings for each kind, on this computer's architecture, the
 * one to use first. Macs get a .dmg; Rolla 0.3.1 and older had a .pkg.
 */
export function installerSuffixes(kind, arch = process.arch) {
  switch (kind) {
    case 'mac': return [`-mac-${arch}.dmg`, `-mac-${arch}.pkg`]
    case 'deb': return ['-linux-amd64.deb']
    case 'appimage': return ['-linux-x86_64.AppImage']
    case 'exe': return ['-windows-x64-setup.exe']
    default: throw new Error(`Unknown installer kind ${kind}: use mac, deb, appimage or exe.`)
  }
}

/** Compares two x.y.z versions: negative, zero or positive. */
export function compareVersions(a, b) {
  const parts = version => version.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number)
  const [x, y] = [parts(a), parts(b)]
  for (let index = 0; index < 3; index++) if (x[index] !== y[index]) return x[index] - y[index]
  return 0
}

/** The newest published, non-prerelease release older than `version`, from GitHub's release list. */
export function previousRelease(releases, version) {
  return releases
    .filter(release => !release.draft && !release.prerelease && /^v\d+\.\d+\.\d+$/.test(release.tag_name) && compareVersions(release.tag_name, version) < 0)
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name))[0] ?? null
}

/** Where releases are published: the repository builds update themselves from, or that of app.config.json. */
export function publishTarget(env = process.env) {
  return updateRepository(env) ?? updateRepository({ ROLLA_UPDATE_REPOSITORY: APP.repository })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [kind, folder] = process.argv.slice(2)
  if (!kind || !folder) { console.error('Usage: node scripts/previous-release.mjs <mac|deb|appimage|exe> <folder>'); process.exit(1) }
  const suffixes = installerSuffixes(kind)
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version
  const { owner, repo } = publishTarget()
  const headers = { Accept: 'application/vnd.github+json', ...(process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) }
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=100`, { headers })
  if (!response.ok) { console.error(`GitHub's release list answered ${response.status}.`); process.exit(1) }
  const release = previousRelease(await response.json(), version)
  if (!release) { console.error(`No published release older than ${version}: nothing to update from.`); process.exit(0) }
  const asset = suffixes.map(suffix => release.assets.find(item => item.name.endsWith(suffix))).find(Boolean)
  if (!asset) { console.error(`${release.tag_name} has no installer ending in ${suffixes.join(' or ')}.`); process.exit(1) }
  mkdirSync(folder, { recursive: true })
  const blockmap = release.assets.find(item => item.name === `${asset.name}.blockmap`)
  for (const file of blockmap ? [asset, blockmap] : [asset]) {
    const download = await fetch(file.browser_download_url)
    if (!download.ok || !download.body) { console.error(`Downloading ${file.name} failed: ${download.status}.`); process.exit(1) }
    await pipeline(Readable.fromWeb(download.body), createWriteStream(resolve(folder, file.name)))
    console.error(`Downloaded ${file.name} from ${release.tag_name}.`)
  }
  console.log(resolve(folder, asset.name))
}
