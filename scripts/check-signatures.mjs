#!/usr/bin/env node
// Checks that the installers pass the check each system makes before it opens a download, so
// nobody installing Rolla is told it might be malware. CI installs the builds from the command
// line, which skips that check, so without this an unsigned release passes every other test.
//
//   node scripts/check-signatures.mjs [--report] <file>...
//   node scripts/check-signatures.mjs --notes <list of problems>   prints a warning for a release's notes
//
//   .dmg  Gatekeeper must accept it as notarized (spctl), with the ticket stapled to it, so it
//         also opens offline, and the same for the Rolla.app inside. An app that isn't is refused
//         with "Apple could not verify…" the first time it is opened.
//   .app  The same for an app or a .pkg on its own.
//   .pkg
//   .zip  The app inside is checked: it is what the auto-updater installs.
//   .exe  Windows must find a valid Authenticode signature. An unsigned installer gets SmartScreen's
//         "Windows protected your PC". SmartScreen can warn about a signed one too, until enough people
//         have downloaded it, and names its publisher then (docs/DEVELOPMENT.md, Releasing).
//   a folder, on Windows (dist/win-unpacked)
//         Every program and library in it must have a valid signature: Smart App Control judges each
//         file a program loads, not only the .exe.
//
// Linux has no such check: an AppImage or .deb opens the same signed or not, so there's nothing
// to run there. Each file that fails is listed and the script exits 1. With --report it lists them
// as warnings and exits 0 (.github/workflows/release.yml uses that for dry runs, which are never
// signed, and for releases when a repository variable is "true": ROLLA_ALLOW_UNSIGNED for Windows,
// ROLLA_ALLOW_UNSIGNED_MAC for the Mac).
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fail, ok, warn } from './lib/common.mjs'

/**
 * What Gatekeeper said (`spctl --assess -vv`, its exit status and combined output), as a problem,
 * or null when it accepts the file as notarized. "accepted" alone is not enough: on a computer
 * with Gatekeeper switched off spctl accepts everything, with "override=security disabled".
 */
export function gatekeeperProblem(status, output) {
  const source = /^source=(.*)$/m.exec(output)?.[1]?.trim()
  if (status === 0 && source === 'Notarized Developer ID') return null
  if (source === 'no usable signature' || /Signature=adhoc|not signed at all/.test(output)) return 'it is not signed with a Developer ID, so macOS says it can\'t verify it is free of malware'
  if (source === 'Unnotarized Developer ID') return 'it is signed but not notarized, so macOS says it can\'t verify it is free of malware'
  if (/override=security disabled/.test(output)) return 'Gatekeeper is switched off on this computer and accepts anything; it did not say the file is notarized'
  return `Gatekeeper refused it (${output.trim().split('\n').slice(1).join(', ') || `exit status ${status}`})`
}

/** Get-AuthenticodeSignature's status (and signer) as a problem, or null when it is valid. */
export function authenticodeProblem(status, signer) {
  if (status === 'Valid') return null
  if (status === 'NotSigned') return 'it is not signed, so Windows SmartScreen warns that it "protected your PC"'
  return `its signature is not valid (${status}${signer ? `, signed by ${signer}` : ''})`
}

const run = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  return { status: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

function macProblems(path, type) {
  const problems = []
  // A disk image's own signature is assessed as a document to open.
  const assessment = run('spctl', ['--assess', '--type', type, ...(type === 'open' ? ['--context', 'context:primary-signature'] : []), '-vv', path])
  // spctl says only "rejected" for an ad-hoc signed app; codesign says why.
  const signature = type === 'execute' && !/^source=/m.test(assessment.output) ? run('codesign', ['-dv', path]).output : ''
  const problem = gatekeeperProblem(assessment.status, `${assessment.output}${signature}`)
  if (problem) return [problem]
  // Gatekeeper asks Apple online when the ticket isn't stapled; offline, it refuses the file.
  if (run('xcrun', ['stapler', 'validate', path]).status !== 0) problems.push('its notarization ticket is not stapled to it, so it only opens when the computer is online')
  return problems
}

function windowsProblems(path) {
  const script = '$s = Get-AuthenticodeSignature -LiteralPath $env:ROLLA_SIGNED_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"'
  const [status, signer] = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, ROLLA_SIGNED_FILE: path } }).trim().split('|')
  const problem = authenticodeProblem(status, signer)
  return problem ? [problem] : []
}

/** The programs in a folder whose signature is not valid, as one problem. */
function windowsFolderProblems(folder) {
  // Every Windows program and library starts with MZ. By its name a .node file could be one for macOS.
  const script = `Get-ChildItem -LiteralPath $env:ROLLA_SIGNED_FOLDER -Recurse -File | Where-Object {
    $file = [IO.File]::OpenRead($_.FullName); $start = "$($file.ReadByte()) $($file.ReadByte())"; $file.Close(); $start -eq '77 90'
  } | ForEach-Object { "$((Get-AuthenticodeSignature -LiteralPath $_.FullName).Status)|$($_.Name)" }`
  const files = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, ROLLA_SIGNED_FOLDER: folder } }).trim().split(/\r?\n/)
  return folderProblems(files.map(line => { const [status, name] = line.split('|'); return { status, name } }))
}

/** What to say about a folder's programs, given each one's name and Get-AuthenticodeSignature status. */
export function folderProblems(files) {
  if (!files.some(file => file.name)) return ['it holds no programs']
  const bad = files.filter(file => file.status !== 'Valid')
  return bad.length ? [`${bad.length} of its ${files.length} programs have no valid signature, so Smart App Control can block them (${bad.slice(0, 5).map(file => file.name).join(', ')}${bad.length > 5 ? ', …' : ''})`] : []
}

/** The problems with one file or folder; none means the system opens it without a warning. */
export function problemsWith(path) {
  if (process.platform === 'win32' && statSync(path).isDirectory()) return windowsFolderProblems(path)
  if (path.endsWith('.pkg')) return macProblems(path, 'install')
  if (path.endsWith('.app')) return macProblems(path, 'execute')
  if (path.endsWith('.exe')) return windowsProblems(path)
  if (path.endsWith('.dmg')) {
    const mountPoint = mkdtempSync(join(tmpdir(), 'rolla-signatures-'))
    const attached = run('hdiutil', ['attach', path, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mountPoint])
    if (attached.status !== 0) { rmSync(mountPoint, { recursive: true, force: true }); return [`it could not be opened: ${attached.output.trim()}`] }
    try {
      const app = readdirSync(mountPoint).find(name => name.endsWith('.app'))
      const inside = app ? macProblems(join(mountPoint, app), 'execute').map(problem => `the app inside: ${problem}`) : ['it holds no .app']
      return [...macProblems(path, 'open'), ...inside]
    } finally {
      // Only an empty folder is removed: if the image would not detach, its files are left alone.
      run('hdiutil', ['detach', mountPoint, '-force'])
      try { rmdirSync(mountPoint) } catch { /* still attached */ }
    }
  }
  if (path.endsWith('.zip')) {
    const dir = mkdtempSync(join(tmpdir(), 'rolla-signatures-'))
    try {
      // ditto keeps the app's signature intact (extended attributes and symlinks), as the updater does.
      execFileSync('ditto', ['-x', '-k', path, dir])
      const app = readdirSync(dir).find(name => name.endsWith('.app'))
      return app ? macProblems(join(dir, app), 'execute').map(problem => `the app inside: ${problem}`) : ['it holds no .app']
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }
  throw new Error(`Don't know how to check ${path}: give a .dmg, .pkg, .app, .zip or .exe.`)
}

/** What a release's notes say about its unsigned installers, from the problems found (one a line); empty when none. */
export function unsignedNotes(found) {
  const problems = found.split('\n').map(line => line.trim()).filter(Boolean)
  if (!problems.length) return ''
  const lines = ['[!WARNING]', 'These are not signed:', ...problems.map(problem => `- ${problem}`)]
  if (problems.some(problem => problem.includes('.exe: '))) lines.push('', '**Windows** warns before it opens the installer: click **More info**, then **Run anyway**.')
  if (problems.some(problem => /\.(dmg|zip): /.test(problem))) lines.push('', '**macOS** refuses to open the app the first time: open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. It says when there is a new version, which you then download yourself.')
  return lines.map(line => `> ${line}`.trimEnd()).join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href && process.argv[2] === '--notes') {
  const list = process.argv[3]
  console.log(list && existsSync(list) ? unsignedNotes(readFileSync(list, 'utf8')) : '')
} else if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2)
  const report = args.includes('--report')
  const files = args.filter(arg => arg !== '--report')
  if (!files.length) { console.error('Usage: node scripts/check-signatures.mjs [--report] <file>...'); process.exit(1) }
  const github = Boolean(process.env.GITHUB_ACTIONS)
  let failed = false
  for (const file of files) {
    const problems = problemsWith(file)
    if (!problems.length) { ok(process.platform === 'win32' ? `${basename(file)} is signed, and the signature is valid` : `${basename(file)} opens without a warning`); continue }
    failed = true
    for (const problem of problems) {
      const text = `${basename(file)}: ${problem}.`
      if (github) console.log(`::${report ? 'warning' : 'error'}::${text}`)
      else (report ? warn : fail)(text)
    }
  }
  process.exit(failed && !report ? 1 : 0)
}
