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
import { join } from 'node:path'
import { ROOT, electronBinary } from './lib/common.mjs'

const electron = electronBinary()
if (!electron) {
  console.error('Electron is not installed. Run `npm ci` first.')
  process.exit(1)
}

const child = spawn(electron, [join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), ...process.argv.slice(2)], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
