// Rolla's brand patterns, drawn from the logo's own strokes. scripts/brand.mjs writes them to
// resources/brand/ and site/assets/brand/; when to use which is in docs/BRAND.md, "Patterns".
//
//   Chain   the mark's arms joined tail to tail, so a mark forms wherever two of them lock
//   Mat     the wordmark's two l's, side by side and turned like tatami
//   Routes  the shoulder of the wordmark's r, joined end to end into paths
//
// Each is a small tile that repeats without a seam. Its ground is transparent.
const round = n => Math.round(n * 100) / 100
const image = (viewBox, width, height, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}" preserveAspectRatio="none">${body}</svg>\n`

/** A smooth path through points (Catmull-Rom as cubic curves). */
function smooth(points) {
  const at = i => points[Math.max(0, Math.min(points.length - 1, i))]
  let d = `M${points[0].map(round).join(' ')}`
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    d += `C${[b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6, c[0], c[1]].map(round).join(' ')}`
  }
  return d
}

/**
 * Chain. `lead` and `partner` are the mark's arms as points around its centre, outer end first. The
 * partner arm of one mark ends where the lead arm of the next begins, `step` away, so the two make one
 * stroke. Four steps along and one row down, half a step over, brings the pattern back level.
 *
 * A mark sits at the exact centre of the tile: put the real one there, 94/253 of the tile's width, and
 * it surfaces from the pattern.
 */
export const CHAIN_TILE = { width: 253, height: 184 }
export function chainTile({ lead, partner, stroke }, color) {
  const step = [partner[0][0] - lead[0][0], partner[0][1] - lead[0][1]]
  const thin = points => points.filter((_, i) => i % 4 === 0)
  const strand = smooth([...thin(partner).reverse(), ...thin(lead).slice(1).map(([x, y]) => [x + step[0], y + step[1]])])
  const width = step[0] * 3.5; const height = step[1] * 7
  let strands = ''
  for (let n = -12; n <= 12; n++) for (let row = -5; row <= 5; row++) {
    const x = width / 2 + n * step[0] + row * width; const y = height / 2 + n * step[1]
    // Everything whose stroke can reach into the tile.
    if (x > -115 && x < width + 45 && y > -70 && y < height + 45) strands += `<use href="#s" x="${round(x)}" y="${round(y)}"/>`
  }
  return image(`0 0 ${round(width)} ${round(height)}`, CHAIN_TILE.width, CHAIN_TILE.height,
    `<defs><path id="s" d="${strand}"/></defs><g fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${strands}</g>`)
}

/** Mat: pairs of l stems (stroke 9, 18 apart, as in the wordmark), every other pair turned a quarter. */
export function matTile(color) {
  const reach = 11.75
  const upright = (x, y) => `M${x - 9} ${y - reach}V${y + reach}M${x + 9} ${y - reach}V${y + reach}`
  const flat = (x, y) => `M${x - reach} ${y - 9}H${x + reach}M${x - reach} ${y + 9}H${x + reach}`
  return image('0 0 72 72', 72, 72, `<path d="${upright(18, 18)}${flat(54, 18)}${flat(18, 54)}${upright(54, 54)}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round"/>`)
}

// Routes. Every cell joins its four sides in pairs: two shoulders one way (0) or the other (1), or two
// stems crossing (2). Sides are numbered 0 top, 1 right, 2 bottom, 3 left.
const JOINS = [{ 0: 3, 3: 0, 1: 2, 2: 1 }, { 0: 1, 1: 0, 2: 3, 3: 2 }, { 0: 2, 2: 0, 1: 3, 3: 1 }]
const SIDE = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]
function join(column, row, from, to, cell) {
  const [a, b] = [from, to].map(side => [(column + SIDE[side][0]) * cell, (row + SIDE[side][1]) * cell])
  if ((from + 2) % 4 === to) return { start: a, d: `L${b.join(' ')}` }
  const corner = [(column + ([from, to].includes(1) ? 1 : 0)) * cell, (row + ([from, to].includes(2) ? 1 : 0)) * cell]
  const clockwise = (a[0] - corner[0]) * (b[1] - corner[1]) - (a[1] - corner[1]) * (b[0] - corner[0]) > 0
  return { start: a, d: `A${cell / 2} ${cell / 2} 0 0 ${clockwise ? 1 : 0} ${b.join(' ')}` }
}
const joins = (grid, cell) => grid.flatMap((cells, row) => [...cells].flatMap((kind, column) => {
  const sides = JOINS[kind]
  return [0, 1, 2, 3].filter(side => side < sides[side]).map(side => { const { start, d } = join(column, row, side, sides[side], cell); return `M${start.join(' ')}${d}` })
})).join('')

/** The quiet, repeating Routes. */
export function routesTile(color) {
  const grid = ['10020021', '11101101', '00111001', '01000200', '12100021', '00011100']; const cell = 60
  return image(`0 0 ${grid[0].length * cell} ${grid.length * cell}`, grid[0].length * cell, grid.length * cell,
    `<path d="${joins(grid, cell)}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"/>`)
}

/**
 * Routes with one path lit, 1200x630: the artwork for release graphics. It leaves the top half for a
 * headline, so its lines get no higher than 300.
 */
export function routesLit({ line, lit, ground }) {
  const cell = 84; const shift = -63; const top = 210
  const grid = [
    '11000110200111101', '00011020000010100', '20112111010122010', '00102011010020101', '11100010221000221',
    '11210120212012011', '11212101001012011', '01010101110010111', '22211211222011100', '10100121000021120'
  ]
  // The lit path comes in from the left and is followed from cell to cell until it leaves on the right.
  const follow = start => {
    let [column, row, side] = [0, start, 3]; let d = `M0 ${(start + 0.5) * cell}`
    while (grid[row]?.[column] !== undefined) {
      const to = JOINS[grid[row][column]][side]
      d += join(column, row, side, to, cell).d
      column += to === 1 ? 1 : to === 3 ? -1 : 0; row += to === 2 ? 1 : to === 0 ? -1 : 0; side = (to + 2) % 4
    }
    return column === grid[0].length ? d : null
  }
  const path = grid.map((_, row) => follow(row)).find(Boolean)
  return image('0 0 1200 630', 1200, 630, `<defs><linearGradient id="f" x1="0" y1="${top}" x2="0" y2="315" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${ground}"/><stop offset="1" stop-color="${ground}" stop-opacity="0"/></linearGradient></defs>`
    + `<rect width="1200" height="630" fill="${ground}"/><g transform="translate(${shift} ${shift})" fill="none" stroke-width="14.28"><path d="${joins(grid, cell)}" stroke="${line}" stroke-linecap="round"/></g>`
    + `<rect width="1200" height="315" fill="url(#f)"/><g transform="translate(${shift} ${shift})" fill="none" stroke-width="14.28"><path d="${path}" stroke="${ground}" stroke-width="24.3"/><path d="${path}" stroke="${lit}"/></g>`)
}
