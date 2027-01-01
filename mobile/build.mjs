#!/usr/bin/env node
// Builds what goes inside the app into www/: the phone client with this app's entry (src/main.ts) and
// its styles (assets/). Also makes the sample library (build-demo.mjs), and draws the iPhone's
// app icon from the brand artwork if it is missing. `npm run sync` then copies www/ into the iOS and Android projects.
//
// ROLLA_PHONE_URL: the phone server a typed code is for (phone-server.mjs). Without it, the app only scans codes.
// ROLLA_CREDITS_URL: the credits server, which passes on reports of quiz questions. Without it, there is no Report button.
// ROLLA_SKIP_ICON: leaves the iPhone icon alone. Drawing it opens Electron, which needs a display.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { electronBinary, ffmpegBinary, ROOT } from '../scripts/lib/common.mjs'
import { buildDemo } from './build-demo.mjs'
import { creditsServer, NO_CREDITS_SERVER, NO_PHONE_SERVER, phoneServer } from './phone-server.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const www = join(here, 'www')
const assets = join(here, 'assets')
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
const server = phoneServer()
const credits = creditsServer()
const ffmpeg = process.env.ROLLA_FFMPEG || ffmpegBinary()
if (!ffmpeg) throw new Error('ffmpeg is missing. Run `npm ci` in the repository first.')

// Nothing from an earlier build may end up in the app.
rmSync(www, { recursive: true, force: true })
mkdirSync(www, { recursive: true })
for (const file of ['app.css', 'chevron.svg']) cpSync(join(assets, file), join(www, file))
cpSync(join(ROOT, 'phone/public/icon.svg'), join(www, 'icon.svg'))
for (const pattern of ['chain', 'mat']) cpSync(join(ROOT, `resources/brand/rolla-pattern-${pattern}-dark.svg`), join(www, `pattern-${pattern}.svg`))
writeFileSync(join(www, 'index.html'), `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self' ws: wss: http: https:; object-src 'none'; base-uri 'none'; form-action 'none'" />
  <link rel="stylesheet" href="app.css" />
  <title>Rolla</title>
</head>
<body>
  <div id="app"><div class="status" id="starting"><img class="status-mark" src="icon.svg" alt="Rolla" /></div></div>
  <script type="module" src="app.js"></script>
</body>
</html>
`)
await build({
  entryPoints: [join(here, 'src/main.ts')],
  outfile: join(www, 'app.js'),
  bundle: true,
  format: 'esm',
  target: ['safari17', 'chrome110'],
  define: { ROLLA_VERSION: JSON.stringify(version), ROLLA_PHONE_URL: JSON.stringify(server), ROLLA_CREDITS_URL: JSON.stringify(credits) },
  minify: process.env.NODE_ENV === 'production',
  logLevel: 'info',
})

// Made apart, since www/ starts empty every time and the videos take a while.
const demo = join(here, 'demo-built')
await buildDemo(demo, ffmpeg)
cpSync(demo, join(www, 'demo'), { recursive: true })

const icon = join(here, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')
if (!process.env.ROLLA_SKIP_ICON && !existsSync(icon)) {
  const work = mkdtempSync(join(tmpdir(), 'rolla-mobile-icon-'))
  try {
    const drawn = join(work, 'icon.png')
    execFileSync(electronBinary(), [join(ROOT, 'scripts/brand-render.cjs'), join(ROOT, 'resources/brand/rolla-discord-icon.svg'), drawn, '1024'], { stdio: 'inherit', timeout: 120_000, env: { ...process.env, ROLLA_RENDER_PROFILE: mkdtempSync(join(work, 'profile-')) } })
    // The App Store turns down icons with transparency.
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', drawn, '-pix_fmt', 'rgb24', icon])
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }) }
}
console.log(`Built the app's interface ${version}${server ? `, which looks typed codes up at ${server}` : ''}`)
if (!server) console.warn(NO_PHONE_SERVER)
if (!credits) console.warn(NO_CREDITS_SERVER)
