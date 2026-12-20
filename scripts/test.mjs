#!/usr/bin/env node
// Runs Vitest on Electron's bundled Node runtime instead of the system Node.
//
// better-sqlite3 is a native module compiled for Electron's ABI (see `npm run rebuild`).
// Running the tests under Electron means they load the same binary as the app, so we
// never have to rebuild it for plain Node and back again. That old dance left the app
// unable to start whenever a test run was interrupted.
//
//   npm test                 single run   (node scripts/test.mjs run)
//   npm run test:watch       watch mode   (node scripts/test.mjs --watch)
//   npm test -- tests/quiz   extra arguments are passed to Vitest
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT, electronBinary } from './lib/common.mjs'

const electron = electronBinary()
if (!electron) {
  console.error('Electron is not installed. Run `npm ci` first.')
  process.exit(1)
}

// A single run also writes Vitest's JSON report, and the run passes only if the report says so. On
// Windows, Electron running as Node can lose the end of Vitest's output and its exit code, which
// once let failing tests pass in CI; the failures are listed again from the report.
const args = process.argv.slice(2)
const reportDir = args[0] === 'run' ? mkdtempSync(join(tmpdir(), 'rolla-test-report-')) : null
const report = reportDir && join(reportDir, 'report.json')
if (report) args.push('--reporter=default', '--reporter=json', `--outputFile.json=${report}`)

const child = spawn(electron, [join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), ...args], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => {
  let status = signal ? 1 : (code ?? 1)
  if (report) {
    status = Math.max(status, checkReport(report))
    rmSync(reportDir, { recursive: true, force: true })
  }
  process.exit(status)
})

function checkReport(path) {
  let results
  try { results = JSON.parse(readFileSync(path, 'utf8')) } catch {
    console.error('\nVitest did not finish writing its report, so the run is treated as failed.')
    return 1
  }
  const failures = []
  for (const file of results.testResults ?? []) {
    const name = file.name.slice(ROOT.length + 1)
    if (file.status === 'failed' && !file.assertionResults?.some(test => test.status === 'failed')) failures.push(`${name}: ${file.message || 'the file failed to run'}`)
    for (const test of file.assertionResults ?? []) if (test.status === 'failed') failures.push(`${name} > ${test.fullName}: ${(test.failureMessages ?? []).join('\n').split('\n').slice(0, 6).join('\n    ')}`)
  }
  if (results.success && !failures.length) return 0
  console.error(`\n${failures.length || 'Some'} test(s) failed, from Vitest's report:\n${failures.map(line => `  ${line}`).join('\n')}`)
  return 1
}
