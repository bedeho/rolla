#!/usr/bin/env node
// Packages Rolla for the machine it runs on.
//
//   npm run dist                      → dist/ (see below)
//   npm run dist -- --out <folder>    write the packages somewhere else (or set ROLLA_DIST_DIR)
//   ROLLA_VERSION=99.0.0 npm run dist package under another version than package.json's, for
//                                     the update test (scripts/update-test.mjs)
//   ROLLA_UPDATE_REPOSITORY=owner/name npm run dist
//                                     an app that updates itself from that GitHub repository's
//                                     releases. Without it, the app never updates itself.
//   npm run dist -- --store           on Windows: the package for the Microsoft Store instead, which
//                                     the Store updates (docs/MICROSOFT_STORE.md)
//
//   macOS    Rolla-<version>-mac-<arch>.dmg, plus a .zip and latest-mac.yml for the auto-updater
//   Windows  Rolla-<version>-windows-x64-setup.exe, plus latest.yml
//   Linux    Rolla-<version>-linux-x64.AppImage and .deb, plus latest-linux.yml
//
// "Rolla" is the name in app.config.json. A build without updates has no latest*.yml.
//
// Needs `npm run setup` first: it builds Whisper and downloads its model, and every package carries
// both. Builds the app's own ffmpeg the first time (about 5 minutes, longer on Windows), renders the
// icons if they are missing, builds the app and packages it. CI does this on each platform for every
// release (.github/workflows/release.yml).
//
// Signing is optional. Without it everything still works, but people see a warning on first launch
// and, on macOS, the app can only tell them about updates rather than install them.
//   macOS    set CSC_NAME to your "Developer ID Application" certificate's name, with it in your
//            keychain; or CSC_LINK + CSC_KEY_PASSWORD for its .p12. Add APPLE_API_KEY,
//            APPLE_API_KEY_ID and APPLE_API_ISSUER (or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and
//            APPLE_TEAM_ID) to notarize the app and the .dmg.
//   Windows  set AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET and ROLLA_AZURE_ENDPOINT,
//            ROLLA_AZURE_ACCOUNT, ROLLA_AZURE_PROFILE and ROLLA_AZURE_PUBLISHER to sign with Azure
//            Artifact Signing; or CSC_LINK + CSC_KEY_PASSWORD for a certificate file.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildFfmpeg } from './build-ffmpeg.mjs'
import { refreshManifestEntry } from './release-assets.mjs'
import { APP, updateRepository } from './lib/app-config.mjs'
import { TARGET, WHISPER_MODEL, WHISPER_STAMP, fail, formatBytes, hint, info, ok, pkg, platformSupport, sha256, whisperPaths, whisperRuns, ROOT } from './lib/common.mjs'
import { readPin, ytdlpPaths, ytdlpReady } from './lib/ytdlp.mjs'
import { debAfterInstall, INSTALLER_LICENSE, installerLicenseText } from './lib/installer.mjs'
import { packagingConfig } from './lib/packaging.mjs'
import { signExts, unsignedPrograms } from './lib/unsigned.mjs'

function die(message, ...hints) { fail(message); for (const line of hints) hint(line); process.exit(1) }
function run(command, args, options = {}) {
  // npm and npx are .cmd scripts on Windows, which only start through a shell.
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: ROOT, shell: process.platform === 'win32', ...options })
  if (result.error) die(`Could not run ${command}: ${result.error.message}`)
  if (result.status !== 0) die(`\`${command} ${args.join(' ')}\` exited with code ${result.status}.`)
}

const argv = process.argv.slice(2)
const outIndex = argv.indexOf('--out')
const out = resolve(outIndex >= 0 && argv[outIndex + 1] ? argv[outIndex + 1] : process.env.ROLLA_DIST_DIR || join(ROOT, 'dist'))

const version = process.env.ROLLA_VERSION || pkg.version
const store = argv.includes('--store')
console.log(`\nPackaging ${APP.name} ${version}${store ? ' for the Microsoft Store' : ''}\n`)
let updates
try { updates = store ? null : updateRepository() } catch (error) { die(error.message) }
const platform = platformSupport()
if (!platform.supported) die(`Rolla cannot be packaged on ${platform.label}.`)
ok(`Packaging for ${platform.label}`)
const MAC = process.platform === 'darwin'
const WINDOWS = process.platform === 'win32'
const LINUX = process.platform === 'linux'
if (store && !WINDOWS) die('The Microsoft Store package can only be made on Windows.')
if (store && !APP.microsoftStore) die('app.config.json has no "microsoftStore", the identity Partner Center gives an app.')

// Whisper: the packaged app needs the self-contained build that `npm run setup` makes.
const whisper = whisperPaths({})
const stamp = existsSync(whisper.stamp) ? readFileSync(whisper.stamp, 'utf8').trim() : null
if (!whisperRuns(whisper.binary) || stamp !== WHISPER_STAMP) die('Whisper is not built, or was built by an older setup.', 'Run `npm run setup`, then try again.')
ok('Whisper is built')
// Every package carries the model `npm run setup` downloaded, and checked against its SHA-256 then.
const isModel = path => existsSync(path) && statSync(path).size === WHISPER_MODEL.bytes
if (!isModel(whisper.model)) die('The Whisper model, which the app carries, is not downloaded.', 'Run `npm run setup`, then try again.')

// The store catalogue the chat suggests instructionals from: compiled by us, committed to the
// repository and shipped in the app.
const catalog = join(ROOT, 'resources', 'catalog', 'store-catalog.sqlite')
if (!existsSync(catalog)) die('The store catalogue is missing.', 'It is part of the repository: restore it with `git checkout -- resources/catalog`, then try again.')
ok(`Store catalogue (${formatBytes(statSync(catalog).size)})`)

// yt-dlp, which downloads YouTube videos.
const ytdlp = ytdlpPaths()
if (!ytdlpReady()) die(`yt-dlp ${readPin().version} is not set up.`, 'Run `npm run setup`, then try again.')
ok(`yt-dlp ${readPin().version}`)

const ffmpeg = await buildFfmpeg()

// icon.png is also the window icon inside the app; Linux packages use the set in resources/icons.
// The .dmg's window background is rendered with them.
const icons = [join(ROOT, 'resources', 'icon.png'), join(ROOT, 'resources', MAC ? 'icon.icns' : WINDOWS ? 'icon.ico' : join('icons', '256x256.png')), ...(MAC ? [join(ROOT, 'resources', 'dmg', 'background.png'), join(ROOT, 'resources', 'dmg', 'background@2x.png')] : []), ...(store ? [join(ROOT, 'resources', 'appx', 'StoreLogo.scale-100.png')] : [])]
if (!icons.every(existsSync)) { info('Rendering the app icons…'); run('npm', ['run', 'brand']) }
const missingIcon = icons.find(icon => !existsSync(icon))
if (missingIcon) die(`Rendering the icons did not produce ${missingIcon}.`)
ok('App icons')

// Crash reports: a build sends them only with a Sentry DSN built in (src/main/crash-reports.ts).
const dotenv = existsSync(join(ROOT, '.env')) ? readFileSync(join(ROOT, '.env'), 'utf8') : ''
if (!process.env.MAIN_VITE_SENTRY_DSN && !/^MAIN_VITE_SENTRY_DSN=\S/m.test(dotenv)) info('This build sends no crash reports. Set MAIN_VITE_SENTRY_DSN to turn them on (docs/DEVELOPMENT.md).')
else if (!process.env.SENTRY_AUTH_TOKEN) info('Crash reports are on, but without SENTRY_AUTH_TOKEN their stack traces point into minified code (docs/DEVELOPMENT.md).')
else ok('Crash reports are on, and the source maps go to Sentry')

if (updates) ok(`The app updates itself from the releases of ${updates.owner}/${updates.repo}`)
else if (store) info('The Microsoft Store updates this build.')
else info('This build never updates itself. Set ROLLA_UPDATE_REPOSITORY=owner/name to have it follow a repository\'s releases (docs/YOUR_OWN_VERSION.md).')

info('Building the app…')
run('npm', ['run', 'build'])

const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' }
const builderArgs = [`--${process.arch}`, '--publish', 'never', `-c.directories.output=${out}`]
let signed = false
if (MAC) {
  signed = Boolean(process.env.CSC_NAME || process.env.CSC_LINK)
  // Signed builds need the hardened runtime for notarization, and the .dmg is signed too. Unsigned
  // builds get an ad-hoc signature, and electron-builder must not pick some other certificate from
  // the keychain. An ad-hoc signature uses no secrets, so it is safe in a pull request's CI run,
  // where electron-builder would otherwise skip signing and leave an app macOS refuses to open.
  if (signed) { builderArgs.push('-c.mac.hardenedRuntime=true', '-c.dmg.sign=true'); delete env.CSC_IDENTITY_AUTO_DISCOVERY } else { builderArgs.push('-c.mac.identity=-'); env.CSC_FOR_PULL_REQUEST = 'true' }
} else if (store) {
  // Microsoft signs the package once it is approved. A certificate of our own would have to carry the
  // Store's name for us, so none is used, even where one is set for the installer.
  for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) delete env[name]
} else if (WINDOWS) {
  const azure = ['ROLLA_AZURE_ENDPOINT', 'ROLLA_AZURE_ACCOUNT', 'ROLLA_AZURE_PROFILE', 'ROLLA_AZURE_PUBLISHER'].map(name => process.env[name])
  if (azure.every(Boolean)) {
    const [endpoint, account, profile, publisher] = azure
    builderArgs.push(`-c.win.azureSignOptions.endpoint=${endpoint}`, `-c.win.azureSignOptions.codeSigningAccountName=${account}`, `-c.win.azureSignOptions.certificateProfileName=${profile}`, `-c.win.azureSignOptions.publisherName=${publisher}`)
    signed = true
  } else signed = Boolean(process.env.CSC_LINK)
}
// macOS only installs an update signed by the same Developer ID as the running app, so an
// unsigned Mac build tells people about updates instead.
const config = packagingConfig({ version, updates, canInstallUpdates: !MAC || signed, store })
// Every program and library in a signed Windows build is signed, not only the .exe files.
if (WINDOWS && signed) config.win.signExts = signExts(join(ROOT, 'node_modules'), join(ROOT, 'node_modules', 'electron', 'dist'), ytdlp.root)

info('Packaging…')
// The licence page of the Windows installer (electron-builder.yml).
writeFileSync(INSTALLER_LICENSE, installerLicenseText())
const work = mkdtempSync(join(tmpdir(), 'rolla-dist-'))
try {
  if (LINUX) {
    const afterInstall = join(work, 'after-install.sh')
    writeFileSync(afterInstall, debAfterInstall())
    config.deb = { ...config.deb, afterInstall }
  }
  const path = join(work, 'config.json')
  writeFileSync(path, JSON.stringify(config))
  // On Windows npx starts through a shell, which would split a path with a space in it.
  run('npx', ['electron-builder', MAC ? '--mac' : WINDOWS ? '--win' : '--linux', ...builderArgs, '--config', WINDOWS ? `"${path}"` : path], { env })
} finally { rmSync(work, { recursive: true, force: true }) }

// The app as it was packaged, which electron-builder leaves next to the packages.
const unpacked = join(out, MAC ? join(process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${APP.name}.app`, 'Contents', 'Resources') : join(WINDOWS ? 'win-unpacked' : 'linux-unpacked', 'resources'))
const packagedModel = join(unpacked, 'whisper', 'models', WHISPER_MODEL.file)
if (!isModel(packagedModel)) die(`The app does not carry the speech model: no ${packagedModel} of ${WHISPER_MODEL.bytes} bytes.`, `electron-builder.yml (extraResources) must name resources/whisper/models/${WHISPER_MODEL.file}.`)
ok('The app carries the speech model')
if (WINDOWS && signed) {
  const unsigned = unsignedPrograms(join(out, 'win-unpacked'))
  if (unsigned.length) die(`${unsigned.length} programs in the signed app are not signed:`, ...unsigned.map(path => path.slice(out.length + 1)))
  ok('Every program in the app is signed')
}

if (store) {
  const name = `${APP.files}-${version}-windows-${process.arch}-store.appx`
  if (!existsSync(join(out, name))) die(`electron-builder finished, but ${name} is not in ${out}.`)
  ok(`Built ${join(out, name)} (${formatBytes(statSync(join(out, name)).size)})`)
  hint('Upload it to Partner Center. Windows does not install it as it is: Microsoft signs it when it is approved.')
  process.exit(0)
}

if (MAC) {
  const app = join(out, process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${APP.name}.app`)
  run('codesign', ['--verify', '--deep', '--strict', app])
  ok('The app\'s code signature is valid')
  // electron-builder notarizes the app inside the .dmg, but not the .dmg: macOS checks that too
  // when it is downloaded, so it is notarized here, and the ticket stapled to it so it opens offline.
  const dmg = join(out, `${APP.files}-${version}-mac-${process.arch}.dmg`)
  const { APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env
  const credentials = APPLE_API_KEY && APPLE_API_KEY_ID && APPLE_API_ISSUER ? ['--key', APPLE_API_KEY, '--key-id', APPLE_API_KEY_ID, '--issuer', APPLE_API_ISSUER]
    : APPLE_ID && APPLE_APP_SPECIFIC_PASSWORD && APPLE_TEAM_ID ? ['--apple-id', APPLE_ID, '--password', APPLE_APP_SPECIFIC_PASSWORD, '--team-id', APPLE_TEAM_ID] : null
  if (signed && credentials) {
    info('Notarizing the .dmg…')
    // Not run(): its error message would repeat the arguments, password included.
    const submitted = spawnSync('xcrun', ['notarytool', 'submit', dmg, ...credentials, '--wait'], { stdio: 'inherit' })
    if (submitted.status !== 0) die('Apple did not notarize the .dmg (xcrun notarytool submit failed; its output is above).')
    run('xcrun', ['stapler', 'staple', dmg])
    // The ticket changed the .dmg, so what electron-builder worked out from it no longer fits: its
    // entry in the update manifest, and its .blockmap, which nothing uses (updates use the .zip's).
    if (updates) await refreshManifestEntry(join(out, 'latest-mac.yml'), dmg)
    rmSync(`${dmg}.blockmap`, { force: true })
    ok('The .dmg is notarized')
  } else if (signed) info('The .dmg is signed but not notarized: set APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER to notarize it.')
}

// Everything to upload: the installers, the auto-updater's files and, for the GPL, the exact
// ffmpeg and x264 sources (and zlib's, and the NVENC and AMF headers, where the build uses them)
// and yt-dlp's.
const prefix = `${APP.files}-${version}-`
const published = readdirSync(out).filter(name => (name.startsWith(prefix) && !name.endsWith('.yaml')) || (updates && /^latest.*\.yml$/.test(name)))
if (!published.some(name => /\.(dmg|exe|AppImage)$/.test(name))) die(`electron-builder finished, but no installer is in ${out}.`)
for (const folder of [ffmpeg.sources, ytdlp.sources]) for (const name of readdirSync(folder)) { copyFileSync(join(folder, name), join(out, name)); published.push(name) }
const sums = []
for (const name of published) sums.push(`${await sha256(join(out, name))}  ${name}`)
writeFileSync(join(out, `SHA256SUMS-${TARGET}.txt`), `${sums.join('\n')}\n`)

for (const name of published.filter(name => /\.(dmg|exe|AppImage|deb)$/.test(name))) ok(`Built ${join(out, name)} (${formatBytes(statSync(join(out, name)).size)})`)
hint(`Files to publish: ${[...published, `SHA256SUMS-${TARGET}.txt`].join(', ')}`)
if (!signed && MAC) hint('The app is ad-hoc signed: the first time people open it, macOS says it can\'t verify it, and they allow it in System Settings → Privacy & Security (Open Anyway).')
if (!signed && WINDOWS) hint('The installer is not signed: Windows SmartScreen warns on first launch (More info → Run anyway).')
