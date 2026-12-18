#!/usr/bin/env node
// Builds the Mac app as a DMG.
//
//   npm run dist                      → dist/Rolla-<version>-arm64.dmg
//   npm run dist -- --out <folder>    write the DMG somewhere else (or set ROLLA_DIST_DIR)
//
// Needs `npm run setup` first (it builds Whisper and downloads the model, which the app
// bundles). Builds the app's own ffmpeg the first time (about 5 minutes), renders the icons
// if they are missing, builds the app and packages it.
//
// Signing: by default the app gets an ad-hoc signature, so people who download it must allow
// it once in System Settings → Privacy & Security. To sign and notarize for normal
// double-click installs, set CSC_NAME to your "Developer ID Application" certificate's name
// (or CSC_LINK + CSC_KEY_PASSWORD) and APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER
// (or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID); electron-builder does the rest.
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { buildFfmpeg } from './build-ffmpeg.mjs'
import { WHISPER, WHISPER_STAMP, fail, formatBytes, hint, info, ok, pkg, platformSupport, sha256, whisperPaths, whisperRuns, ROOT } from './lib/common.mjs'

function die(message, ...hints) { fail(message); for (const line of hints) hint(line); process.exit(1) }
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: ROOT, ...options })
  if (result.error) die(`Could not run ${command}: ${result.error.message}`)
  if (result.status !== 0) die(`\`${command} ${args.join(' ')}\` exited with code ${result.status}.`)
}

const argv = process.argv.slice(2)
const outIndex = argv.indexOf('--out')
const out = resolve(outIndex >= 0 && argv[outIndex + 1] ? argv[outIndex + 1] : process.env.ROLLA_DIST_DIR || join(ROOT, 'dist'))

console.log(`\nPackaging Rolla ${pkg.version}\n`)
const platform = platformSupport()
if (!platform.supported) die(`The Mac app can only be built on a Mac with Apple Silicon (this is ${platform.label}).`)

// Whisper: the packaged app needs the self-contained build (Metal shaders compiled in).
const whisper = whisperPaths({})
const stamp = existsSync(whisper.stamp) ? readFileSync(whisper.stamp, 'utf8').trim() : null
if (!whisperRuns(whisper.binary) || stamp !== WHISPER_STAMP) die('Whisper is not built, or was built by an older setup.', 'Run `npm run setup`, then try again.')
if (!existsSync(whisper.model) || statSync(whisper.model).size !== WHISPER.modelBytes) die('The Whisper model is missing or incomplete.', 'Run `npm run setup`, then try again.')
ok('Whisper is built and the model is in place')

// The store catalogue the chat suggests instructionals from: compiled by us, shipped in the app.
const catalog = join(ROOT, 'resources', 'catalog', 'store-catalog.sqlite')
if (!existsSync(catalog)) die('The store catalogue is missing.', 'Run `npm run catalog` (about a minute), then try again.')
const catalogDays = Math.floor((Date.now() - statSync(catalog).mtimeMs) / 86_400_000)
ok(`Store catalogue (${formatBytes(statSync(catalog).size)}, compiled ${catalogDays ? `${catalogDays} day${catalogDays === 1 ? '' : 's'} ago` : 'today'}${catalogDays > 7 ? '; run `npm run catalog` for newer instructionals' : ''})`)

const ffmpeg = await buildFfmpeg()

if (!existsSync(join(ROOT, 'resources', 'icon.icns'))) { info('Rendering the app icons…'); run('npm', ['run', 'brand']) }
ok('App icons')

info('Building the app…')
run('npm', ['run', 'build'])

info('Packaging the DMG…')
const signing = Boolean(process.env.CSC_NAME || process.env.CSC_LINK)
const builderArgs = ['electron-builder', '--mac', 'dmg', '--arm64', '--publish', 'never', `-c.directories.output=${out}`]
const env = { ...process.env }
// Signed builds need the hardened runtime for notarization. Unsigned builds get an ad-hoc
// signature, and electron-builder must not pick some other certificate from the keychain.
if (signing) builderArgs.push('-c.mac.hardenedRuntime=true')
else { builderArgs.push('-c.mac.identity=-'); env.CSC_IDENTITY_AUTO_DISCOVERY = 'false' }
run('npx', builderArgs, { env })

const dmgName = `Rolla-${pkg.version}-arm64.dmg`
const dmg = join(out, dmgName)
if (!existsSync(dmg)) die(`electron-builder finished, but ${dmg} is missing.`)
const app = join(out, 'mac-arm64', 'Rolla.app')
run('codesign', ['--verify', '--deep', '--strict', app])
ok('The app\'s code signature is valid')

// GPL: publish the exact ffmpeg and x264 sources next to the DMG.
const published = [dmgName]
for (const name of readdirSync(ffmpeg.sources)) { copyFileSync(join(ffmpeg.sources, name), join(out, name)); published.push(name) }
const sums = []
for (const name of published) sums.push(`${await sha256(join(out, name))}  ${name}`)
writeFileSync(join(out, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`)

ok(`Built ${dmg} (${formatBytes(statSync(dmg).size)})`)
hint(`Upload these together: ${[...published, 'SHA256SUMS.txt'].join(', ')}`)
if (!signing) hint('The app is ad-hoc signed: on first launch people need to allow it in System Settings → Privacy & Security.')
