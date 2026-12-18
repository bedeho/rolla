#!/usr/bin/env node
// Compiles the store catalogue the app ships: resources/catalog/store-catalog.sqlite.
//
//   npm run catalog                    download the stores and write the catalogue
//   npm run catalog -- --out <file>    write it somewhere else
//   npm run catalog -- --force         replace it even if a store now lists far fewer products
//   npm run catalog -- --publish       then upload it to the Rolla server, for apps already installed
//                                      (needs ROLLA_CREDITS_URL and ROLLA_CATALOG_TOKEN)
//   npm run catalog -- --publish-only  upload the catalogue already compiled
//
// The work is in src/main/store-catalog-build.ts. It runs on Electron's Node, like the tests
// (scripts/test.mjs), because better-sqlite3 is compiled for Electron, and through vite-node
// (which Vitest brings) so it can use the app's TypeScript directly.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { ROOT, electronBinary } from './lib/common.mjs'

const electron = electronBinary()
if (!electron) {
  console.error('Electron is not installed. Run `npm ci` first.')
  process.exit(1)
}

const child = spawn(electron, [join(ROOT, 'node_modules', 'vite-node', 'vite-node.mjs'), join(ROOT, 'scripts', 'catalog-entry.ts'), '--', ...process.argv.slice(2)], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
