#!/usr/bin/env node
// Takes a picture of the whole screen with Rolla open on it, to see the window as the system draws
// it: title bar, window buttons and all, which the page's own screenshots leave out. CI runs it on
// Windows and on Linux under a GNOME window manager, and keeps the pictures with the run.
//
//   npm run build && node scripts/screenshot-window.mjs window.png
//
// Runs the built app from source with a throwaway data folder, waits for it to settle, and uses
// the system's own tool: PowerShell on Windows, ImageMagick's `import` on Linux (X11) and
// `screencapture` on macOS.
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fail, ok } from './lib/common.mjs'
import disclaimer from './lib/disclaimer.cjs'

const output = process.argv[2] && resolve(process.argv[2])
if (!output) { fail('Pass the path of the PNG to write.'); process.exit(1) }
const waitMs = Number(process.env.SCREENSHOT_WAIT_MS || 15_000)

const electron = createRequire(import.meta.url)('electron')
const data = mkdtempSync(join(tmpdir(), 'rolla-screenshot-'))
const env = { ...process.env, ROLLA_USER_DATA_DIR: data, ROLLA_DISABLE_UPDATES: '1' }
disclaimer.agreeToDisclaimer(data)
delete env.ELECTRON_RENDERER_URL
delete env.ROLLA_HIDE_WINDOW // The picture is of the screen.
const app = spawn(electron, ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { env, stdio: 'inherit' })
let exited = false
app.on('exit', () => { exited = true })
await new Promise(r => setTimeout(r, waitMs))

const capture = {
  win32: ['powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $p = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($p); $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $p.Size); $p.Save('${output.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`]],
  linux: ['import', ['-window', 'root', output]],
  darwin: ['screencapture', ['-x', output]]
}[process.platform]
const exitedEarly = exited
const result = exitedEarly ? null : spawnSync(capture[0], capture[1], { encoding: 'utf8' })
app.kill()
await new Promise(r => setTimeout(r, 1000))
rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
if (exitedEarly) { fail('Rolla exited before the picture was taken.'); process.exit(1) }
if (result.status !== 0 || !existsSync(output)) { fail(`Could not take the picture: ${result.error?.message || result.stderr}`); process.exit(1) }
ok(`Wrote ${output}`)
