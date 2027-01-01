#!/usr/bin/env node
// Builds the iPhone app from this checkout, signs it with the Apple Development certificate in this
// Mac's Keychain, and installs it on a paired iPhone. It replaces the Rolla that is there and keeps its
// pairing. No store is involved, and the version stays what package.json says.
//
//   npm run iphone                     on the only paired iPhone, or the one that can be reached
//   npm run iphone -- "Name or UDID"   on that one
//
// ROLLA_APPLE_TEAM: the Apple team to sign for, when the Keychain has certificates for several.
// ROLLA_NO_ALERTS=1: build it without alerts, for a free Apple team, which Apple gives none.
// ROLLA_PHONE_URL: the phone server a typed code is for (phone-server.mjs).
import { execFileSync, spawnSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { NO_PHONE_SERVER, phoneServer } from './phone-server.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const wanted = process.argv[2]
const WAIT_MINUTES = 5
const work = mkdtempSync(join(tmpdir(), 'rolla-iphone-'))
// Swift's package manager leaves lock files beside the folder, named after it.
process.on('exit', () => {
  for (const name of readdirSync(tmpdir())) if (name.includes(basename(work))) rmSync(join(tmpdir(), name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))

const stop = message => { console.error(message); process.exit(1) }
const git = (...args) => spawnSync('git', args, { cwd: here, encoding: 'utf8' })

/** The iPhones paired with this Mac, and whether each can be reached now. */
function pairedPhones() {
  const file = join(work, 'devices.json')
  execFileSync('xcrun', ['devicectl', 'list', 'devices', '--json-output', file], { stdio: 'ignore' })
  return JSON.parse(readFileSync(file, 'utf8')).result.devices
    .map(({ properties: { hardware, connection, state } }) => ({
      name: state?.name ?? hardware.marketingName,
      model: hardware.marketingName,
      udid: hardware.udid,
      isPhone: hardware.reality === 'physical' && hardware.deviceType === 'iPhone' && connection?.pairingState === 'paired',
      reachable: connection?.state !== 'unavailable',
    }))
    .filter(device => device.isPhone)
}

function choosePhone() {
  const phones = pairedPhones()
  if (!phones.length) stop('No iPhone is paired with this Mac. Connect one with a cable, unlock it and trust this Mac, then turn on Developer Mode on it (Settings > Privacy & Security).')
  const names = phones.map(phone => `  ${phone.name} (${phone.model}), ${phone.udid}`).join('\n')
  if (wanted) return phones.find(phone => [phone.name, phone.udid].includes(wanted)) ?? stop(`No paired iPhone is called "${wanted}". There is:\n${names}`)
  if (phones.length === 1) return phones[0]
  const reachable = phones.filter(phone => phone.reachable)
  return reachable.length === 1 ? reachable[0] : stop(`Say which iPhone, as in \`npm run iphone -- "${phones[0].name}"\`:\n${names}`)
}

/** The team of the valid Apple Development certificate. The project names none, so anyone can build it. */
function appleTeam() {
  if (process.env.ROLLA_APPLE_TEAM) return process.env.ROLLA_APPLE_TEAM
  const found = spawnSync('security', ['find-certificate', '-a', '-c', 'Apple Development', '-p'], { encoding: 'utf8' }).stdout ?? ''
  const teams = new Set((found.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? [])
    .map(pem => new X509Certificate(pem))
    .filter(certificate => new Date(certificate.validTo) > new Date())
    .map(certificate => /^OU=(.+)$/m.exec(certificate.subject)?.[1])
    .filter(Boolean))
  if (!teams.size) stop('There is no valid Apple Development certificate in the Keychain. Sign in to Xcode (Settings > Accounts) and press Run once on ios/App/App.xcodeproj: Xcode makes one.')
  if (teams.size > 1) stop(`The Keychain has certificates for several teams. Set ROLLA_APPLE_TEAM to one of: ${[...teams].join(', ')}`)
  return [...teams][0]
}

/** Runs a step quietly, and shows what it said only if it fails. */
function run(what, command, args, options = {}) {
  console.log(`${what}…`)
  const { status, error, stdout, stderr } = spawnSync(command, args, { cwd: here, encoding: 'utf8', maxBuffer: 1 << 28, ...options })
  if (status === 0) return
  const said = `${stdout ?? ''}${stderr ?? ''}`
  const errors = [...new Set(said.split('\n').filter(line => /\berror:/i.test(line)))]
  stop(`${error?.message ?? (errors.length ? errors.join('\n') : said.trim().split('\n').slice(-30).join('\n'))}\n${what} failed.`)
}

if (process.platform !== 'darwin') stop('iPhone apps can only be built on a Mac.')

const phone = choosePhone()
const team = appleTeam()
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))

// The version rarely changes, so the commit is what tells one build from the next.
const changed = git('status', '--porcelain', '--', '..').stdout?.trim() ? ' with uncommitted changes' : ''
console.log(`Rolla ${version}, from ${git('log', '-1', '--format=%h (%s)').stdout?.trim() || 'this folder'}${changed}, for ${phone.name}`)
const missing = git('fetch', '--quiet', 'origin', 'main').status === 0
  && git('log', '--oneline', 'HEAD..FETCH_HEAD', '--', '.', '../phone/src', '../src/shared', '../resources/brand').stdout?.trim()
if (missing) console.log(`This checkout is missing newer changes from main:\n${missing.replace(/^/gm, '  ')}`)
if (!phone.reachable) console.log('It can\'t be reached yet. Unlock it, and connect it with a cable or to this Mac\'s Wi-Fi.')

for (const [folder, name] of [['..', 'the repository'], ['.', 'mobile/']]) {
  if (!existsSync(join(here, folder, 'node_modules'))) run(`Installing the packages of ${name}`, 'npm', ['ci'], { cwd: join(here, folder) })
}
if (!phoneServer()) console.log(NO_PHONE_SERVER)
const env = { ...process.env, NODE_ENV: 'production' }
run('Building the interface', process.execPath, ['build.mjs'], { env })
run('Copying it into the Xcode project', join(here, 'node_modules/.bin/cap'), ['sync', 'ios'], { env })
// The packages are public: with netrc, Xcode doesn't ask for the Keychain while fetching them.
run('Building and signing the app', 'xcodebuild', [
  '-project', 'ios/App/App.xcodeproj', '-scheme', 'App', '-configuration', 'Release', '-destination', 'generic/platform=iOS',
  '-derivedDataPath', join(work, 'build'), '-packageAuthorizationProvider', 'netrc', `DEVELOPMENT_TEAM=${team}`,
  // Xcode then asks Apple for a profile that allows alerts, if this Mac has none.
  '-allowProvisioningUpdates', ...(process.env.ROLLA_NO_ALERTS ? ['CODE_SIGN_ENTITLEMENTS='] : []), 'build',
])

const reachable = () => pairedPhones().find(({ udid }) => udid === phone.udid)?.reachable
if (!reachable()) {
  console.log(`The app is ready. Waiting up to ${WAIT_MINUTES} minutes for ${phone.name}: unlock it, and connect it with a cable or to this Mac's Wi-Fi.`)
  const end = Date.now() + WAIT_MINUTES * 60_000
  do {
    if (Date.now() > end) stop(`${phone.name} could not be reached, so nothing was installed.`)
    await sleep(3000)
  } while (!reachable())
}
run('Installing it', 'xcrun', ['devicectl', 'device', 'install', 'app', '--device', phone.udid, join(work, 'build/Build/Products/Release-iphoneos/App.app')])
console.log(`Rolla is on ${phone.name}.`)
