// Sending a release to the Microsoft Store, against a stand-in for Microsoft's submission API.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APP } from '../scripts/lib/app-config.mjs'
import { MAX_NOTES, check, planFor, storeApi, storeNotes, submit, submittedVersion, uploadTo, withRelease } from '../scripts/store-submit.mjs'
import { removeTemp } from './helpers/temp'

const dirs: string[] = []
const servers: Server[] = []
afterEach(() => { for (const dir of dirs.splice(0)) removeTemp(dir); for (const server of servers.splice(0)) server.close() })

const LINK = 'https://github.com/bedeho/rolla/releases/tag/v1.3.0'
const noWait = { wait: async () => undefined }
type Submission = { id: string; status: string; fileUploadUrl?: string; statusDetails?: object; pricing?: { priceId?: string; trialPeriod?: string }; listings: Record<string, { baseListing: Record<string, unknown> }>; applicationPackages: Record<string, unknown>[]; [key: string]: unknown }
const submission = (version: string, status = 'Published', more: Partial<Submission> = {}): Submission => ({
  id: `of-${version}`, status, applicationCategory: 'Sports', pricing: { priceId: 'Free', trialPeriod: 'NoFreeTrial' }, targetPublishMode: 'Manual',
  listings: { 'en-us': { baseListing: { title: 'Rolla', description: 'About Rolla', releaseNotes: 'Older notes' } } },
  applicationPackages: [{ id: '1', fileName: `Rolla-${version}-store.appx`, fileStatus: 'Uploaded', version: `${version}.0` }], ...more,
})

/** Microsoft's side: one app, its submissions, and the place packages are uploaded to. */
async function fakeStore({ published = submission('1.2.0'), pending, afterCommit = ['CommitStarted', 'PreProcessing', 'Certification'], broken = [] }: { published?: Submission; pending?: Submission; afterCommit?: string[]; broken?: string[] } = {}) {
  const calls: string[] = []
  const blocks = new Map<string, Buffer>()
  const state = { pending: pending as Submission | undefined, uploaded: null as Buffer | null, calls, signIn: '' }
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks), url = new URL(request.url!, 'http://store'), base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const send = (code: number, value?: unknown) => { response.statusCode = code; response.end(value === undefined ? '' : JSON.stringify(value)) }
    if (url.pathname === '/upload') {
      if (url.searchParams.get('sig') !== 'a+b') return send(403, 'the signature is wrong')
      calls.push(`upload ${url.searchParams.get('comp')}`)
      if (broken.splice(0, 1).length) return send(500)
      if (url.searchParams.get('comp') === 'block') blocks.set(url.searchParams.get('blockid')!, body)
      else state.uploaded = Buffer.concat([...body.toString().matchAll(/<Latest>(.+?)<\/Latest>/g)].map(match => blocks.get(match[1])!))
      return send(201)
    }
    if (url.pathname === '/tenant/oauth2/token') {
      state.signIn = body.toString()
      return body.toString().includes('client_secret=old') ? send(401, { error_description: "AADSTS7000222: The provided client secret keys for app 'client' are expired. Trace ID: 1" }) : send(200, { access_token: 'token' })
    }
    const path = url.pathname.replace(`/v1.0/my/applications/${APP.microsoftStore!.productId}`, '')
    calls.push(`${request.method} ${path || '/'}`)
    if (request.headers.authorization !== 'Bearer token') return send(401)
    if (request.method === 'GET' && !path) return send(200, { packageIdentityName: APP.microsoftStore!.identity, lastPublishedApplicationSubmission: { id: published.id }, ...(state.pending ? { pendingApplicationSubmission: { id: state.pending.id } } : {}) })
    if (request.method === 'POST' && path === '/submissions') {
      if (state.pending) return send(409, { code: 'InvalidOperation' })
      state.pending = { ...structuredClone(published), id: 'new', status: 'PendingCommit', fileUploadUrl: `${base}/upload?sv=1&sig=a+b` }
      return send(201, state.pending)
    }
    const [, , id, action] = path.split('/')
    const found = id === published.id ? published : state.pending?.id === id ? state.pending : null
    if (!found) return send(404)
    if (action === 'commit') { found.status = 'CommitStarted'; return send(202, { status: found.status }) }
    if (action === 'status') { found.status = afterCommit.shift() ?? found.status; return send(200, { status: found.status, statusDetails: found.status.endsWith('Failed') ? { errors: [{ code: 'InvalidParameterValue', details: 'The package is too old' }], certificationReports: null } : {} }) }
    if (request.method === 'DELETE') { state.pending = undefined; return send(204) }
    if (request.method === 'PUT') { Object.assign(found, JSON.parse(body.toString())); return send(200, found) }
    return send(200, found)
  })
  servers.push(server)
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const store = (clientSecret = 'secret') => storeApi(APP.microsoftStore!.productId!, { tenantId: 'tenant', clientId: 'client', clientSecret }, { login: base, api: base, ...noWait })
  return { base, state, store }
}

function packageFile(version = '1.3.0', content: string | Buffer = 'the package') {
  const dir = mkdtempSync(join(tmpdir(), 'store-submit-test-')); dirs.push(dir)
  const path = join(dir, `Rolla-${version}-store.appx`); writeFileSync(path, content)
  return path
}

describe('what to do about a release', () => {
  const published = submission('1.2.0'), uploadable = { fileUploadUrl: 'https://upload' }
  it('sends it when the Store has an older one', () => {
    expect(planFor('1.3.0', published, null)).toMatchObject({ action: 'submit', replaces: null })
    expect(planFor('1.10.0', submission('1.9.0'), null).action).toBe('submit')
  })
  it('leaves the Store alone when it has that version or a newer one', () => {
    for (const version of ['1.2.0', '1.1.9']) expect(planFor(version, published, null)).toMatchObject({ action: 'nothing' })
  })
  it('never touches what Microsoft is reviewing', () => {
    for (const status of ['CommitStarted', 'PreProcessing', 'Certification', 'Release', 'PendingPublication', 'Publishing']) {
      expect(planFor('1.4.0', published, submission('1.3.0', status, uploadable), { again: true })).toMatchObject({ action: 'wait' })
      expect(planFor('1.3.0', published, submission('1.3.0', status, uploadable))).toMatchObject({ action: 'nothing' })
    }
  })
  it('stops at a submission somebody began in Partner Center', () => {
    expect(planFor('1.3.0', published, submission('1.2.0', 'PendingCommit'), { again: true })).toMatchObject({ action: 'stop' })
  })
  it('replaces one it never finished itself', () => {
    expect(planFor('1.3.0', published, submission('1.3.0', 'PendingCommit', uploadable))).toMatchObject({ action: 'submit', replaces: 'of-1.3.0' })
  })
  it('does not send what was turned down again unless told to, but does send a newer version', () => {
    const refused = submission('1.3.0', 'CertificationFailed', { ...uploadable, statusDetails: { errors: [], certificationReports: [{ date: '2027-01-02', reportUrl: 'https://report' }] } })
    expect(planFor('1.3.0', published, refused)).toMatchObject({ action: 'stop', details: ["Microsoft's report: https://report"] })
    expect(planFor('1.3.0', published, refused, { again: true })).toMatchObject({ action: 'submit', replaces: 'of-1.3.0' })
    expect(planFor('1.3.1', published, refused)).toMatchObject({ action: 'submit', replaces: 'of-1.3.0' })
  })
  it('goes by the packages that stay, also one that was only just uploaded', () => {
    expect(submittedVersion({ applicationPackages: [{ version: '1.9.0.0', fileStatus: 'PendingDelete' }, { fileName: 'Rolla-1.3.0-store.appx', fileStatus: 'PendingUpload' }] })).toBe('1.3.0')
    expect(submittedVersion({ applicationPackages: [] })).toBeNull()
  })
})

describe("the Store's What's new", () => {
  it("is the release's notes as plain text, without what is about the installer", () => {
    const notes = storeNotes('## What is new\n\n- **Charts:** open a [group](https://x.y) of `positions`\n- Chapters show up\n\n> [!WARNING]\n> Windows SmartScreen warns about the installer.\n\n**Full Changelog**: https://x.y/compare', LINK)
    expect(notes).toBe(`- Charts: open a group of positions\n- Chapters show up\n\nMore: ${LINK}`)
  })
  it('stays within what the Store takes, leaving out whole points', () => {
    const notes = storeNotes(Array.from({ length: 60 }, (_, index) => `- Point ${index} ${'x'.repeat(60)}`).join('\n'), LINK)
    expect(notes.length).toBeLessThanOrEqual(MAX_NOTES)
    expect(notes.length).toBeGreaterThan(MAX_NOTES - 150)
    expect(notes.split('\n').filter(line => line.startsWith('- ')).every(line => line.endsWith('x'.repeat(60)))).toBe(true)
    expect(notes.endsWith(`More: ${LINK}`)).toBe(true)
  })
  it('says where to read them when there are none', () => { expect(storeNotes('', LINK)).toBe(`More: ${LINK}`) })
})

describe('the submission', () => {
  it('changes only the package, the notes and when it goes out', () => {
    const before = submission('1.2.0'), after = withRelease(before, 'Rolla-1.3.0-store.appx', 'New')
    expect(after).toEqual({
      ...before, targetPublishMode: 'Immediate',
      listings: { 'en-us': { baseListing: { title: 'Rolla', description: 'About Rolla', releaseNotes: 'New' } } },
      applicationPackages: [{ ...before.applicationPackages[0], fileStatus: 'PendingDelete' }, { fileName: 'Rolla-1.3.0-store.appx', fileStatus: 'PendingUpload', minimumDirectXVersion: 'None', minimumSystemRam: 'None' }],
    })
  })
  it('never guesses a price', () => {
    const priced = (priceId: string | undefined, price?: string) => withRelease(submission('1.2.0', 'PendingCommit', { pricing: { priceId } }), 'x', 'New', price).pricing.priceId
    expect(priced('Tier1012', 'Free')).toBe('Tier1012')
    for (const unsaid of ['Base', '', undefined]) {
      expect(priced(unsaid, 'Free')).toBe('Free')
      // null, because undefined would read app.config.json.
      expect(() => priced(unsaid, null as unknown as string)).toThrow(/what the app costs/)
    }
  })
})

// The package is zipped with the zip command, which the workflow's Linux has and Windows doesn't.
describe.skipIf(process.platform === 'win32')('sending a release', () => {
  const release = (packagePath: string) => ({ version: '1.3.0', packagePath, notes: 'New' })
  const quiet = { ...noWait, say: () => undefined }

  it('uploads the package, commits, and waits until Microsoft has taken it', async () => {
    const { state, store } = await fakeStore()
    expect(await submit(store(), release(packageFile()), quiet)).toBe('Certification')
    expect(state.calls).toEqual(['GET /', 'GET /submissions/of-1.2.0', 'POST /submissions', 'PUT /submissions/new', 'upload block', 'upload blocklist', 'POST /submissions/new/commit', ...Array(3).fill('GET /submissions/new/status')])
    expect(Object.fromEntries(new URLSearchParams(state.signIn))).toEqual({ grant_type: 'client_credentials', client_id: 'client', client_secret: 'secret', resource: 'https://manage.devcenter.microsoft.com' })
    expect(state.uploaded!.subarray(0, 2).toString()).toBe('PK')
    expect(state.uploaded!.includes('Rolla-1.3.0-store.appx')).toBe(true)
    expect(state.uploaded!.includes('the package')).toBe(true)
    expect(state.pending!.listings['en-us'].baseListing.releaseNotes).toBe('New')
  })
  it('only fills it in as a draft, and the next run starts over', async () => {
    const { state, store } = await fakeStore()
    await submit(store(), { ...release(packageFile()), draft: true }, quiet)
    expect(state.calls.some(call => call.endsWith('/commit'))).toBe(false)
    expect(await submit(store(), release(packageFile()), quiet)).toBe('Certification')
    expect(state.calls).toContain('DELETE /submissions/new')
  })
  it('says what Microsoft had against it', async () => {
    const { store } = await fakeStore({ afterCommit: ['CommitStarted', 'CommitFailed'] })
    await expect(submit(store(), release(packageFile()), quiet)).rejects.toThrow(/CommitFailed[^]*The package is too old/)
  })
  it('changes nothing while another is being reviewed, or for the wrong package', async () => {
    const { state, store } = await fakeStore({ pending: submission('1.2.5', 'Certification', { fileUploadUrl: 'https://upload' }) })
    await expect(submit(store(), release(packageFile()), quiet)).rejects.toThrow(/still reviewing 1\.2\.5/)
    await expect(submit(store(), release(packageFile('1.2.9')), quiet)).rejects.toThrow(/not the package of 1\.3\.0/)
    expect(state.calls.every(call => call.startsWith('GET'))).toBe(true)
  })
})

describe('talking to Microsoft', () => {
  it('uploads a large file in parts that fit together, trying a failed one again', async () => {
    const { base, state } = await fakeStore({ broken: ['once', 'twice'] })
    const content = Buffer.alloc(9 * 1024 * 1024 + 5, 'abcdefg')
    await uploadTo(`${base}/upload?sv=1&sig=a+b`, packageFile('1.3.0', content), noWait)
    expect(state.calls.length).toBe(3 + 1 + 2)
    expect(state.uploaded!.equals(content)).toBe(true)
  })
  it('says so when the key has expired, without the account it is for', async () => {
    const { store } = await fakeStore()
    await expect(check(store('old'), '1.3.0')).rejects.toThrow(/^Signing in to Microsoft failed \(AADSTS7000222\)\. The key has expired: make a new one \(docs\/MICROSOFT_STORE\.md\)\.$/)
  })
})
