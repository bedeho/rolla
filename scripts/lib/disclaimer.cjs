// For scripts that start Rolla with a throwaway data folder (smoke-app.mjs, update-test.mjs,
// screenshot-window.mjs): record the disclaimer as agreed to, as the first-run notice does
// (src/renderer/src/legal.tsx), and a no to sharing which days Rolla is opened
// (src/renderer/src/sharing-question.tsx), so the app opens straight away. scripts/smoke.cjs agrees through
// the notice itself instead, which tests it.
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

/** DISCLAIMER_VERSION in src/shared/legal.ts. */
function disclaimerVersion() {
  const source = readFileSync(resolve(__dirname, '..', '..', 'src', 'shared', 'legal.ts'), 'utf8')
  const match = source.match(/export const DISCLAIMER_VERSION = (\d+)/)
  if (!match) throw new Error('No DISCLAIMER_VERSION in src/shared/legal.ts.')
  return Number(match[1])
}

function agreeToDisclaimer(dataDir) {
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ disclaimer: { version: disclaimerVersion(), acceptedAt: new Date().toISOString() }, sharing: { share: false } }))
}

module.exports = { agreeToDisclaimer, disclaimerVersion }
