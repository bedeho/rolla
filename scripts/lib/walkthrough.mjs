// Compares what someone installing Rolla saw with what they should see, and lays the pictures out
// as a page. The drivers that click through an install (scripts/install-walkthrough/) write what
// they saw as walkthrough.json; the steps they should see are in expected.json beside them.
//
// A step is one screen that needs something from the person: a warning to get past, a button to
// press. Every one of them loses some people, so a new one is a problem even when Rolla still installs.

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

/** The page with every picture in order: `walks` is [{ name, seen, problems }], pictures by relative path. */
export function walkthroughPage(walks, { version, date }) {
  const sections = walks.map(({ name, seen, problems }) => `
  <section>
    <h2>${escapeHtml(name)} <span class="${problems.length ? 'bad' : 'good'}">${problems.length ? 'Changed' : 'As expected'}</span></h2>
    <p>${seen.length} screens, ${clicksIn(seen)} clicks</p>
    ${problems.length ? `<ul class="problems">${problems.map(problem => `<li>${escapeHtml(problem)}</li>`).join('')}</ul>` : ''}
    <ol>${seen.map(step => `
      <li><figure><a href="${escapeHtml(step.picture)}"><img src="${escapeHtml(step.picture)}" alt="${escapeHtml(step.title)}" loading="lazy"></a>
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
  figure { margin: 0 } img { width: 100%; border: 1px solid #ccd3cc; border-radius: 4px }
</style>
<h1>Installing Rolla ${escapeHtml(version)}</h1>
<p>${escapeHtml(date)}: every screen someone sees between the website and Rolla's first page.</p>${sections}
</html>
`
}
