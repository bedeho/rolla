#!/usr/bin/env node
// Keeps one issue on GitHub open for as long as something is wrong with installing Rolla, and closes
// it once the install test passes (scripts/lib/walkthrough.mjs decides what to do).
//
//   PROBLEMS='["…"]' RUN_URL=… PICTURES_URL=… node scripts/install-walkthrough/issue.mjs
import { execFileSync } from 'node:child_process'
import { issueFor } from '../lib/walkthrough.mjs'

const LABEL = 'install-test'
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' })
const { PROBLEMS = '[]', RUN_URL, PICTURES_URL, ASSIGNEE } = process.env

const [open] = JSON.parse(gh('issue', 'list', '--label', LABEL, '--state', 'open', '--limit', '1', '--json', 'number,body'))
const next = issueFor(open, JSON.parse(PROBLEMS), { run: RUN_URL, pictures: PICTURES_URL })
if (next.action === 'create') {
  gh('label', 'create', LABEL, '--force', '--color', 'B60205', '--description', 'Opened and closed by the install test')
  console.log(gh('issue', 'create', '--title', next.title, '--body', next.body, '--label', LABEL, ...(ASSIGNEE ? ['--assignee', ASSIGNEE] : [])))
} else if (next.action === 'update') {
  gh('issue', 'edit', String(open.number), '--body', next.body)
  console.log(gh('issue', 'comment', String(open.number), '--body', next.comment))
} else if (next.action === 'close') {
  console.log(gh('issue', 'close', String(open.number), '--comment', next.comment))
} else console.log(open ? `Issue ${open.number} already says so.` : 'Nothing to report.')
