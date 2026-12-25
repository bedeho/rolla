#!/usr/bin/env node
// Checks what windows.ps1 and mac.sh saw against expected.json, and lays the pictures out as a page.
//
//   node scripts/install-walkthrough/report.mjs <folder of walkthroughs> <report.html>
//       [--version 1.2.3]        the release that should have been installed
//       [--machines '<json>']    the computers that should have reported, as in machines.json
//       [--again]                only says which computers should try again, as again=<json>
//
// The first folder holds walk-<os> for each computer, with a walkthrough.json and its pictures, and
// walk-<os>-again for one that tried again: a hiccup on GitHub's side isn't worth waking anyone.
// Writes the page with the pictures inside it, a summary to $GITHUB_STEP_SUMMARY, and the problems
// to $GITHUB_OUTPUT, and exits 1 if installing Rolla isn't as it should be.
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { limitProblems, planFor, walkthroughPage, walkthroughProblems, walkthroughSummary, warningsIn } from '../lib/walkthrough.mjs'

const args = process.argv.slice(2)
const option = name => { const at = args.indexOf(name); return at < 0 ? null : args.splice(at, 2)[1] }
const release = option('--version')?.replace(/^v/, '')
const listed = option('--machines')
const onlyAgain = args.includes('--again')
const [from, to] = args.filter(arg => !arg.startsWith('--'))
if (!from || (!to && !onlyAgain)) { console.error('Usage: node scripts/install-walkthrough/report.mjs <folder of walkthroughs> <report.html> [--version 1.2.3] [--machines <json>] [--again]'); process.exit(1) }

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const expected = read('./expected.json')
const folders = existsSync(from) ? readdirSync(from) : []
const machines = listed ? JSON.parse(listed) : read('./machines.json').filter(machine => folders.some(folder => folder.startsWith(`walk-${machine.os}`)))
if (!machines.length) { console.error(`No walkthroughs in ${from}.`); process.exit(1) }

/** One computer's try: what it saw, and what is wrong with it. */
function look(machine, folder) {
  const file = join(from, folder, 'walkthrough.json')
  if (!existsSync(file)) return { name: machine.name, seen: [], problems: ['It ended before writing down what it saw: see its log.'], stale: [], faults: [] }
  // Windows PowerShell begins its files with a byte order mark.
  const walk = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const { system, build, version, stopped, seen, frozenSeconds = 0 } = walk
  const plan = planFor(expected, walk)
  const stale = release && version && !version.startsWith(release) ? [`It installed Rolla ${version}, not ${release}.`] : []
  const picture = name => `data:image/${extname(name) === '.png' ? 'png' : 'jpeg'};base64,${readFileSync(join(from, folder, name)).toString('base64')}`
  return {
    name: `${system} (${build})`, version, frozenSeconds, warnings: warningsIn(plan.steps, seen), stale,
    seen: onlyAgain ? seen : seen.map(step => ({ ...step, picture: picture(step.picture) })),
    problems: [...stale, ...walkthroughProblems(plan.steps, seen, stopped), ...limitProblems(plan, seen, frozenSeconds)],
    faults: plan.steps.filter(step => step.fault && seen.some(one => one.id === step.id)).map(step => `${step.title}.`)
  }
}
const output = (name, value) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}<<END_OF_VALUE\n${value}\nEND_OF_VALUE\n`) }

if (onlyAgain) {
  const again = machines.filter(machine => look(machine, `walk-${machine.os}`).problems.length).map(machine => ({ ...machine, again: '-again' }))
  console.log(again.length ? `Trying again: ${again.map(machine => machine.name).join(', ')}.` : 'Every computer installed Rolla as expected.')
  output('again', JSON.stringify(again))
  process.exit(0)
}

const walks = machines.map(machine => {
  const first = look(machine, `walk-${machine.os}`)
  if (!folders.includes(`walk-${machine.os}-again`)) return first
  const second = look(machine, `walk-${machine.os}-again`)
  // Being given an old version is nobody's hiccup: some visitors get it too.
  return { ...second, problems: [...new Set([...first.stale, ...second.problems])], earlier: first.problems }
})
const version = release ?? walks.find(walk => walk.version)?.version ?? ''
writeFileSync(to, walkthroughPage(walks, { version, date: new Date().toISOString().slice(0, 10) }))
const summary = walkthroughSummary(walks)
console.log(summary)
// A known problem that is gone can be taken out of the list, so that it can't come back unnoticed.
const seenFaults = walks.flatMap(walk => walk.faults)
const gone = expected.windows.filter(step => step.fault && !seenFaults.includes(`${step.title}.`)).map(step => step.title)
const windows = walks.some(walk => walk.name.startsWith('Windows') && !walk.problems.length)
const news = windows && gone.length ? `Fixed, it seems: ${gone.join(', ')}. Take it out of expected.json, so it can't come back unnoticed.\n\n` : ''
if (news) console.log(news)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Installing Rolla ${version}\n\n${news}${summary}\n`)
const problems = walks.flatMap(walk => walk.problems.map(problem => `${walk.name}: ${problem}`))
output('problems', JSON.stringify(problems))
process.exit(problems.length ? 1 : 0)
