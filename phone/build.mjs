// Bundles the phone page (src/app.ts, and the protocol it shares with the Mac app) into public/app.js.
// wrangler runs this before `wrangler dev` and `wrangler deploy` (see wrangler.toml).
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
await build({
  entryPoints: [join(here, 'src/app.ts')],
  outfile: join(here, 'public/app.js'),
  bundle: true,
  format: 'esm',
  target: ['safari16', 'chrome110'],
  sourcemap: 'linked',
  minify: process.env.NODE_ENV === 'production',
  logLevel: 'info',
})
