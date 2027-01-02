#!/usr/bin/env node
// Sends a published release to the Microsoft Store, which has its own copy of Rolla and its own updates
// (.github/workflows/microsoft-store.yml, docs/MICROSOFT_STORE.md). It uses Microsoft's submission API:
// https://learn.microsoft.com/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services
//
//   node scripts/store-submit.mjs --check v1.2.3               says whether the Store needs that version
//   node scripts/store-submit.mjs v1.2.3 <package> <notes.md>  submits it, and waits until Microsoft has taken it
//
//   --again    also when Microsoft turned this same version down before
//   --draft    fills in the submission but doesn't send it. The next run throws it away
//
// A submission starts as a copy of the last published one: the description, pictures, age rating and
// answers in Partner Center stay as they are. Only the package and "What's new" change.
//
// The Store takes one submission at a time and reviews it for hours or days, so a release can find the one
// before still there. It is then not an error: the workflow looks again every few hours, and sends whatever
// is the latest release by then.
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { APP } from './lib/app-config.mjs'
import { fail, info, ok, warn } from './lib/common.mjs'
import { compareVersions } from './previous-release.mjs'

/** With Microsoft, and going on by itself. */
const ON_ITS_WAY = ['CommitStarted', 'PreProcessing', 'Certification', 'Release', 'PendingPublication', 'Publishing']
/** The first checks, which take minutes. After them a person or a machine reviews it, for hours or days. */
const BEING_TAKEN = ['CommitStarted', 'PreProcessing']
const FAILED = ['CommitFailed', 'PreProcessingFailed', 'CertificationFailed', 'ReleaseFailed', 'PublishFailed']
/** The most the Store shows under "What's new in this version". */
export const MAX_NOTES = 1500
// Azure took no larger block in the version of its API that the upload addresses name.
const BLOCK = 4 * 1024 * 1024

const pause = ms => new Promise(done => setTimeout(done, ms))
const page = productId => `https://partner.microsoft.com/dashboard/products/${productId}/overview`

/** The newest version among a submission's packages, as x.y.z; null when it has none. A package just uploaded has only its file name to go by. */
export function submittedVersion(submission) {
  const versions = (submission?.applicationPackages ?? []).filter(item => item.fileStatus !== 'PendingDelete')
    .map(item => /(\d+\.\d+\.\d+)/.exec(item.version || item.fileName || '')?.[1]).filter(Boolean)
  return versions.sort(compareVersions).at(-1) ?? null
}

/** What Microsoft said about a submission, one line each. */
export function complaints(submission) {
  const { errors = [], certificationReports = [] } = submission?.statusDetails ?? {}
  return [...(errors ?? []).map(error => `${error.code}: ${error.details}`), ...(certificationReports ?? []).map(report => `Microsoft's report: ${report.reportUrl}`)]
}

/**
 * What to do about `version`, from the last published submission and the one after it, if there is one.
 * nothing: the Store has it, or is reviewing it. wait: another is being reviewed. stop: someone has to look.
 * submit: go ahead, throwing away the submission in `replaces` first.
 */
export function planFor(version, published, pending, { again = false } = {}) {
  if (pending) {
    const there = submittedVersion(pending), status = pending.status
    const same = there !== null && compareVersions(there, version) >= 0
    if (ON_ITS_WAY.includes(status)) return same ? { action: 'nothing', why: `Microsoft is reviewing ${there} (${status}).` } : { action: 'wait', why: `Microsoft is still reviewing ${there ?? 'another submission'} (${status}). ${version} goes once that is through.` }
    // Only a submission made through the API has an address to upload to. Any other holds what someone typed in
    // Partner Center, which is not ours to throw away.
    if (!pending.fileUploadUrl) return { action: 'stop', why: `There is an unfinished submission in Partner Center that was made there by hand (${status}). Submit it or delete it there.` }
    if (FAILED.includes(status) && same && !again) return { action: 'stop', why: `Microsoft turned down ${there} (${status}).`, details: complaints(pending) }
    return { action: 'submit', replaces: pending.id, why: `It replaces a submission that was never published (${there ?? 'no package'}, ${status}).` }
  }
  const there = submittedVersion(published)
  if (!published) return { action: 'stop', why: 'The app has no published submission to copy. The first one is made by hand in Partner Center.' }
  if (there !== null && compareVersions(there, version) >= 0) return { action: 'nothing', why: `The Store has ${there}.` }
  return { action: 'submit', replaces: null, why: `The Store has ${there ?? 'no version'}.` }
}

/**
 * A release's notes as the Store shows them: plain text, without what is only about the installer from the
 * website, and cut at a whole paragraph where they get too long. They end with where to read all of it.
 */
export function storeNotes(markdown, link) {
  const plain = text => text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|`/g, '')
  const end = `More: ${link}`
  const blocks = markdown.replace(/\r/g, '').split(/\n{2,}/)
    .filter(block => !/SmartScreen/.test(block) && !/^\*\*Full Changelog\*\*/.test(block.trim()))
    .flatMap(block => block.split('\n').filter(line => !/^(#|> \[!)/.test(line)).map(line => plain(line.replace(/^> ?/, '')).trim()).filter(Boolean).join('\n') || [])
    // Each point can be left out by itself.
    .flatMap(block => block.split(/\n(?=[-*] )/).map((text, index) => ({ text: text.replace(/^\* /, '- '), gap: index ? '\n' : '\n\n' })))
  let notes = ''
  for (const { text, gap } of blocks) {
    const next = notes ? notes + gap + text : text
    if (next.length + 2 + end.length > MAX_NOTES) break
    notes = next
  }
  return notes ? `${notes}\n\n${end}` : end
}

/**
 * The price to send along: everything in a submission is replaced by what is sent, and one without a price makes
 * the app free. The Store doesn't always say what it is (it can be set per market, which reads "Base" and isn't
 * taken back), so app.config.json then has to.
 */
function priceOf(submission, price) {
  const given = submission.pricing?.priceId
  if (given && given !== 'Base') return given
  if (!price) throw new Error(`The Store doesn't say what the app costs (${given || 'nothing'}). Set "microsoftStore.price" in app.config.json, such as "Free".`)
  return price
}

/** The submission with the new package in place of every other, the notes in every language, and nothing that waits for a person. */
export function withRelease(submission, fileName, notes, price = APP.microsoftStore?.price) {
  if (!Object.keys(submission.listings ?? {}).length) throw new Error('The submission has no listing. Look at it in Partner Center.')
  const others = (submission.applicationPackages ?? []).filter(item => item.fileStatus !== 'PendingUpload').map(item => ({ ...item, fileStatus: 'PendingDelete' }))
  return {
    ...submission,
    pricing: { ...submission.pricing, priceId: priceOf(submission, price) },
    targetPublishMode: 'Immediate',
    listings: Object.fromEntries(Object.entries(submission.listings).map(([language, listing]) => [language, { ...listing, baseListing: { ...listing.baseListing, releaseNotes: notes } }])),
    applicationPackages: [...others, { fileName, fileStatus: 'PendingUpload', minimumDirectXVersion: 'None', minimumSystemRam: 'None' }],
  }
}

/** Microsoft's submission API for one app, signed in as the Entra application in `credentials`. */
export function storeApi(productId, { tenantId, clientId, clientSecret }, { login = 'https://login.microsoftonline.com', api = 'https://manage.devcenter.microsoft.com', wait = pause } = {}) {
  let token = null
  const signIn = async () => {
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, resource: 'https://manage.devcenter.microsoft.com' })
    const response = await fetch(`${login}/${encodeURIComponent(tenantId)}/oauth2/token`, { method: 'POST', body })
    const answer = await response.json().catch(() => ({}))
    if (!response.ok || !answer.access_token) {
      // Only the number of the error: its text can name the account, and the issue that repeats it is public.
      const number = /AADSTS\d+/.exec(answer.error_description)?.[0] ?? response.status
      const why = { AADSTS7000222: 'The key has expired: make a new one (docs/MICROSOFT_STORE.md).', AADSTS7000215: 'The key is wrong: it must be its value, not its ID.' }[number] ?? 'Check the three MICROSOFT_STORE_ secrets (docs/MICROSOFT_STORE.md).'
      throw new Error(`Signing in to Microsoft failed (${number}). ${why}`)
    }
    // It lasts an hour, and an upload and a wait can take longer.
    return { value: answer.access_token, until: Date.now() + 50 * 60_000 }
  }
  const call = async (method, path = '', body) => {
    for (let attempt = 1; ; attempt++) {
      if (!token || token.until < Date.now()) token = await signIn()
      let response, problem
      try {
        response = await fetch(`${api}/v1.0/my/applications/${productId}${path}`, { method, headers: { Authorization: `Bearer ${token.value}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) })
        const text = await response.text()
        if (response.ok) return text ? JSON.parse(text) : null
        problem = `${response.status} ${text.slice(0, 500)}`
      } catch (error) { problem = error.message }
      // Made twice, a submission would be in its own way; the others can be asked for again.
      if (method === 'POST' || attempt === 5 || (response && response.status < 500 && response.status !== 429)) {
        const access = response && [401, 403].includes(response.status) ? ' The Entra application needs the Manager role, and must have been made in Partner Center (docs/MICROSOFT_STORE.md).' : ''
        throw new Error(`The Store did not answer ${method} ${path || 'the app'}: ${problem}${access}`)
      }
      await wait(attempt * 5_000)
    }
  }
  return {
    app: () => call('GET'),
    submission: id => call('GET', `/submissions/${id}`),
    status: id => call('GET', `/submissions/${id}/status`),
    create: () => call('POST', '/submissions'),
    update: submission => call('PUT', `/submissions/${submission.id}`, submission),
    remove: id => call('DELETE', `/submissions/${id}`),
    commit: id => call('POST', `/submissions/${id}/commit`),
  }
}

/** Uploads a file to the address the Store gave for it, in blocks, each tried again when it fails. */
export async function uploadTo(address, path, { wait = pause } = {}) {
  // The address can hold a bare "+", which would be read as a space.
  const target = address.replaceAll('+', '%2B')
  const put = async (query, body, what) => {
    for (let attempt = 1; ; attempt++) {
      let problem
      try {
        const response = await fetch(`${target}&${query}`, { method: 'PUT', body })
        const text = await response.text()
        if (response.ok) return
        problem = `${response.status} ${text.slice(0, 300)}`
      } catch (error) { problem = error.message }
      if (attempt === 5) throw new Error(`Uploading ${what} failed: ${problem}`)
      await wait(attempt * 3_000)
    }
  }
  const file = await open(path)
  try {
    const { size } = await file.stat()
    const ids = Array.from({ length: Math.ceil(size / BLOCK) }, (_, index) => Buffer.from(String(index).padStart(6, '0')).toString('base64'))
    let next = 0
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < ids.length) {
        const index = next++
        const block = Buffer.alloc(Math.min(BLOCK, size - index * BLOCK))
        await file.read(block, 0, block.length, index * BLOCK)
        await put(`comp=block&blockid=${encodeURIComponent(ids[index])}`, block, `part ${index + 1} of ${ids.length}`)
      }
    }))
    await put('comp=blocklist', `<?xml version="1.0" encoding="utf-8"?><BlockList>${ids.map(id => `<Latest>${id}</Latest>`).join('')}</BlockList>`, 'the list of parts')
  } finally { await file.close() }
}

/** The app in the Store as it is now: its last published submission, and the one after it if there is one. */
async function current(store) {
  const app = await store.app()
  if (app.packageIdentityName !== APP.microsoftStore.identity) throw new Error(`The Store's app is ${app.packageIdentityName}, not ${APP.microsoftStore.identity}: check "microsoftStore" in app.config.json.`)
  const read = item => (item?.id ? store.submission(item.id) : null)
  const [published, pending] = await Promise.all([read(app.lastPublishedApplicationSubmission), read(app.pendingApplicationSubmission)])
  return { published, pending }
}

export async function check(store, version, options) {
  const { published, pending } = await current(store)
  return planFor(version, published, pending, options)
}

/** Submits `packagePath` as `version`. Resolves with the status it was left in. */
export async function submit(store, { version, packagePath, notes, draft = false, again = false }, { wait = pause, polls = 40, say = info } = {}) {
  const fileName = basename(packagePath)
  if (submittedVersion({ applicationPackages: [{ fileName }] }) !== version) throw new Error(`${fileName} is not the package of ${version}.`)
  const plan = await check(store, version, { again })
  if (plan.action !== 'submit') throw new Error(`${version} can't be submitted now. ${plan.why}`)
  const folder = mkdtempSync(join(tmpdir(), 'store-submit-'))
  try {
    // The upload is a zip with the package in it, which is compressed already.
    const archive = join(folder, 'upload.zip')
    const zip = spawnSync('zip', ['-0', '-j', '-q', archive, resolve(packagePath)], { encoding: 'utf8' })
    if (zip.status !== 0) throw new Error(`Making the zip failed: ${zip.error?.message ?? zip.stderr}`)

    if (plan.replaces) { say(plan.why); await store.remove(plan.replaces) }
    const created = await store.create()
    const filled = await store.update(withRelease(created, fileName, notes))
    say(`Uploading ${fileName}.`)
    await uploadTo(filled?.fileUploadUrl ?? created.fileUploadUrl, archive, { wait })
    if (draft) return 'PendingCommit'

    await store.commit(created.id)
    for (let poll = 0, last = ''; ; poll++) {
      const now = await store.status(created.id)
      if (now.status !== last) { say(`The submission is in ${now.status}.`); last = now.status }
      if (FAILED.includes(now.status)) throw new Error([`Microsoft did not take ${version} (${now.status}).`, ...complaints(now)].join('\n'))
      if (!BEING_TAKEN.includes(now.status) || poll === polls) return now.status
      await wait(30_000)
    }
  } finally { rmSync(folder, { recursive: true, force: true }) }
}

/** The app from app.config.json, with the key from the environment. */
function fromEnvironment(env = process.env) {
  if (!APP.microsoftStore?.productId) throw new Error('app.config.json has no "microsoftStore.productId", the Store ID that Partner Center shows.')
  const missing = ['MICROSOFT_STORE_TENANT_ID', 'MICROSOFT_STORE_CLIENT_ID', 'MICROSOFT_STORE_CLIENT_SECRET'].filter(name => !env[name])
  if (missing.length) throw new Error(`Not set: ${missing.join(', ')} (docs/MICROSOFT_STORE.md).`)
  return storeApi(APP.microsoftStore.productId, { tenantId: env.MICROSOFT_STORE_TENANT_ID, clientId: env.MICROSOFT_STORE_CLIENT_ID, clientSecret: env.MICROSOFT_STORE_CLIENT_SECRET })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2)
  const [tag, packagePath, notesPath] = argv.filter(item => !item.startsWith('--'))
  const again = argv.includes('--again'), draft = argv.includes('--draft')
  const output = text => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text) }
  const problem = text => output(`problem<<END_OF_PROBLEM\n${text}\nEND_OF_PROBLEM\n`)
  const summary = text => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`) }
  try {
    if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) throw new Error('Usage: node scripts/store-submit.mjs --check v1.2.3, or node scripts/store-submit.mjs v1.2.3 <package> <notes.md>')
    const version = tag.slice(1), store = fromEnvironment()
    if (argv.includes('--check')) {
      const plan = await check(store, version, { again })
      const why = plan.action === 'stop' ? [plan.why, ...(plan.details ?? []), page(APP.microsoftStore.productId)].join('\n') : plan.why
      // Nothing went wrong in looking, so this is no failure: it would be one every six hours. The issue says it.
      if (plan.action === 'stop') { warn(why); problem(why) } else ok(why)
      summary(`**${APP.name} ${version}:** ${why}`)
      output(`submit=${plan.action === 'submit'}\n`)
    } else {
      if (!packagePath || !notesPath) throw new Error('Name the package and the file with the release notes.')
      const notes = storeNotes(readFileSync(notesPath, 'utf8'), `https://github.com/${process.env.GITHUB_REPOSITORY || APP.repository}/releases/tag/${tag}`)
      const status = await submit(store, { version, packagePath, notes, draft, again })
      const text = draft ? `The submission for ${version} is filled in but not sent. Look at it, without changing it: ${page(APP.microsoftStore.productId)}` : `Microsoft has ${version} (${status}). Once it has passed review, the Store gives it to everyone by itself.`
      ok(text)
      summary(text)
    }
  } catch (error) {
    fail(error.message)
    summary(`**Failed:** ${error.message}`)
    problem(error.message)
    process.exitCode = 1
  }
}
