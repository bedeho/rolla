// Bundles the phone page (src/web.ts, and the protocol it shares with Rolla itself) into public/app.js.
// wrangler runs this before `wrangler dev` and `wrangler deploy` (see wrangler.toml).
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
await build({
  entryPoints: [join(here, 'src/web.ts')],
  outfile: join(here, 'public/app.js'),
  bundle: true,
  format: 'esm',
  target: ['safari16', 'chrome110'],
  define: { ROLLA_VERSION: JSON.stringify(JSON.parse(readFileSync(join(here, '../package.json'), 'utf8')).version) },
  sourcemap: 'linked',
  minify: process.env.NODE_ENV === 'production',
  logLevel: 'info',
})
