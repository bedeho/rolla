// Compares what someone installing Rolla saw with what they should see, and lays the pictures out
// as a page. The drivers that click through an install (scripts/install-walkthrough/) write what
// they saw as walkthrough.json; the steps they should see are in expected.json beside them.
//
// A step is one screen that needs something from the person: a warning to get past, a button to
// press. Every one of them loses some people, so a new one is a problem even when Rolla still installs.

/**
 * The steps expected.json lists for a computer, and how much it may ask of people. An installer
 * tested before it is public (`from` is "installer") isn't downloaded with a browser, so what the
 * browser asks is left out. From the Microsoft Store (`from` is "store") the screens are others. In a step:
 *   alwaysOn   it always comes on this system; on the others it may or may not
 *   optional   it may or may not come
 *   warning    it is there only because the system or browser doesn't trust Rolla
 *   fault      a problem we know of, so it may come
 *   fixedIn    the version of Rolla that no longer has it: from then on it isn't expected
 */
export function planFor({ store, windows, mac, limits }, { system, from, version }) {
  const fixed = step => Boolean(step.fixedIn && version) && version.localeCompare(step.fixedIn, 'en', { numeric: true }) >= 0
  const fromStore = from === 'store'
  const all = (fromStore ? store : system.startsWith('macOS') ? mac : windows)
    .filter(step => !fixed(step))
    .map(step => ({ ...step, optional: Boolean(step.optional || step.fault || (step.alwaysOn && !system.startsWith(step.alwaysOn))) }))
  const left = all.filter(step => from === 'installer' && step.browser)
  const most = limits[fromStore ? 'Microsoft Store' : Object.keys(limits).find(name => system.startsWith(name))]
  return {
    steps: all.filter(step => !left.includes(step)),
    // Each screen in the browser takes one press.
    limits: { ...most, presses: most.presses - left.length, warnings: most.warnings - left.filter(step => step.warning).length }
  }
}

/** How the install goes over its limits, as sentences: every press loses some people, and so does a window that hangs. */
export function limitProblems({ steps, limits }, seen, frozenSeconds = 0) {
  const presses = clicksIn(seen), warnings = warningsIn(steps, seen)
  return [
    presses > limits.presses && `It takes ${presses} presses to install Rolla, and the limit is ${limits.presses}.`,
    warnings > limits.warnings && `People get past ${warnings} warnings, and the limit is ${limits.warnings}.`,
    frozenSeconds > limits.frozenSeconds && `The installer stopped answering for ${frozenSeconds} seconds, and the limit is ${limits.frozenSeconds}.`
  ].filter(Boolean)
}
export const warningsIn = (steps, seen) => seen.filter(step => steps.some(known => known.warning && known.id === step.id)).length

/**
 * What differs between the expected steps and the ones seen, as sentences; none means the install
 * went as it should. `expected` is [{ id, title, optional? }], `seen` is [{ id, title, window? }].
 * A screen the driver did not recognise has the id "unknown", and the picture of where it gave up
 * "stuck". `stopped` says why it gave up: the steps after that point are then not listed as missing.
 */
export function walkthroughProblems(expected, seen, stopped = null) {
  const problems = []
  const known = new Map(expected.map((step, index) => [step.id, index]))
  let last = -1
  for (const step of seen) {
    if (step.id === 'stuck') continue
    const index = known.get(step.id)
    if (index === undefined) {
      problems.push(`New step: ${step.window ? `a window named "${step.window}"` : `"${step.title}"`} that people did not have to deal with before.`)
      continue
    }
    if (index < last) problems.push(`"${step.title}" came later than it should: after "${expected[last].title}".`)
    else last = index
  }
  const ids = new Set(seen.map(step => step.id))
  const reached = stopped ? expected.slice(0, last + 1) : expected
  for (const step of reached) if (!step.optional && !ids.has(step.id)) problems.push(`Missing step: "${step.title}" never appeared.`)
  if (stopped) problems.push(`The install stopped: ${stopped}`)
  return problems
}

/** How many times the person has to press something, which is what a longer install costs. */
export const clicksIn = seen => seen.reduce((total, step) => total + (step.clicked?.length ?? 0), 0)

const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

/** One line on what installing asked of the person. */
export const effort = ({ seen, warnings = 0, frozenSeconds = 0 }) => `${seen.length} screens, ${clicksIn(seen)} presses${warnings ? `, ${warnings} of them to get past warnings` : ''}${frozenSeconds ? `, ${frozenSeconds} seconds frozen` : ''}`

/** What the person reads first, as Markdown: for the run's summary and the issue. */
export function walkthroughSummary(walks) {
  return walks.map(walk => [
    `### ${walk.problems.length ? '❌' : '✅'} ${walk.name}: ${effort(walk)}`,
    ...walk.problems.map(problem => `- **${problem}**`),
    ...(walk.faults ?? []).map(fault => `- Known problem, still there: ${fault}`),
    ...(walk.earlier?.length ? [`- The first try went differently: ${walk.earlier.join(' ')}`] : []), '',
    ...walk.seen.map((step, index) => `${index + 1}. ${step.title}${step.clicked?.length ? ` → ${step.clicked.join(', ')}` : ''}`), ''
  ].join('\n')).join('\n')
}

/**
 * What to do about the install test's issue on GitHub: `open` is the one that is open, if any. Its
 * body ends with the problems it was last written for, so the same ones aren't told twice.
 */
export function issueFor(open, problems, { run, pictures }) {
  if (!problems.length) return open ? { action: 'close', comment: `Installing Rolla goes as expected again ([run](${run})).` } : { action: 'none' }
  const told = `<!-- ${JSON.stringify(problems).replaceAll('--', '- -')} -->`
  const body = `The [install test](${run}) installs the published Rolla the way a visitor does, and something is not as it should be:

${problems.map(problem => `- ${problem}`).join('\n')}

${pictures ? `[**See every screen**](${pictures}) (sign in to GitHub first).\n\n` : ''}If this is how it is from now on, change \`scripts/install-walkthrough/expected.json\`. This issue closes itself once the test passes.

${told}`
  if (!open) return { action: 'create', title: 'Something is wrong with installing Rolla', body }
  return open.body.includes(told) ? { action: 'none' } : { action: 'update', body, comment: `It is different now:\n\n${problems.map(problem => `- ${problem}`).join('\n')}\n\n[Run](${run})${pictures ? `, [pictures](${pictures})` : ''}` }
}

/** The page with every picture in order: `walks` is [{ name, seen, problems }], each step's picture an address. */
export function walkthroughPage(walks, { version, date }) {
  const sections = walks.map(({ name, seen, problems, faults = [], ...rest }) => `
  <section>
    <h2>${escapeHtml(name)} <span class="${problems.length ? 'bad' : 'good'}">${problems.length ? 'Changed' : 'As expected'}</span></h2>
    <p>${effort({ seen, ...rest })}</p>
    ${problems.length ? `<ul class="problems">${problems.map(problem => `<li>${escapeHtml(problem)}</li>`).join('')}</ul>` : ''}
    ${faults.length ? `<ul>${faults.map(fault => `<li>Known problem, still there: ${escapeHtml(fault)}</li>`).join('')}</ul>` : ''}
    <ol>${seen.map(step => `
      <li><figure><img src="${escapeHtml(step.picture)}" alt="${escapeHtml(step.title)}">
        <figcaption><strong>${escapeHtml(step.title)}</strong>${step.clicked?.length ? `<br>→ ${escapeHtml(step.clicked.join(', then '))}` : ''}</figcaption></figure></li>`).join('')}
    </ol>
  </section>`).join('')
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Installing Rolla ${escapeHtml(version)}</title>
<style>
  body { font: 15px/1.5 system-ui, sans-serif; margin: 32px; background: #f6f7f5; color: #17201a }
  h2 span { font-size: 13px; padding: 2px 8px; border-radius: 4px; vertical-align: middle }
  .good { background: #d9efdc } .bad { background: #f6d5d0 } .problems { color: #9c2b1c }
  ol { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 24px; padding: 0; list-style-position: inside }
  figure { margin: 0 } img { width: 100%; border: 1px solid #ccd3cc; border-radius: 4px; cursor: zoom-in }
  img.large { position: fixed; inset: 0; width: 100vw; height: 100vh; object-fit: contain; background: #17201a; border: 0; z-index: 1; cursor: zoom-out }
</style>
<h1>Installing Rolla ${escapeHtml(version)}</h1>
<p>${escapeHtml(date)}: every screen someone sees between the website and Rolla's first page. Press a picture to see it large.</p>${sections}
<script>addEventListener('click', event => { if (event.target.tagName === 'IMG') event.target.classList.toggle('large') })</script>
</html>
`
}
