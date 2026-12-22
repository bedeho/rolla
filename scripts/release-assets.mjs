#!/usr/bin/env node
// Gathers what each platform's `npm run dist` produced into one folder for the GitHub release
// (.github/workflows/release.yml runs it after the platform builds).
//
//   node scripts/release-assets.mjs <downloaded artifacts folder> <release folder>
//
// Each build writes its own auto-updater manifest. The two Mac builds both write latest-mac.yml,
// one listing the Apple Silicon zip and the other the Intel zip, so they are merged into one that
// lists both (electron-updater picks the file for its own architecture). Source archives that more
// than one build published are kept once, and SHA256SUMS.txt covers everything.
import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import yaml from 'js-yaml'
import { sha256 } from './lib/common.mjs'

/** Merges update manifests for the same platform: their files lists are combined. */
export function mergeUpdateInfo(manifests) {
  const [first, ...rest] = manifests
  const merged = { ...first, files: [...first.files] }
  for (const manifest of rest) {
    if (manifest.version !== first.version) throw new Error(`Update manifests disagree on the version: ${first.version} and ${manifest.version}.`)
    for (const file of manifest.files) if (!merged.files.some(existing => existing.url === file.url)) merged.files.push(file)
  }
  // `path` and `sha512` at the top level are for old updaters; any one of the files does.
  return merged
}

/**
 * Rewrites a manifest's size and checksum for a file in its folder that changed after electron-builder
 * wrote the manifest: stapling the notarization ticket to the .dmg does (scripts/dist.mjs).
 */
export async function refreshManifestEntry(manifestPath, filePath) {
  const manifest = yaml.load(readFileSync(manifestPath, 'utf8'))
  const entry = manifest.files.find(file => file.url === basename(filePath))
  if (!entry) return
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  const old = entry.sha512
  entry.sha512 = hash.digest('base64')
  entry.size = statSync(filePath).size
  if (manifest.path === entry.url && manifest.sha512 === old) manifest.sha512 = entry.sha512
  writeFileSync(manifestPath, yaml.dump(manifest, { lineWidth: -1 }))
}

function walk(dir) {
  return readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path] })
}

export async function gather(input, output) {
  mkdirSync(output, { recursive: true })
  const manifests = new Map()
  const copied = new Set()
  for (const path of walk(input)) {
    const name = basename(path)
    if (/^SHA256SUMS/.test(name)) continue
    if (/^latest.*\.yml$/.test(name)) { manifests.set(name, [...(manifests.get(name) ?? []), yaml.load(readFileSync(path, 'utf8'))]); continue }
    if (copied.has(name)) {
      if (readFileSync(path).equals(readFileSync(join(output, name)))) continue
      throw new Error(`Two builds published different files named ${name}.`)
    }
    copyFileSync(path, join(output, name)); copied.add(name)
  }
  for (const [name, list] of manifests) { writeFileSync(join(output, name), yaml.dump(mergeUpdateInfo(list), { lineWidth: -1 })); copied.add(name) }
  const names = [...copied].sort()
  const sums = []
  for (const name of names) sums.push(`${await sha256(join(output, name))}  ${name}`)
  writeFileSync(join(output, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`)
  return [...names, 'SHA256SUMS.txt']
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [input, output] = process.argv.slice(2)
  if (!input || !output) { console.error('Usage: node scripts/release-assets.mjs <artifacts folder> <release folder>'); process.exit(1) }
  for (const name of await gather(input, output)) console.log(name)
}
