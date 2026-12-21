#!/usr/bin/env node
// Moves Rolla to yt-dlp's newest release: writes its version and checksums to scripts/yt-dlp.json.
//
//   npm run ytdlp:update              use the newest release, if it is newer than the pinned one
//   npm run ytdlp:update -- --check   only say whether there is one
//
// The checksums are taken from the release only after checking yt-dlp's signature on them (needs
// gpg) against the key in scripts/yt-dlp-signing-key.asc, so a release someone else managed to
// publish on yt-dlp's GitHub page is refused. .github/workflows/yt-dlp.yml runs this on a schedule
// and reads `version=` and `changed=` from GITHUB_OUTPUT.
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, fail, info, ok } from './lib/common.mjs'
import { YTDLP_FILES, YTDLP_PIN_FILE, YTDLP_REPO, YTDLP_VERSION, readPin, releaseUrl } from './lib/ytdlp.mjs'

/** The key yt-dlp signs releases with, as its README gives it. */
export const SIGNING_KEY = 'AC0CBBE6848D6A873464AF4E57CF65933B5A7581'

/** Whether one yt-dlp version (a date, sometimes with a fourth number) is newer than another. */
export function isNewer(candidate, current) {
  const [a, b] = [candidate, current].map(version => version.split('.').map(Number))
  for (let i = 0; i < 4; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  return false
}

/** The pin for a version, from the text of its SHA2-256SUMS file. */
export function pinFrom(version, sums) {
  const found = new Map(sums.split('\n').map(line => /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim())).filter(Boolean).map(([, hash, name]) => [name, hash]))
  const missing = YTDLP_FILES.filter(file => !found.has(file))
  if (missing.length) throw new Error(`yt-dlp ${version} has no ${missing.join(', ')}.`)
  return { version, sha256: Object.fromEntries(YTDLP_FILES.map(file => [file, found.get(file)])) }
}

/** Whether gpg's status output says the expected key made a good signature. */
export function signedByKey(status, key = SIGNING_KEY) {
  return /^\[GNUPG:\] GOODSIG /m.test(status) && status.split('\n').some(line => line.startsWith('[GNUPG:] VALIDSIG ') && line.includes(key))
}

function verifySignature(sums, signature) {
  const home = mkdtempSync(join(tmpdir(), 'rolla-gpg-'))
  try {
    writeFileSync(join(home, 'sums'), sums); writeFileSync(join(home, 'sums.sig'), signature)
    const gpg = args => spawnSync('gpg', ['--homedir', home, '--batch', '--status-fd', '1', ...args], { encoding: 'utf8' })
    const imported = gpg(['--import', join(ROOT, 'scripts', 'yt-dlp-signing-key.asc')])
    if (imported.error) throw new Error(`gpg is needed to check yt-dlp's signature: ${imported.error.message}`)
    const checked = gpg(['--verify', join(home, 'sums.sig'), join(home, 'sums')])
    if (checked.status !== 0 || !signedByKey(checked.stdout)) throw new Error(`The checksums are not signed by yt-dlp's key:\n${checked.stderr}`)
  } finally {
    spawnSync('gpgconf', ['--homedir', home, '--kill', 'all'])
    rmSync(home, { recursive: true, force: true })
  }
}

async function get(url) {
  const headers = url.startsWith('https://api.github.com/') && process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {}
  const response = await fetch(url, { headers })
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}.`)
  return Buffer.from(await response.arrayBuffer())
}

async function main() {
  const current = readPin().version
  // "latest" is never a prerelease or a draft.
  const { tag_name: latest } = JSON.parse(await get(`https://api.github.com/repos/${YTDLP_REPO}/releases/latest`))
  if (!YTDLP_VERSION.test(latest)) throw new Error(`yt-dlp's latest release has an unexpected name: ${latest}`)
  const output = values => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join('')) }
  if (!isNewer(latest, current)) { ok(`yt-dlp ${current} is the newest.`); output({ version: current, changed: false }); return }
  if (process.argv.includes('--check')) { info(`yt-dlp ${latest} is out; Rolla has ${current}.`); output({ version: latest, changed: true }); return }
  const [sums, signature] = await Promise.all([get(releaseUrl(latest, 'SHA2-256SUMS')), get(releaseUrl(latest, 'SHA2-256SUMS.sig'))])
  verifySignature(sums, signature)
  writeFileSync(YTDLP_PIN_FILE, `${JSON.stringify(pinFrom(latest, sums.toString('utf8')), null, 2)}\n`)
  ok(`scripts/yt-dlp.json now names yt-dlp ${latest} (was ${current}). Its signature is valid.`)
  output({ version: latest, changed: true })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main().catch(error => { fail(error.message); process.exit(1) })
