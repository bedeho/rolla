#!/usr/bin/env node
// Copy the video library from iCloud Drive (or any folder) to a local disk, leaving the
// originals where they are as a backup, then point Rolla at the copies.
//
//   npm run library:copy -- status  --from <source folder> --to <destination folder>
//   npm run library:copy -- copy    --from <source folder> --to <destination folder>
//   npm run library:copy -- repoint --from <source folder> --to <destination folder>
//
// Run it from Terminal.app: macOS lets only apps the user started read iCloud Drive.
//
// copy     Copies every file under --from to the same place under --to. Stop it at any
//          time (Ctrl-C, closing the window, a crash, the disk going away) and run it
//          again: finished files are skipped and nothing half-copied is ever left in place.
//          Each file goes to a partial file, is flushed, read back and checked against the
//          original's SHA-256, then renamed into place. A file that is only in iCloud is
//          downloaded first and, once copied, handed back to iCloud ("Remove Download") so
//          the Mac's own disk never fills up. Failures are retried; files that keep failing
//          are listed at the end and tried again on the next run.
// status   Shows how much is copied and how much is left, without changing anything.
// repoint  Points Rolla's stored paths at the copies. Quit Rolla first. Only paths whose
//          copy is in place move, so it can run after every copy session. The database is
//          backed up first. --dry-run shows the counts and works while Rolla is open.
//          To undo, run repoint again with --from and --to swapped.
//
// Options:
//   --parallel N      files to fetch at once (default 2)
//   --first TEXT      copy paths containing TEXT before the rest (repeatable)
//   --only TEXT       copy only paths containing TEXT (repeatable), e.g. for a trial run
//   --keep-local      don't hand downloaded files back to iCloud after copying them
//   --reserve-gb N    free space to leave on the Mac's own disk (default 20)
//   --min-speed-kbps N  slowest iCloud download, in kB/s, to wait for before retrying (default 250)
//   --db FILE         Rolla's database (default: ~/Library/Application Support/Rolla/library.sqlite)
//   --dry-run         repoint: show what would change without changing it
//
// The log and the list of copied files are kept in <--to>/.rolla-copy/; database backups
// in a backups folder next to Rolla's database.
import { execFile, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { STATE_DIR, copyVerified, isDataless, needsCopy, removePartials, repointPaths, scanTree, statOrNull } from '../src/main/library-copy.ts'

const run = promisify(execFile)
const GB = 1e9

// ---- Arguments -------------------------------------------------------------------

const argv = process.argv.slice(2)
const command = argv[0] && !argv[0].startsWith('--') ? argv.shift() : 'copy'
const options = { first: [], only: [] }
for (let i = 0; i < argv.length; i++) {
  const name = argv[i]
  const value = () => { const next = argv[++i]; if (next === undefined) fail(`${name} needs a value`); return next }
  switch (name) {
    case '--from': options.from = value(); break
    case '--to': options.to = value(); break
    case '--db': options.db = value(); break
    case '--parallel': options.parallel = Number(value()); break
    case '--first': options.first.push(value().toLowerCase()); break
    case '--only': options.only.push(value().toLowerCase()); break
    case '--reserve-gb': options.reserveGb = Number(value()); break
    case '--min-speed-kbps': options.minSpeed = Number(value()); break
    case '--keep-local': options.keepLocal = true; break
    case '--dry-run': options.dryRun = true; break
    case '--help': case '-h': usage(0); break
    default: fail(`Unknown option ${name}`)
  }
}
if (!['copy', 'status', 'repoint'].includes(command)) fail(`Unknown command ${command}`)
if (!options.from || !options.to) usage(1)

const expand = path => resolve(path.replace(/^~(?=$|\/)/, homedir()))
const FROM = expand(options.from)
const TO = expand(options.to)
const DB = expand(options.db ?? '~/Library/Application Support/Rolla/library.sqlite')
const PARALLEL = Math.max(1, Math.min(8, options.parallel || 2))
const RESERVE = (Number.isFinite(options.reserveGb) ? options.reserveGb : 20) * GB
const MIN_SPEED = (options.minSpeed > 0 ? options.minSpeed : 250) * 1000
const STATE = join(TO, STATE_DIR)

function usage(code) {
  const lines = readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).filter(line => line.startsWith('//')).map(line => line.slice(3))
  console.log(lines.slice(0, lines.indexOf('Options:') + 10).join('\n'))
  process.exit(code)
}
function fail(message, code = 1) { console.error(`\n${message}\n`); process.exit(code) }

// ---- Output ----------------------------------------------------------------------

let logFile = null
const stamp = () => new Date().toLocaleString('sv-SE')
function log(message) {
  console.log(message)
  if (logFile) try { appendFileSync(logFile, `${stamp()}  ${message}\n`) } catch { /* the log is a convenience */ }
}
const gb = bytes => `${(bytes / GB).toFixed(bytes < 10 * GB ? 2 : 1)} GB`
function duration(ms) {
  const s = Math.round(ms / 1000)
  if (s < 90) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 90) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`
}

// ---- Checks ----------------------------------------------------------------------

function checkSource() {
  try { readdirSync(FROM) } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') fail(`macOS won't let this program read ${FROM}.\nRun it from Terminal.app, not from Claude or an editor's built-in terminal.`, 2)
    fail(`Can't read ${FROM}: ${error.message}`, 2)
  }
  if (TO === FROM || TO.startsWith(FROM + sep) || FROM.startsWith(TO + sep)) fail('--from and --to must not be inside each other.')
}

// A destination on a disk that has been unplugged must not quietly become a folder on the
// Mac's own disk, so the copy remembers the destination's device and checks it every file.
let destinationDevice = null
function checkDestination() {
  const volume = TO.match(/^\/Volumes\/[^/]+/)?.[0]
  if (volume && (!existsSync(volume) || statSync(volume).dev === statSync('/').dev)) throw new Fatal(`${volume} is not mounted. Connect the disk and run this again.`)
  if (destinationDevice === null) { mkdirSync(TO, { recursive: true }); destinationDevice = statSync(TO).dev; return }
  let device = null
  try { device = statSync(TO).dev } catch { /* gone */ }
  if (device !== destinationDevice) throw new Fatal(`${TO} is no longer on the same disk (was it disconnected?). Reconnect it and run this again.`)
}
const freeBytes = path => { const stats = statfsSync(path); return Number(stats.bavail) * Number(stats.bsize) }

class Fatal extends Error {}
class Stopped extends Error {}

// ---- iCloud ----------------------------------------------------------------------

// The file's flags say for certain whether its contents are only in iCloud; fall back on
// the disk-block test when `stat` can't be run.
async function inCloud(path) {
  try {
    const { stdout } = await run('/usr/bin/stat', ['-f', '%Xf', path])
    return (parseInt(stdout.trim(), 16) & 0x40000000) !== 0
  } catch { try { return isDataless(statSync(path)) } catch { return false } }
}

const helpers = new Set()
function requestDownload(path) {
  const fallback = () => {
    // Reading a byte makes macOS fetch the whole file; the reader waits until it has.
    const reader = spawn('/usr/bin/head', ['-c', '1', path], { stdio: 'ignore' })
    helpers.add(reader); reader.on('exit', () => helpers.delete(reader)); reader.on('error', () => helpers.delete(reader))
  }
  run('/usr/bin/brctl', ['download', path]).catch(fallback)
}
async function evict(path) {
  try { await run('/usr/bin/brctl', ['evict', path]) } catch (error) { log(`  (couldn't hand ${relative(FROM, path)} back to iCloud: ${error.stderr?.trim() || error.message}; macOS will free it when it needs the space)`) }
}

async function waitForDownload(file) {
  const started = Date.now()
  const limit = 5 * 60_000 + (file.size / MIN_SPEED) * 1000
  let asked = 0, told = started
  while (await inCloud(file.path)) {
    if (stopping) throw new Stopped()
    const now = Date.now()
    if (now - started > limit) throw new Error(`iCloud did not deliver it within ${duration(limit)}`)
    if (now - asked > 3 * 60_000) { requestDownload(file.path); asked = now }
    if (now - told > 60_000) { log(`  … still downloading ${file.rel} from iCloud (${duration(now - started)})`); told = now }
    await sleep(2000)
  }
  return Date.now() - started
}

// Free space on the Mac's disk the way macOS counts it for a download: plain free space plus
// "purgeable" space, mostly iCloud's own cache, which macOS empties by itself when space is needed.
// Downloads and evictions keep moving space into that cache, so plain free space alone falls
// steadily and would stall the copy while the disk is in fact far from full.
const SPACE_HELPER_SOURCE = `import Foundation
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let values = try url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
print(values.volumeAvailableCapacityForImportantUsage ?? 0)
`
let spaceHelper = null
async function macFreeBytes() {
  const plain = freeBytes(homedir())
  if (spaceHelper === false) return plain
  try {
    if (!spaceHelper) {
      const source = join(STATE, 'mac-free-space.swift'), binary = join(STATE, 'mac-free-space')
      if (!existsSync(binary)) {
        writeFileSync(source, SPACE_HELPER_SOURCE)
        await run('/usr/bin/swiftc', ['-O', source, '-o', binary], { timeout: 180_000 })
      }
      spaceHelper = binary
    }
    const { stdout } = await run(spaceHelper, [homedir()], { timeout: 30_000 })
    const usable = Number(stdout.trim())
    return Number.isFinite(usable) && usable > plain ? usable : plain
  } catch (error) {
    spaceHelper = false
    log(`  (couldn't count the Mac's purgeable space, so only plain free space counts: ${error.stderr?.trim() || error.message})`)
    return plain
  }
}

async function waitForLocalSpace(file) {
  const started = Date.now()
  const need = file.size + RESERVE
  // Plain free space is enough most of the time; ask macOS about purgeable space only when it is short.
  while (freeBytes(homedir()) < need && (await macFreeBytes()) < need) {
    if (stopping) throw new Stopped()
    if (Date.now() - started > 30 * 60_000) throw new Error(`The Mac's disk has less than ${gb(need)} free to download it into`)
    if (Date.now() - started < 3000) log(`  waiting for space on the Mac's disk before downloading ${file.rel} (${gb(await macFreeBytes())} free)`)
    await sleep(15_000)
  }
}

// ---- Stopping --------------------------------------------------------------------

let stopping = false
const abort = new AbortController()
const sleep = ms => new Promise(done => {
  if (abort.signal.aborted) return done()
  const wake = () => { clearTimeout(timer); done() }
  const timer = setTimeout(() => { abort.signal.removeEventListener('abort', wake); done() }, ms)
  abort.signal.addEventListener('abort', wake, { once: true })
})
let lockHeld = false
function cleanUp() {
  for (const helper of helpers) helper.kill()
  if (lockHeld) try { rmSync(join(STATE, 'lock')) } catch { /* already gone */ }
}
process.on('exit', cleanUp)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (stopping || command !== 'copy') { cleanUp(); process.exit(130) }
    stopping = true
    log('\nStopping: removing the unfinished copy. Run the same command again to carry on. (Press Ctrl-C again to quit at once.)')
    abort.abort()
  })
}

function takeLock() {
  mkdirSync(STATE, { recursive: true })
  const lock = join(STATE, 'lock')
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'))
    let alive = false
    try { process.kill(pid, 0); alive = true } catch { /* not running */ }
    if (alive && pid !== process.pid) fail(`Another copy is already running (process ${pid}).`)
  }
  writeFileSync(lock, String(process.pid))
  lockHeld = true
}

// ---- Plan ------------------------------------------------------------------------

async function plan() {
  const scanned = await scanTree(FROM)
  const { skipped } = scanned
  const files = options.only.length ? scanned.files.filter(file => options.only.some(text => file.rel.toLowerCase().includes(text))) : scanned.files
  const pending = [], done = []
  for (const file of files) (needsCopy(file, await statOrNull(join(TO, file.rel))) ? pending : done).push(file)
  const priority = file => (options.first.some(text => file.rel.toLowerCase().includes(text)) ? 0 : 1)
  // Files already on the Mac go first: they copy in seconds, while the rest wait on iCloud.
  pending.sort((a, b) => priority(a) - priority(b) || Number(a.cloud) - Number(b.cloud) || a.rel.localeCompare(b.rel))
  return { files, pending, done, skipped }
}
const sum = files => files.reduce((total, file) => total + file.size, 0)

function describe({ files, pending, done, skipped }) {
  const cloud = pending.filter(file => file.cloud)
  log(`Source:      ${FROM}`)
  log(`Destination: ${TO}`)
  log(`${files.length} files, ${gb(sum(files))}. Copied: ${done.length} (${gb(sum(done))}). Left: ${pending.length} (${gb(sum(pending))}), of which ${cloud.length} (${gb(sum(cloud))}) must come down from iCloud.`)
  for (const item of skipped.slice(0, 10)) log(`  left out: ${relative(FROM, item.path)} (${item.reason})`)
  if (skipped.length > 10) log(`  … and ${skipped.length - 10} more left out`)
}

// ---- Copy ------------------------------------------------------------------------

async function copy() {
  checkSource()
  checkDestination()
  takeLock()
  logFile = join(STATE, 'copy.log')
  spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => undefined).unref()
  log(`\n=== Copy started ${stamp()} ===`)
  const removed = await removePartials(TO)
  if (removed) log(`Removed ${removed} unfinished file(s) from an earlier run.`)
  const state = await plan()
  describe(state)
  if (freeBytes(TO) < sum(state.pending) + GB) log(`WARNING: ${TO} has only ${gb(freeBytes(TO))} free, less than what is left to copy.`)
  if (!state.pending.length) { log('Everything is copied.'); return 0 }

  const total = sum(state.pending)
  const queue = state.pending.map(file => ({ file, attempts: 0, notBefore: 0, error: null }))
  const failed = []
  const started = Date.now()
  let copiedBytes = 0, copiedFiles = 0, inFlight = 0, failuresInRow = 0, pausedUntil = 0, fatal = null
  // Files already on the Mac copy at disk speed; the rest wait on the internet line. Time left is
  // judged from iCloud files alone, so the fast local ones at the start don't skew it.
  let cloudLeft = sum(state.pending.filter(file => file.cloud)), cloudBytes = 0, cloudStarted = 0

  const attempt = async item => {
    const { file } = item
    checkDestination()
    const fresh = statSync(file.path)
    const source = { ...file, size: fresh.size, mtimeMs: fresh.mtimeMs }
    const destination = join(TO, file.rel)
    if (!needsCopy(source, await statOrNull(destination))) return
    if (freeBytes(TO) < source.size + GB) throw new Fatal(`${TO} is full (${gb(freeBytes(TO))} free).`)
    const wasInCloud = await inCloud(file.path)
    let waited = 0
    if (wasInCloud) {
      await waitForLocalSpace(source)
      cloudStarted ||= Date.now()
      requestDownload(file.path)
      waited = await waitForDownload(source)
    }
    const copyStart = Date.now()
    const { sha256 } = await copyVerified(file.path, destination, { expectedSize: source.size, mtimeMs: source.mtimeMs, signal: abort.signal })
    appendFileSync(join(STATE, 'copied.jsonl'), JSON.stringify({ rel: file.rel, size: source.size, mtimeMs: source.mtimeMs, sha256, copiedAt: new Date().toISOString() }) + '\n')
    if (wasInCloud && !options.keepLocal) await evict(file.path)
    copiedBytes += source.size; copiedFiles++
    if (file.cloud) cloudLeft -= file.size
    if (wasInCloud) cloudBytes += source.size
    // Speed and time left mean little until a few minutes or a good share of the downloads are behind.
    const cloudElapsed = cloudStarted ? Date.now() - cloudStarted : 0
    const rate = cloudElapsed ? cloudBytes / (cloudElapsed / 1000) : 0
    const pace = rate && (cloudElapsed > 10 * 60_000 || cloudBytes > cloudLeft / 20) ? ` · iCloud ${(rate * 8 / 1e6).toFixed(0)} Mbit/s · about ${duration((cloudLeft / rate) * 1000)} left` : ''
    log(`[${copiedFiles}/${state.pending.length}] ${gb(copiedBytes)} of ${gb(total)}${pace} · ${file.rel}${wasInCloud ? ` (iCloud ${duration(waited)}, copy ${duration(Date.now() - copyStart)})` : ''}`)
  }

  const worker = async () => {
    while (!stopping && !fatal) {
      const now = Date.now()
      const index = now < pausedUntil ? -1 : queue.findIndex(item => item.notBefore <= now)
      if (index < 0) { if (!queue.length && !inFlight) return; await sleep(2000); continue }
      const [item] = queue.splice(index, 1)
      inFlight++
      try {
        await attempt(item)
        failuresInRow = 0
      } catch (error) {
        if (error instanceof Fatal) { fatal = error; break }
        if (stopping || error instanceof Stopped || error.name === 'AbortError') break
        item.attempts++; item.error = error.message
        failuresInRow++
        if (item.attempts < 3) {
          const wait = [0, 60_000, 5 * 60_000][item.attempts]
          item.notBefore = Date.now() + wait
          queue.push(item)
          log(`  ! ${item.file.rel}: ${error.message}. Trying again ${wait ? `in ${duration(wait)}` : 'later'}.`)
        } else {
          failed.push(item)
          log(`  ✗ ${item.file.rel}: ${error.message}. Gave up for this run.`)
        }
        if (failuresInRow >= 5) {
          pausedUntil = Date.now() + 10 * 60_000; failuresInRow = 0
          log('  Several files failed in a row: pausing 10 minutes. Check the internet connection and iCloud (System Settings → Apple Account → iCloud).')
        }
      } finally { inFlight-- }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))

  const summary = { finishedAt: new Date().toISOString(), copiedFiles, copiedBytes, stopped: stopping, fatal: fatal?.message ?? null, failed: failed.map(item => ({ rel: item.file.rel, error: item.error })), notReached: queue.map(item => item.file.rel) }
  writeFileSync(join(STATE, 'last-run.json'), JSON.stringify(summary, null, 2))
  log(`\nCopied ${copiedFiles} file(s), ${gb(copiedBytes)}, in ${duration(Date.now() - started)}.`)
  if (fatal) log(`Stopped: ${fatal.message}`)
  if (failed.length) { log(`${failed.length} file(s) failed (listed in ${join(STATE, 'last-run.json')}):`); for (const item of failed.slice(0, 20)) log(`  ${item.file.rel}: ${item.error}`) }
  if (stopping || fatal || failed.length || queue.length) { log('Run the same command again to carry on where this left off.'); return 1 }
  log('Everything is copied. Next: quit Rolla, then run the same command with "repoint" instead of "copy".')
  return 0
}

// ---- Status ----------------------------------------------------------------------

async function status() {
  checkSource()
  const state = await plan()
  describe(state)
  try { const last = JSON.parse(readFileSync(join(STATE, 'last-run.json'), 'utf8')); log(`Last run finished ${last.finishedAt}: ${last.copiedFiles} copied, ${last.failed.length} failed.`) } catch { /* no run yet */ }
  return 0
}

// ---- Repoint ---------------------------------------------------------------------

async function repoint() {
  if (!existsSync(DB)) fail(`No Rolla database at ${DB}.`)
  if (!options.dryRun) {
    let users = ''
    try { users = (await run('/usr/sbin/lsof', ['-t', '--', DB])).stdout.trim() } catch { /* lsof exits 1 when nothing has the file open */ }
    if (users) fail(`Rolla is using its database (process ${users.split('\n').join(', ')}). Quit Rolla and run this again.`)
  }
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(DB, { readOnly: Boolean(options.dryRun) })
  if (!options.dryRun) {
    // Next to the database, not in either library folder: one of them is the cloud copy.
    const backups = join(dirname(DB), 'backups')
    mkdirSync(backups, { recursive: true })
    const backup = join(backups, `library-before-repoint-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`)
    db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`)
    console.log(`Backed up the database to ${backup}`)
  }
  // A path moves only when its copy is in place: a folder that exists, or a file with the original's size.
  const ready = (oldPath, newPath, kind) => {
    const copy = statOrNullSync(newPath)
    if (!copy) return false
    if (kind === 'folder') return copy.isDirectory()
    const original = statOrNullSync(oldPath)
    return copy.isFile() && (!original || original.size === copy.size)
  }
  const counts = repointPaths(db, FROM, TO, { ready, dryRun: options.dryRun })
  db.close()
  if (!counts.length) { console.log(`No stored paths are under ${FROM}.`); return 0 }
  for (const count of counts) console.log(`${`${count.table}.${count.column}`.padEnd(34)} ${options.dryRun ? 'would move' : 'moved'} ${String(count.moved).padStart(5)}   still at the original ${String(count.waiting).padStart(5)}`)
  const waiting = counts.reduce((total, count) => total + count.waiting, 0)
  console.log(waiting ? `\n${waiting} path(s) still point at ${FROM} because their copy isn't there yet. Run repoint again after copying more.` : `\nRolla now uses ${TO} for everything that was under ${FROM}.`)
  if (!options.dryRun) console.log(`To undo: run repoint with --from "${TO}" --to "${FROM}".`)
  return 0
}
function statOrNullSync(path) { try { return statSync(path) } catch { return null } }

// ---- Main ------------------------------------------------------------------------

try {
  const code = await ({ copy, status, repoint })[command]()
  process.exitCode = code
} catch (error) {
  if (error instanceof Fatal) { log(`\n${error.message}`); process.exitCode = 1 }
  else { log(`\nUnexpected error: ${error.stack ?? error}`); process.exitCode = 1 }
}
