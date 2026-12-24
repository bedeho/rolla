#!/usr/bin/env node
// Checks what windows.ps1 and mac.sh saw against expected.json, and lays the pictures out as a page.
//
//   node scripts/install-walkthrough/report.mjs <folder of walkthroughs> <report folder> [--version 1.2.3]
//
// The first folder holds one folder per computer, each with a walkthrough.json and its pictures.
// Writes index.html and the pictures to the report folder, a summary to $GITHUB_STEP_SUMMARY, and
// exits 1 if anyone installing Rolla would see something else than expected. --version is the
// release that should have been installed.
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clicksIn, walkthroughPage, walkthroughProblems } from '../lib/walkthrough.mjs'

const args = process.argv.slice(2)
const versionAt = args.indexOf('--version')
const release = versionAt < 0 ? null : args.splice(versionAt, 2)[1].replace(/^v/, '')
const [from, to] = args
if (!from || !to) { console.error('Usage: node scripts/install-walkthrough/report.mjs <folder of walkthroughs> <report folder> [--version 1.2.3]'); process.exit(1) }

const expected = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
mkdirSync(to, { recursive: true })
const walks = readdirSync(from).sort().map(folder => {
  const file = join(from, folder, 'walkthrough.json')
  if (!existsSync(file)) return { name: folder, version: null, seen: [], problems: ['It ended before writing down what it saw: see its log.'] }
  // Windows PowerShell begins its files with a byte order mark.
  const { system, build, version, stopped, seen } = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  // Windows Server trusts a file kept in Edge, where Windows 11 asks again ("alwaysOn").
  const steps = expected[system.startsWith('macOS') ? 'mac' : 'windows'].map(step => step.alwaysOn && !system.startsWith(step.alwaysOn) ? { ...step, optional: true } : step)
  const problems = walkthroughProblems(steps, seen, stopped)
  if (release && version && !version.startsWith(release)) problems.push(`It installed Rolla ${version}, not the released ${release}.`)
  cpSync(join(from, folder), join(to, folder), { recursive: true })
  return { name: `${system} (${build})`, version, seen: seen.map(step => ({ ...step, picture: `${folder}/${step.picture}` })), problems }
})
if (!walks.length) { console.error(`No walkthroughs in ${from}.`); process.exit(1) }

const version = release ?? walks.find(walk => walk.version)?.version ?? ''
writeFileSync(join(to, 'index.html'), walkthroughPage(walks, { version, date: new Date().toISOString().slice(0, 10) }))
const summary = walks.map(({ name, seen, problems }) => [
  `### ${problems.length ? '❌' : '✅'} ${name}: ${seen.length} screens, ${clicksIn(seen)} clicks`,
  ...problems.map(problem => `- **${problem}**`), '',
  ...seen.map((step, index) => `${index + 1}. ${step.title}${step.clicked.length ? ` → ${step.clicked.join(', ')}` : ''}`), ''
].join('\n')).join('\n')
console.log(summary)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Installing Rolla ${version}\n\n${summary}\n\nThe pictures are in this run's **install-pictures** file, below: open index.html.\n`)
process.exit(walks.some(walk => walk.problems.length) ? 1 : 0)
