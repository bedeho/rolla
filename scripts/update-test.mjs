#!/usr/bin/env node
// Checks that an installed Rolla updates itself, without publishing a release: serves a newer
// build from a web server on this computer and points the app's updater at it instead of
// GitHub (ROLLA_UPDATE_URL, src/main/updater.ts). The release workflow runs it on each platform.
//
//   node scripts/update-test.mjs <installed app> --feed <folder> [--previous <folder>] [--allow-full-download]
//
// <installed app>  what an installer installed: %LOCALAPPDATA%\Programs\rolla on Windows, /opt/Rolla
//                  for the .deb (run this as root: the update installs with dpkg, and CI has no one
//                  to type a password), /Applications/Rolla.app, or an AppImage file
// <folder>         the newer build's latest*.yml and installers (`npm run dist` with ROLLA_VERSION
//                  and ROLLA_DIST_DIR). An unsigned Mac build only announces an update, so for it
//                  the folder needs only a latest-mac.yml with a higher version.
// --previous       a folder with the installed version's .exe.blockmap, which the Windows updater compares
//                  with the new one's to find what changed. GitHub has it in that version's release.
//
// Windows, a signed Mac app, the .deb and the AppImage must download the update and install it when Rolla quits;
// the script then checks the installed version (or, for the AppImage, the new file). Windows and the
// AppImage must download only what changed: the speech model inside, most of the download, is the same.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import yaml from 'js-yaml'
import { fail, formatBytes, info, ok } from './lib/common.mjs'
import { appExecutable, launchApp, readAsarFile } from './lib/app-driver.mjs'
import { serveUpdates } from './lib/update-feed.mjs'
import disclaimer from './lib/disclaimer.cjs'

const argv = process.argv.slice(2)
const feedIndex = argv.indexOf('--feed')
const feed = feedIndex >= 0 ? resolve(argv[feedIndex + 1]) : null
const previousIndex = argv.indexOf('--previous')
const previous = previousIndex >= 0 ? resolve(argv[previousIndex + 1]) : null
const target = argv.find((value, index) => !value.startsWith('--') && !['--feed', '--previous'].includes(argv[index - 1]))
if (!target || !feed) { fail('Usage: node scripts/update-test.mjs <installed app> --feed <folder> [--previous <folder>] [--allow-full-download]'); process.exit(1) }
const app = resolve(target)
const appImage = app.endsWith('.AppImage')
// From an older release, a new or changed speech model has to be downloaded, rightly.
const allowFullDownload = argv.includes('--allow-full-download')

const channel = process.platform === 'win32' ? 'latest.yml' : process.platform === 'darwin' ? 'latest-mac.yml' : 'latest-linux.yml'
const update = yaml.load(readFileSync(join(feed, channel), 'utf8'))
const updateFile = update.files.find(file => process.platform === 'win32' ? file.url.endsWith('.exe') : process.platform === 'darwin' ? file.url.endsWith('.zip') : file.url.endsWith(appImage ? '.AppImage' : '.deb'))

const work = mkdtempSync(join(tmpdir(), 'rolla-update-test-'))
let running = null
const { server, served } = serveUpdates(feed, ...(previous ? [previous] : []))
const finish = (code, message) => {
  (code ? fail : ok)(message)
  if (code && running) console.log(running.output().slice(-3000))
  if (running && running.child.exitCode === null) running.child.kill()
  server.close()
  try { rmSync(work, { recursive: true, force: true, maxRetries: 5 }) } catch (error) { console.warn(`Could not remove ${work}: ${error.message}`) }
  process.exit(code)
}
setTimeout(() => finish(1, 'Timed out after 20 minutes.'), 20 * 60_000).unref()

const asar = app.endsWith('.app') ? join(app, 'Contents', 'Resources', 'app.asar') : join(app, 'resources', 'app.asar')
const installedVersion = () => { try { return JSON.parse(readAsarFile(asar, ['package.json'])).version } catch { return null } }
const before = appImage ? null : installedVersion()
if (!appImage && !before) finish(1, `No installed Rolla at ${app}.`)
info(`Installed: ${appImage ? basename(app) : `Rolla ${before}`}. Offering Rolla ${update.version} from ${feed}.`)

await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const executable = appExecutable(app)
if (!executable) finish(1, `No Rolla executable in ${app}.`)
const env = { ...process.env, ROLLA_USER_DATA_DIR: join(work, 'data'), ROLLA_UPDATE_URL: `http://127.0.0.1:${server.address().port}/` }
disclaimer.agreeToDisclaimer(join(work, 'data'))
delete env.ROLLA_DISABLE_UPDATES
let quitting = false
try {
  running = await launchApp(executable, env, { onExit: code => { if (!quitting) finish(1, `The app exited (code ${code}) before its update was ready.`) } })
} catch (error) { finish(1, error.message) }

// The app checks 15 seconds after it starts.
let status = null
let shown = ''
for (const started = Date.now(); Date.now() - started < 10 * 60_000;) {
  status = (await running.evaluate('window.rolla.app.status()'))?.update ?? null
  const line = status ? `${status.state}${status.percent != null && status.state === 'downloading' ? ` ${Math.floor(status.percent / 10) * 10}%` : ''}` : 'no updater'
  if (line !== shown) { info(`Update: ${line}`); shown = line }
  if (!status || ['ready', 'available', 'error'].includes(status.state)) break
  await new Promise(r => setTimeout(r, 1000))
}
if (!status) finish(1, 'The app has no updater (is ROLLA_DISABLE_UPDATES set?).')
if (status.state === 'error') finish(1, `The update failed: ${status.error}`)
if (status.version !== update.version) finish(1, `The app found Rolla ${status.version}, not ${update.version}.`)

if (status.mode === 'notify') {
  if (status.state !== 'available') finish(1, `An unsigned Mac build should announce the update, but its state is ${status.state}.`)
  if (!status.url?.endsWith(`/tag/v${update.version}`)) finish(1, `The notice links to ${status.url}, not the release page of v${update.version}.`)
  finish(0, `The app announces Rolla ${update.version} and links to its release page; it downloads nothing, as an unsigned Mac build cannot install updates.`)
}
if (status.state !== 'ready') finish(1, `The update did not finish downloading (state ${status.state}).`)
const size = statSync(join(feed, updateFile.url)).size
const downloaded = served.get(updateFile.url) ?? 0
ok(`Downloaded Rolla ${update.version}: ${formatBytes(downloaded)} of the ${formatBytes(size)} ${updateFile.url}`)
if ((appImage || process.platform === 'win32') && !allowFullDownload && downloaded > size / 2) finish(1, `The update downloaded ${formatBytes(downloaded)} of ${formatBytes(size)}: it should fetch only the parts that changed, not the speech model again.`)

// On a Mac the app says "ready" once it has the .zip, a few seconds before macOS's updater (Squirrel) has
// unpacked and checked it. Quitting sooner leaves the update for the next time, so wait for that.
if (process.platform === 'darwin') {
  for (const started = Date.now(); !running.output().includes('nativeUpdater.update-downloaded'); await new Promise(r => setTimeout(r, 500))) {
    if (Date.now() - started > 3 * 60_000) finish(1, 'macOS did not accept the downloaded update.')
  }
}

// Quitting installs it, the way most people will get updates.
quitting = true
const exited = new Promise(resolveExit => running.child.exitCode === null ? running.child.on('exit', resolveExit) : resolveExit())
// Closing the window leaves the app running, so it is told to quit: on a Mac as scripts/smoke-app.mjs does, elsewhere
// from its page, because kill() ends the process at once on Windows, before it can start the installer.
if (process.platform === 'darwin') running.child.kill('SIGTERM')
else await running.evaluate('setTimeout(() => window.rolla.legal.quit(), 100), true')
await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 120_000))]).catch(() => finish(1, 'The app did not quit.'))
info('The app quit; waiting for the update to install…')

for (const started = Date.now(); Date.now() - started < 5 * 60_000; await new Promise(r => setTimeout(r, 2000))) {
  if (appImage) {
    // The new AppImage replaces the old one, under the new version's name.
    const replacement = join(dirname(app), basename(updateFile.url))
    if (existsSync(app) || !existsSync(replacement)) continue
    const sha512 = await new Promise((resolveHash, reject) => { const hash = createHash('sha512'); createReadStream(replacement).on('data', chunk => hash.update(chunk)).on('end', () => resolveHash(hash.digest('base64'))).on('error', reject) })
    if (sha512 !== updateFile.sha512) finish(1, `${replacement} does not match the update's checksum.`)
    if (!(statSync(replacement).mode & 0o100)) finish(1, `${replacement} is not executable.`)
    finish(0, `The AppImage replaced itself with ${basename(replacement)}.`)
  }
  // The Windows installer writes the new version before it has copied every file: wait for it to finish.
  if (installedVersion() === update.version && !installerRunning()) finish(0, `Rolla updated itself from ${before} to ${update.version}.`)
}
finish(1, appImage ? `The AppImage was not replaced by ${basename(updateFile.url)}.` : `The installed Rolla is still ${installedVersion() ?? 'unreadable'}, not ${update.version}.`)

/** Whether the update's Windows installer, which electron-updater starts as the app quits, is still running. */
function installerRunning() {
  if (process.platform !== 'win32') return false
  // CSV, as the table format cuts long names short.
  const name = basename(updateFile.url)
  const tasks = spawnSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout ?? ''
  return tasks.toLowerCase().includes(name.toLowerCase())
}
