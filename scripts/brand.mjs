#!/usr/bin/env node
// Generates Rolla's brand assets from code, so they can be regenerated exactly.
//
//   npm run brand
//
// Writes resources/brand/*.svg (logomark, wordmark, lockups, app icon artwork, patterns), the website's
// copies of the patterns it uses in site/assets/brand/, and the
// app icons resources/icon.png, resources/icon.icns (macOS), resources/icon.ico (Windows) and
// resources/icons/<size>x<size>.png (Linux), the window of the macOS .dmg,
// resources/dmg/background.png and background@2x.png, and the Microsoft Store package's icons in
// resources/appx/. The PNGs are rendered with Electron, the icns
// is packed with macOS iconutil.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHAIN_TILE, chainTile, matTile, routesLit, routesTile } from './brand-patterns.mjs'
import { ROOT, electronBinary } from './lib/common.mjs'

export const COLORS = {
  ink: '#111512', // app background
  mat: '#161c15', // raised surface
  moss: '#71816d',
  sage: '#93a37f',
  lime: '#d6ff62', // signature accent
  deepLime: '#4f7d12', // lime for light backgrounds
  bone: '#eff1ed' // text on dark
}

// The logomark: two partners locked into one roll. Each arm is a spiral whose radius
// tightens from 35 to 12 over 250 degrees; the second arm is the first turned 180 degrees.
const ARM = { r0: 35, r1: 12, sweep: 250, start: 200, stroke: 13 }
const round = n => Math.round(n * 100) / 100
function arm(offset) {
  const points = []
  for (let i = 0; i <= 96; i++) {
    const t = i / 96; const r = ARM.r0 + (ARM.r1 - ARM.r0) * t; const a = ((ARM.start + offset + ARM.sweep * t) * Math.PI) / 180
    points.push([r * Math.cos(a), r * Math.sin(a)])
  }
  return points
}
const arms = [arm(0), arm(-180)]
// Centre the mark on its visual bounding box (stroke included) inside a 100x100 box.
const all = arms.flat(); const pad = ARM.stroke / 2
const box = { x0: Math.min(...all.map(p => p[0])) - pad, x1: Math.max(...all.map(p => p[0])) + pad, y0: Math.min(...all.map(p => p[1])) - pad, y1: Math.max(...all.map(p => p[1])) + pad }
const scale = 92 / Math.max(box.x1 - box.x0, box.y1 - box.y0)
const toBox = ([x, y]) => [round(50 + (x - (box.x0 + box.x1) / 2) * scale), round(50 + (y - (box.y0 + box.y1) / 2) * scale)]
const armPath = points => 'M' + points.map(toBox).map(p => p.join(' ')).join('L')
const STROKE = round(ARM.stroke * scale)

// The patterns' lines: one step off the ground they are for, so they never compete with text.
const PATTERN_LINES = { dark: '#1f2820', light: '#dbe2d5', moss: '#657561', lime: '#c3ec4c' }
const chain = color => chainTile({ lead: arms[0], partner: arms[1], stroke: ARM.stroke }, color)
/** The patterns the website uses. It is published from site/ alone, so it needs its own copies. */
const SITE_PATTERNS = ['rolla-pattern-chain-dark.svg', 'rolla-pattern-mat-dark.svg', 'rolla-pattern-routes-dark.svg']

/** The logomark's paths for a 100x100 box: `lead` is the lime arm, `partner` the bone arm. */
export function markBody(lead = COLORS.lime, partner = COLORS.bone) {
  return `<g fill="none" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"><path stroke="${lead}" d="${armPath(arms[0])}"/><path stroke="${partner}" d="${armPath(arms[1])}"/></g>`
}

// The wordmark is drawn, not typeset: geometric strokes with the same round caps as the mark.
// Box: x 0..166, x-height 44..76 (stroke centres), ascenders to 22. Stroke 9.
function wordBody(color, accent = color) {
  return `<g fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 45V76"/><path d="M8 62A18 18 0 0 1 26 44H29"/><circle cx="56" cy="60" r="16"/><path d="M92 22V76"/><path d="M110 22V76" stroke="${accent}"/><circle cx="142" cy="60" r="16"/><path d="M158 45V76"/></g>`
}

const svg = (viewBox, body, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`
const WORD_BOX = '0 13 166 72'
const lockup = (lead, partner, text) => svg('0 0 300 100', `${markBody(lead, partner)}<g transform="translate(118 4) scale(1.05)">${wordBody(text)}</g>`, 'Rolla')

/**
 * The watermark behind a chart: the lockup in one colour, small and far apart, every other row shifted
 * by half a tile, so that whatever part of a chart is cropped out has one in it. It is one quiet step
 * off the ground it is for, and nothing in a chart is drawn in that colour.
 */
const WATERMARK = { width: 340, height: 192, logo: 100 }
const WATERMARK_COLORS = { dark: '#273129', chart: '#d3dcce', light: '#f4f6f2' }
function watermark(color) {
  const { width, height, logo } = WATERMARK; const high = logo / 3
  const at = (x, y) => `<g transform="translate(${round(x - logo / 2)} ${round(y - high / 2)}) scale(${round(logo / 300 * 100) / 100})">${markBody(color, color)}<g transform="translate(118 4) scale(1.05)">${wordBody(color)}</g></g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${at(width / 4, height / 4)}${at(width * 3 / 4, height * 3 / 4)}</svg>\n`
}

export function appIconSvg() {
  // macOS app icon grid: 1024 canvas, 824 rounded square at 100, corner radius 185.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f291d"/><stop offset="1" stop-color="#0b0f0a"/></linearGradient>
<radialGradient id="glow" cx="0.5" cy="0.46" r="0.5"><stop offset="0" stop-color="${COLORS.lime}" stop-opacity="0.16"/><stop offset="1" stop-color="${COLORS.lime}" stop-opacity="0"/></radialGradient>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.05 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feOffset dy="12"/><feGaussianBlur stdDeviation="14"/><feComponentTransfer><feFuncA type="linear" slope="0.35"/></feComponentTransfer></filter></defs>
<rect x="100" y="100" width="824" height="824" rx="185" fill="#000" filter="url(#shadow)"/>
<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)"/>
<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#glow)"/>
<rect x="100" y="100" width="824" height="824" rx="185" fill="#fff" filter="url(#grain)"/>
<rect x="101.5" y="101.5" width="821" height="821" rx="183.5" fill="none" stroke="#ffffff" stroke-opacity="0.07" stroke-width="3"/>
<g transform="translate(222 222) scale(5.8)">${markBody()}</g></svg>\n`
}

/**
 * The Discord server icon: the app icon's surface, full bleed, because Discord crops server icons
 * to a circle. The mark fills about 60% of the circle so it still reads at Discord's 48px size.
 */
export function discordIconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f291d"/><stop offset="1" stop-color="#0b0f0a"/></linearGradient>
<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${COLORS.lime}" stop-opacity="0.18"/><stop offset="1" stop-color="${COLORS.lime}" stop-opacity="0"/></radialGradient>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.05 0"/><feComposite in2="SourceGraphic" operator="in"/></filter></defs>
<rect width="512" height="512" fill="url(#bg)"/>
<rect width="512" height="512" fill="url(#glow)"/>
<rect width="512" height="512" fill="#fff" filter="url(#grain)"/>
<g transform="translate(91 91) scale(3.3)">${markBody()}</g></svg>\n`
}

/**
 * The window people see when they open the .dmg (600x400 points; electron-builder.yml puts Rolla at
 * 160,212 and the Applications folder at 440,212). Finder draws the icons' names in the system's text
 * colour, black in light mode and white in dark mode, so the background is a mid-tone moss that both
 * read on.
 */
export function dmgBackgroundSvg() {
  const { ink, lime, bone } = COLORS
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a8a74"/><stop offset="1" stop-color="#65745f"/></linearGradient>
<radialGradient id="glow" cx="0.5" cy="0.5" r="0.6"><stop offset="0" stop-color="${bone}" stop-opacity="0.16"/><stop offset="1" stop-color="${bone}" stop-opacity="0"/></radialGradient>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.05 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<pattern id="chain" width="${CHAIN_TILE.width}" height="${CHAIN_TILE.height}" patternUnits="userSpaceOnUse" patternTransform="scale(0.5)">${chain(ink).trim()}</pattern></defs>
<rect width="600" height="400" fill="url(#bg)"/>
<rect width="600" height="400" fill="url(#chain)" opacity="0.07"/>
<rect width="600" height="400" fill="url(#glow)"/>
<rect width="600" height="400" fill="#fff" filter="url(#grain)"/>
<g transform="translate(234 40) scale(0.44)">${markBody(lime, ink)}<g transform="translate(118 4) scale(1.05)">${wordBody(ink, lime)}</g></g>
<g fill="none" stroke="${bone}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"><path d="M246 212H334" stroke-dasharray="0 14"/><path d="M340 198L356 212L340 226"/></g>
<text x="300" y="348" text-anchor="middle" font-family="-apple-system, 'Helvetica Neue', Arial, sans-serif" font-size="15" font-weight="600" fill="${ink}">Drag Rolla into Applications</text></svg>\n`
}

/**
 * What the Microsoft Store's Rolla shows on a tile, `width` by 150: the mark, or the lockup where there is
 * room. Windows draws the ground itself (electron-builder.yml, appx.backgroundColor).
 */
export function tileSvg(width) {
  const body = width > 150 ? `<g transform="translate(${width / 2 - 105} 40) scale(0.7)">${markBody()}<g transform="translate(118 4) scale(1.05)">${wordBody(COLORS.bone)}</g></g>` : `<g transform="translate(37.5 37.5) scale(0.75)">${markBody()}</g>`
  return svg(`0 0 ${width} 150`, body, 'Rolla')
}

function files() {
  const { lime, deepLime, bone, ink, moss } = COLORS
  return {
    'rolla-mark.svg': svg('0 0 100 100', markBody(lime, bone), 'Rolla'),
    'rolla-mark-light.svg': svg('0 0 100 100', markBody(deepLime, ink), 'Rolla'),
    'rolla-mark-mono-bone.svg': svg('0 0 100 100', markBody(bone, bone), 'Rolla'),
    'rolla-mark-mono-ink.svg': svg('0 0 100 100', markBody(ink, ink), 'Rolla'),
    'rolla-wordmark-bone.svg': svg(WORD_BOX, wordBody(bone), 'Rolla'),
    'rolla-wordmark-ink.svg': svg(WORD_BOX, wordBody(ink), 'Rolla'),
    'rolla-wordmark-accent.svg': svg(WORD_BOX, wordBody(bone, lime), 'Rolla'),
    'rolla-lockup-dark.svg': lockup(lime, bone, bone),
    'rolla-lockup-light.svg': lockup(deepLime, ink, ink),
    'rolla-lockup-mono.svg': lockup(moss, moss, moss),
    'rolla-app-icon.svg': appIconSvg(),
    'rolla-discord-icon.svg': discordIconSvg(),
    'rolla-dmg-background.svg': dmgBackgroundSvg(),
    'rolla-tile.svg': tileSvg(150),
    'rolla-tile-wide.svg': tileSvg(310),
    ...Object.fromEntries(Object.entries(PATTERN_LINES).map(([ground, color]) => [`rolla-pattern-chain-${ground}.svg`, chain(color)])),
    ...Object.fromEntries(['dark', 'light'].flatMap(ground => [
      [`rolla-pattern-mat-${ground}.svg`, matTile(PATTERN_LINES[ground])],
      [`rolla-pattern-routes-${ground}.svg`, routesTile(PATTERN_LINES[ground])]
    ])),
    ...Object.fromEntries(Object.entries(WATERMARK_COLORS).map(([ground, color]) => [`rolla-watermark-${ground}.svg`, watermark(color)])),
    'rolla-pattern-routes-lit.svg': routesLit({ line: '#263027', lit: lime, ground: ink })
  }
}

// ICO files may hold PNG images directly (Vista and later).
function ico(pngs) {
  const header = Buffer.alloc(6 + 16 * pngs.length); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4)
  let offset = header.length
  pngs.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i
    header.writeUInt8(size >= 256 ? 0 : size, at); header.writeUInt8(size >= 256 ? 0 : size, at + 1)
    header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6); header.writeUInt32LE(data.length, at + 8); header.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...pngs.map(p => p.data)])
}

function run(command, args, options = {}) {
  // The timeout stops a stuck renderer from holding up a release build until the job times out.
  const result = spawnSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'], timeout: 120_000, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed${result.error ? `: ${result.error.message}` : result.signal ? ` (${result.signal})` : ''}`)
}

const brandDir = join(ROOT, 'resources', 'brand')
mkdirSync(brandDir, { recursive: true })
for (const [name, content] of Object.entries(files())) writeFileSync(join(brandDir, name), content)
for (const name of SITE_PATTERNS) writeFileSync(join(ROOT, 'site', 'assets', 'brand', name), files()[name])
console.log(`Wrote ${Object.keys(files()).length} SVGs to resources/brand/ and ${SITE_PATTERNS.length} patterns to site/assets/brand/`)

const electron = electronBinary()
if (!electron) { console.error('Electron is not installed, so the PNG and icon files were not rendered. Run `npm ci` first.'); process.exit(1) }
const work = mkdtempSync(join(tmpdir(), 'rolla-brand-'))
// Each render gets a fresh Electron profile inside `work`, deleted with it below (see brand-render.cjs).
let renders = 0
const render = (svg, out, size) => run(electron, [join(ROOT, 'scripts', 'brand-render.cjs'), join(brandDir, svg), out, String(size)], {
  env: { ...process.env, ROLLA_RENDER_PROFILE: mkdtempSync(join(work, `profile-${++renders}-`)) },
})
try {
  const master = join(work, 'icon-1024.png')
  render('rolla-app-icon.svg', master, 1024)
  writeFileSync(join(ROOT, 'resources', 'icon.png'), readFileSync(master))

  const iconset = join(work, 'icon.iconset'); mkdirSync(iconset)
  // Each size is drawn from the SVG itself (sharper than scaling the 1024 px master, and the same on
  // every platform).
  const rendered = new Map()
  const sized = size => {
    if (!rendered.has(size)) { const out = join(work, `icon-${size}.png`); render('rolla-app-icon.svg', out, size); rendered.set(size, out) }
    return rendered.get(size)
  }
  for (const base of [16, 32, 128, 256, 512]) {
    writeFileSync(join(iconset, `icon_${base}x${base}.png`), readFileSync(sized(base)))
    writeFileSync(join(iconset, `icon_${base}x${base}@2x.png`), readFileSync(base * 2 === 1024 ? master : sized(base * 2)))
  }
  if (process.platform === 'darwin') run('iconutil', ['-c', 'icns', iconset, '-o', join(ROOT, 'resources', 'icon.icns')])
  else console.warn('Skipped icon.icns: iconutil is only available on macOS.')

  writeFileSync(join(ROOT, 'resources', 'icon.ico'), ico([16, 32, 48, 256].map(size => ({ size, data: readFileSync(sized(size)) }))))

  // Linux desktops look icons up by size (48, 128, 256…), so the .deb and AppImage get a set.
  const linuxIcons = join(ROOT, 'resources', 'icons')
  rmSync(linuxIcons, { recursive: true, force: true }); mkdirSync(linuxIcons)
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) writeFileSync(join(linuxIcons, `${size}x${size}.png`), readFileSync(sized(size)))
  console.log('Wrote resources/icon.png, resources/icon.icns, resources/icon.ico and resources/icons/ (Linux)')

  // The .dmg's window, at 1x and for Retina screens.
  const dmg = join(ROOT, 'resources', 'dmg')
  mkdirSync(dmg, { recursive: true })
  render('rolla-dmg-background.svg', join(dmg, 'background.png'), '600x400')
  render('rolla-dmg-background.svg', join(dmg, 'background@2x.png'), '1200x800')
  console.log('Wrote resources/dmg/background.png and background@2x.png (the macOS .dmg window)')

  // The Microsoft Store package's icons, by the names electron-builder and Windows know them by. The
  // taskbar and Start draw the "unplated" ones without a tile behind them, so those are the app icon.
  const appx = join(ROOT, 'resources', 'appx')
  rmSync(appx, { recursive: true, force: true }); mkdirSync(appx)
  for (const scale of [100, 200]) {
    const at = size => Math.round((size * scale) / 100)
    render('rolla-tile.svg', join(appx, `Square150x150Logo.scale-${scale}.png`), at(150))
    render('rolla-tile.svg', join(appx, `Square44x44Logo.scale-${scale}.png`), at(44))
    render('rolla-tile-wide.svg', join(appx, `Wide310x150Logo.scale-${scale}.png`), `${at(310)}x${at(150)}`)
    render('rolla-app-icon.svg', join(appx, `StoreLogo.scale-${scale}.png`), at(50))
  }
  for (const size of [16, 24, 32, 48, 256]) for (const form of ['unplated', 'lightunplated']) writeFileSync(join(appx, `Square44x44Logo.targetsize-${size}_altform-${form}.png`), readFileSync(sized(size)))
  console.log('Wrote resources/appx/ (the Microsoft Store package)')
  // The Discord icon is uploaded by hand, so its PNG goes outside the repository.
  const discordOut = process.env.ROLLA_DISCORD_ICON_OUT
  if (discordOut) {
    render('rolla-discord-icon.svg', discordOut, 512)
    console.log(`Wrote the Discord server icon to ${discordOut}`)
  }
} finally {
  // Windows can hold Electron's profile files for a moment after it exits; a leftover temporary
  // folder is no reason to fail.
  try { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }) } catch (error) { console.warn(`Could not remove the temporary folder ${work}: ${error.message}`) }
}
