#!/usr/bin/env node
// Checks the live credits server right after a deploy (.github/workflows/server.yml), by doing what someone
// new to Rolla does: signs up with a code sent by email, gets free credit, and asks each of the models a question.
//
//   npm run server:check -- --deployed <file>
//
// <file> is what Wrangler wrote about the deploy (WRANGLER_OUTPUT_FILE_PATH): the check waits until that
// version is the one that answers. The server's address is SERVER_URL in server/wrangler.toml, and the one the
// check signs in with is CHECK_EMAIL there: one of Resend's for tests, so nobody gets the email. The server makes
// the codes for that address from IP_HASH_SECRET and the version, so with the same secret set here the check
// knows the code without reading it. CHECK_SERVER_URL checks a server somewhere else, such as one that
// `wrangler dev` runs.
//
// Every deploy uses the same account. It takes free credit once, the first time, and a check costs about a
// twentieth of a cent of it. A failed check does not undo the deploy: put the problem right on main, or revert
// the change.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, fail, info, ok, warn } from './lib/common.mjs'

/** The least OpenAI lets a reply be cut off at. What it says doesn't matter. */
const MAX_OUTPUT_TOKENS = 16
const TRIES = 30
const WAIT_MS = 2000

const sha256 = text => createHash('sha256').update(text).digest('hex')

/** The code the server emails to CHECK_EMAIL, as it works it out itself (checkCode in server/src/sign-in.ts). */
export const checkCode = (secret, version) => String(parseInt(sha256(`${secret}:check:${version}`).slice(0, 8), 16) % 1_000_000).padStart(6, '0')

/** The handle of the check's own account: one that nobody else would have taken. */
export const checkHandle = secret => `check_${sha256(`${secret}:check`).slice(0, 12)}`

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
export async function checkServer({ url, version, email, secret, prompts, fetch = globalThis.fetch, pause = ms => new Promise(done => setTimeout(done, ms)), passed = () => undefined }) {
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

  const sent = await ask('POST', '/sign-in/code', { email })
  if (sent.status === 429) return { problems, warnings: [`A sign-in code was not emailed, because of a limit on how many are, so the check could not sign in or ask the models anything. ${sent.said}`] }
  if (sent.status !== 200) return { problems: [`Sign-in codes cannot be emailed, so nobody can sign up or in. ${sent.said}`], warnings }
  passed('A sign-in code is emailed')
  const verified = await ask('POST', '/sign-in/verify', { email, code: checkCode(secret, version) })
  if (typeof verified.body?.token !== 'string') return { problems: [`Nobody can sign in. ${verified.said}`], warnings }
  token = verified.body.token
  if (!verified.body.account.handle) {
    const named = await ask('POST', '/account/handle', { handle: checkHandle(secret) })
    if (named.status !== 200) return { problems: [`Nobody can finish signing up. ${named.said}`], warnings }
  }
  const before = await ask('GET', '/account')
  if (before.status !== 200) return { problems: [`Someone who has signed in cannot see their account. ${before.said}`], warnings }
  const { usable, remainingMicros, freeCreditWait } = before.body
  if (usable) passed(`Someone can sign up, and has credit ($${(remainingMicros / 1_000_000).toFixed(4)} is left of the check's own)`)
  else if (freeCreditWait) warnings.push(`The check got no free credit yet, because of a limit for the day (${freeCreditWait.reason}), and could not ask the models anything.`)
  else problems.push('The check\'s own account has no credit, so it could not ask the models anything. Either the server gave it none, or the checks have used it up.')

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
  const settings = readFileSync(join(ROOT, 'server', 'wrangler.toml'), 'utf8')
  const url = process.env.CHECK_SERVER_URL || settings.match(/^SERVER_URL = "([^"]+)"/m)[1]
  const email = settings.match(/^CHECK_EMAIL = "([^"]+)"/m)?.[1]
  if (!email) { fail('CHECK_EMAIL is empty in server/wrangler.toml, so the check cannot sign in.'); process.exit(1) }
  const { CREDIT_CHART_OPENING, CREDIT_CHAT_OPENING, CREDIT_TITLE_OPENING } = await import('../src/shared/credit-requests.ts')
  info(`Checking ${url} as someone new to Rolla would use it.`)
  const { problems, warnings } = await checkServer({
    url, version, email, secret, passed: ok,
    prompts: { chat: CREDIT_CHAT_OPENING, 'flow charts': CREDIT_CHART_OPENING, 'everything else': CREDIT_TITLE_OPENING },
  })
  // GitHub shows these at the top of the run.
  const mark = (kind, text) => { if (process.env.GITHUB_ACTIONS) console.log(`::${kind}::${text}`) }
  for (const warning of warnings) { warn(warning); mark('warning', warning) }
  for (const problem of problems) { fail(problem); mark('error', problem) }
  if (problems.length) process.exit(1)
  ok('The live server works.')
}
