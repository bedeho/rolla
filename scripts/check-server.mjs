#!/usr/bin/env node
// Checks the live credits server right after a deploy (.github/workflows/server.yml), by doing what a new
// copy of Rolla does: gets free credit, has a sign-in code emailed, and asks each of the models one question.
//
//   npm run server:check -- --deployed <file>
//
// <file> is what Wrangler wrote about the deploy (WRANGLER_OUTPUT_FILE_PATH): the check waits until that
// version is the one that answers. The address is SERVER_URL in server/wrangler.toml. IP_HASH_SECRET must be
// set to the server's: the name of the check's own computer is made from it, so nobody else can use its credit.
// CHECK_SERVER_URL checks a server somewhere else, such as one that `wrangler dev` runs.
//
// Every deploy uses the same account. It takes free credit once, the first time, and a check costs about a
// twentieth of a cent of it. The code goes to an address of Resend's that is there for tests, so nobody gets
// an email. A failed check does not undo the deploy: put the problem right on main, or revert the change.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, fail, info, ok, warn } from './lib/common.mjs'

/** The least OpenAI lets a reply be cut off at. What it says doesn't matter. */
const MAX_OUTPUT_TOKENS = 16
const TRIES = 30
const WAIT_MS = 2000

/** The check's own computer, as the app would name it. */
export const checkDevice = secret => createHash('sha256').update(`rolla-deploy-check:${secret}`).digest('hex')

/** The version that Wrangler's output file says was deployed, or null. */
export function deployedVersion(text) {
  const entries = text.split('\n').filter(Boolean).map(line => JSON.parse(line))
  return entries.findLast(entry => entry.type === 'deploy')?.version_id ?? null
}

/** The event that ends a streamed reply of OpenAI's, or null when the reply was cut off. */
function lastEvent(stream) {
  for (const line of stream.split('\n').reverse()) {
    if (!line.startsWith('data:')) continue
    try {
      const event = JSON.parse(line.slice('data:'.length))
      if (['response.completed', 'response.incomplete', 'response.failed', 'error'].includes(event.type)) return event
    } catch { /* Not an event. */ }
  }
  return null
}

/**
 * Checks the server at `url`. `prompts` are the beginnings of the app's prompts to ask with, by what each is
 * for: the server picks the model by them. Returns what is wrong, and what could not be checked just now.
 */
export async function checkServer({ url, version, device, prompts, fetch = globalThis.fetch, pause = ms => new Promise(done => setTimeout(done, ms)), passed = () => undefined }) {
  const problems = []
  const warnings = []
  let token = null
  const ask = async (method, path, body) => {
    try {
      const response = await fetch(`${url}${path}`, {
        method,
        headers: { 'User-Agent': 'rolla-deploy-check', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(60_000),
      })
      const text = await response.text()
      let read = null
      try { read = JSON.parse(text) } catch { /* A streamed reply, or a page of Cloudflare's. */ }
      return { status: response.status, text, body: read, said: `HTTP ${response.status}: ${read?.error?.message ?? text.slice(0, 200)}` }
    } catch (error) { return { status: 0, text: '', body: null, said: `No answer: ${error.message}` } }
  }
  /** Asks until the answer is good, and returns the last one. */
  const until = async (path, good) => {
    for (let tries = 1; ; tries++) {
      const answer = await ask('GET', path)
      if (good(answer.body) || tries === TRIES) return { ...answer, good: Boolean(good(answer.body)) }
      await pause(WAIT_MS)
    }
  }

  const health = await until('/health', body => body?.ok === true && body.version === version)
  if (!health.good) return { problems: [`Version ${version} was deployed, but does not answer at ${url}. ${health.body?.ok ? `Version ${health.body.version} does.` : health.said}`], warnings }
  passed(`Version ${version} answers`)

  const start = await ask('POST', '/start', { device })
  if (typeof start.body?.token !== 'string') return { problems: [`A computer cannot start on free credit. ${start.said}`], warnings }
  token = start.body.token
  const before = await ask('GET', '/account')
  if (before.status !== 200) return { problems: [`A computer that has started cannot see its credit. ${before.said}`], warnings }
  const { usable, remainingMicros, freeCreditWait } = before.body
  if (usable) passed(`A computer starts, and has credit ($${(remainingMicros / 1_000_000).toFixed(4)} is left of the check's own)`)
  else if (freeCreditWait) warnings.push(`The check got no free credit yet, because of a limit for the day (${freeCreditWait.reason}), and could not ask the models anything.`)
  else problems.push('The check\'s own account has no credit, so it could not ask the models anything. Either the server gave it none, or the checks have used it up.')

  // Another address for each version: the server sends only a few codes an hour to one.
  const code = await ask('POST', '/sign-in/code', { email: `delivered+${version.slice(0, 8)}@resend.dev` })
  if (code.status === 200) passed('A sign-in code is emailed')
  else if (code.status === 429) warnings.push(`A sign-in code was not emailed, because of a limit on how many are. ${code.said}`)
  else problems.push(`Sign-in codes cannot be emailed. ${code.said}`)

  if (usable) {
    let answered = 0
    for (const [purpose, opening] of Object.entries(prompts)) {
      const reply = await ask('POST', '/v1/responses', { stream: true, store: false, max_output_tokens: MAX_OUTPUT_TOKENS, input: [{ role: 'developer', content: opening }, { role: 'user', content: 'Reply with OK.' }] })
      const end = lastEvent(reply.text)
      // Cut off at the limit is an answer too: the model has thought about it, and that is all there was room for.
      if (end?.type === 'response.completed' || end?.type === 'response.incomplete') { answered++; passed(`The model for ${purpose} answers (${end.response.model})`) }
      else problems.push(`The model for ${purpose} does not answer. ${end ? end.response?.error?.message ?? end.message ?? end.type : reply.status === 200 ? 'Its reply was cut off.' : reply.said}`)
    }
    // The server charges for a reply just after it has ended.
    const charged = answered ? await until('/account', body => body?.remainingMicros < remainingMicros) : null
    if (charged?.good) passed('The answers are charged for')
    else if (charged) problems.push(`The answers were not charged to the account. ${charged.said}`)
  }
  await ask('POST', '/sign-out')
  return { problems, warnings }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[process.argv.indexOf('--deployed') + 1]
  const secret = process.env.IP_HASH_SECRET
  if (!process.argv.includes('--deployed') || !file || !secret) { fail('Usage: npm run server:check -- --deployed <file>, with IP_HASH_SECRET set'); process.exit(1) }
  const version = deployedVersion(readFileSync(file, 'utf8'))
  if (!version) { fail(`${file} names no version that was deployed.`); process.exit(1) }
  const url = process.env.CHECK_SERVER_URL || readFileSync(join(ROOT, 'server', 'wrangler.toml'), 'utf8').match(/^SERVER_URL = "([^"]+)"/m)[1]
  const { CREDIT_CHART_OPENING, CREDIT_CHAT_OPENING, CREDIT_TITLE_OPENING } = await import('../src/shared/credit-requests.ts')
  info(`Checking ${url} as a new copy of Rolla would use it.`)
  const { problems, warnings } = await checkServer({
    url, version, device: checkDevice(secret), passed: ok,
    prompts: { chat: CREDIT_CHAT_OPENING, 'flow charts': CREDIT_CHART_OPENING, 'everything else': CREDIT_TITLE_OPENING },
  })
  // GitHub shows these at the top of the run.
  const mark = (kind, text) => { if (process.env.GITHUB_ACTIONS) console.log(`::${kind}::${text}`) }
  for (const warning of warnings) { warn(warning); mark('warning', warning) }
  for (const problem of problems) { fail(problem); mark('error', problem) }
  if (problems.length) process.exit(1)
  ok('The live server works.')
}
