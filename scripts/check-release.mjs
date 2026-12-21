#!/usr/bin/env node
// Checks that a release holds what installed copies of Rolla need to update themselves: each
// platform's update manifest (latest*.yml) names the right version and lists every installer it
// should, and every file it lists is there with the size and checksum it states.
//
//   node scripts/check-release.mjs --folder <release folder> --version <x.y.z>
//       Before the release is drafted (.github/workflows/release.yml), on the gathered files.
//   node scripts/check-release.mjs --published <tag> [--wait]
//       After it is published (.github/workflows/release-check.yml): asks GitHub what the app asks
//       it, the way the app asks, without signing in. The release must also be the one GitHub
//       calls the latest, or no installed copy will be offered it.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import yaml from 'js-yaml'
import { fail, info, ok } from './lib/common.mjs'
import { publishTarget } from './previous-release.mjs'

/** Each platform's manifest, and the endings of the files it must list. */
export const MANIFESTS = {
  'latest.yml': ['-windows-x64-setup.exe'],
  'latest-mac.yml': ['-mac-arm64.zip', '-mac-x64.zip'],
  'latest-linux.yml': ['-linux-x86_64.AppImage', '-linux-amd64.deb'],
}

/**
 * Checks a release through `source`: { text(name), size(name), sha512(name), exists(name) }, each
 * async and null for a missing file. Returns the problems found; none means installed copies can update.
 */
export async function checkRelease(source, version) {
  const problems = []
  for (const [manifestName, endings] of Object.entries(MANIFESTS)) {
    const text = await source.text(manifestName)
    if (text === null) { problems.push(`${manifestName} is missing.`); continue }
    let manifest
    try { manifest = yaml.load(text) } catch (error) { problems.push(`${manifestName} is not valid YAML: ${error.message}`); continue }
    if (String(manifest?.version) !== version) problems.push(`${manifestName} names version ${manifest?.version}, not ${version}.`)
    const files = Array.isArray(manifest?.files) ? manifest.files : []
    for (const ending of endings) if (!files.some(file => String(file.url).endsWith(ending))) problems.push(`${manifestName} lists no file ending in ${ending}.`)
    // Old updaters read `path` and `sha512` at the top level: they must match one of the files.
    if (!files.some(file => file.url === manifest?.path && file.sha512 === manifest?.sha512)) problems.push(`${manifestName}'s top-level path and sha512 match none of its files.`)
    for (const file of files) {
      const size = await source.size(file.url)
      if (size === null) { problems.push(`${manifestName} lists ${file.url}, which is missing.`); continue }
      if (size !== file.size) { problems.push(`${file.url} is ${size} bytes; ${manifestName} says ${file.size}.`); continue }
      const sha512 = await source.sha512(file.url)
      if (sha512 !== file.sha512) problems.push(`${file.url} does not match the checksum in ${manifestName}.`)
      // The .zip and .exe updates download only what changed, using a .blockmap next to them (the
      // AppImage carries its own, and states its size).
      if (/\.(zip|exe)$/.test(file.url) && !(await source.exists(`${file.url}.blockmap`))) problems.push(`${file.url}.blockmap is missing, so updates would download the whole file.`)
      if (file.url.endsWith('.AppImage') && !file.blockMapSize) problems.push(`${manifestName} gives no blockMapSize for ${file.url}, so updates would download the whole file.`)
    }
  }
  return problems
}

const hashStream = stream => new Promise((resolveHash, reject) => {
  const hash = createHash('sha512')
  stream.on('data', chunk => hash.update(chunk)).on('end', () => resolveHash(hash.digest('base64'))).on('error', reject)
})

/** A release's files in a folder on this computer. */
export function folderSource(folder) {
  const path = name => join(folder, name)
  const present = name => existsSync(path(name)) && statSync(path(name)).isFile()
  return {
    text: async name => present(name) ? readFileSync(path(name), 'utf8') : null,
    size: async name => present(name) ? statSync(path(name)).size : null,
    sha512: async name => present(name) ? hashStream(createReadStream(path(name))) : null,
    exists: async name => present(name),
  }
}

/** A published release, read from the same addresses the app's updater uses. */
export function publishedSource(owner, repo, tag) {
  const url = name => `https://github.com/${owner}/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`
  const get = async (name, init) => { const response = await fetch(url(name), init); return response.ok ? response : (await response.body?.cancel(), null) }
  return {
    text: async name => (await get(name))?.text() ?? null,
    size: async name => {
      const response = await get(name, { method: 'HEAD' })
      return response ? Number(response.headers.get('content-length')) : null
    },
    sha512: async name => { const response = await get(name); return response?.body ? hashStream(Readable.fromWeb(response.body)) : null },
    exists: async name => (await get(name, { method: 'HEAD' })) !== null,
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2)
  const option = name => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : null }
  const folder = option('--folder')
  const tag = option('--published')
  const usage = 'Usage: node scripts/check-release.mjs --folder <folder> --version <x.y.z> | --published <tag>'
  if (!folder === !tag) { fail(usage); process.exit(1) }
  const version = folder ? option('--version')?.replace(/^v/, '') : tag.replace(/^v/, '')
  if (!version) { fail(usage); process.exit(1) }
  const problems = []
  let source
  if (folder) {
    source = folderSource(folder)
    info(`Checking the release files in ${folder} for Rolla ${version}.`)
  } else {
    const { owner, repo } = publishTarget()
    source = publishedSource(owner, repo, tag)
    info(`Checking the published release ${tag} the way installed copies of Rolla find it.`)
    // The updater asks github.com which release is the latest (not the API, so no rate limit),
    // then looks for it in the releases feed.
    // GitHub can take a moment to call a just-published release the latest: ask for a few minutes.
    const waitForLatest = argv.includes('--wait')
    let latestTag = null
    for (let attempt = 1; ; attempt++) {
      const latest = await fetch(`https://github.com/${owner}/${repo}/releases/latest`, { headers: { Accept: 'application/json' } })
      latestTag = latest.ok ? (await latest.json()).tag_name : null
      if (latestTag === tag || !waitForLatest || attempt === 6) break
      info(`GitHub calls ${latestTag ?? 'no release'} the latest; asking again in a minute.`)
      await new Promise(resolveWait => setTimeout(resolveWait, 60_000))
    }
    if (latestTag !== tag) problems.push(`GitHub calls ${latestTag ?? 'no release'} the latest release, not ${tag}: installed copies will not be offered ${tag}. Is it a draft or a prerelease, or not marked as the latest?`)
    const feed = await fetch(`https://github.com/${owner}/${repo}/releases.atom`)
    if (!feed.ok || !(await feed.text()).includes(`/releases/tag/${tag}`)) problems.push(`${tag} is not in the releases feed (releases.atom) the updater reads.`)
  }
  problems.push(...await checkRelease(source, version))
  if (problems.length) {
    for (const problem of problems) fail(problem)
    process.exit(1)
  }
  ok(`Every platform's update manifest names Rolla ${version}, and every file it lists is there and matches.`)
}
