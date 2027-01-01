// What someone new to Rolla does first, in one go: they sign up with an emailed code and a handle, which
// gives them their free credit, and the credit pays for a whole flow chart. The app's
// real code runs against the server's real code and shipped settings; only OpenAI and the email are
// faked. The tests of each part are beside this one, in ../rolla-credit.test.ts and in
// ../chart-agent.test.ts, and ../window/setup.test.ts does the same by clicking through the app. It is in
// this folder because the server's deploy runs these tests first (.github/workflows/server.yml).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { handle } from '../../server/src/app'
import { LESSONS, SECONDS_PER_LINE } from '../../scripts/lib/demo-library'
import { replyMicros, type AgentRequest } from '../../src/main/chart-agent/agent'
import { ChartMaker } from '../../src/main/chart-maker'
import { AppDatabase } from '../../src/main/database'
import { OpenAIAccess } from '../../src/main/openai-access'
import { RollaCredit, SIGNED_OUT } from '../../src/main/rolla-credit'
import { apiAvailability } from '../../src/shared/api-key'
import { removeTemp } from '../helpers/temp'
import { CHART, CHART_REPLIES, chartReplies } from './chart-replies'
import { testServer } from './harness'

const cleanUp: Array<() => void> = []
afterEach(() => { cleanUp.splice(0).reverse().forEach(undo => undo()); vi.unstubAllGlobals() })

it('signs someone new up, gives them free credit, and makes a whole flow chart with it', async () => {
  const server = testServer()
  server.respond(chartReplies())
  // The app may reach the Rolla server and nothing else: OpenAI is only ever asked by the server.
  let asks = 0
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    if (!request.url.startsWith('https://rolla.test/')) throw new Error(`The app asked ${request.url}`)
    request.headers.set('CF-Connecting-IP', '203.0.113.7')
    asks += 1
    return handle(request, server.deps)
  })

  // Rolla as src/main/index.ts puts it together, on a computer with no key and no session.
  const root = mkdtempSync(join(tmpdir(), 'rolla-signup-')); cleanUp.push(() => removeTemp(root))
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const saved: Array<string | null> = []
  const credit = new RollaCredit({ url: 'https://rolla.test', loadToken: async () => null, saveToken: async token => { saved.push(token) }, onChange: () => undefined })
  const openai = new OpenAIAccess(() => null, error => credit.noteFailure(error), credit)
  const access = () => apiAvailability({ state: 'missing' }, credit.current())
  const maker = new ChartMaker({
    db, folder: join(root, 'chart-runs'), availability: async () => access(), failed: error => openai.failed(error),
    ask: (request, signal) => openai.request(request, signal),
    description: () => 'About the closed guard.', fileState: async () => 'local', emit: () => undefined, keep: (id, shown) => db.addChart(id, shown),
  })
  cleanUp.push(() => maker.shutdown())

  // Rolla opens for the first time. Nobody is signed in, so the server is asked nothing and nothing can be made.
  await credit.refresh()
  expect(credit.current()).toEqual({ state: 'signed-out' })
  expect(access()).toMatchObject({ usable: false, fix: 'sign-up' })
  await expect(openai.ready()).rejects.toThrow(SIGNED_OUT)
  expect(asks).toBe(0)

  // They sign up. The code reaches the address they gave, and a wrong one gets nobody in.
  const email = 'ada@example.com'
  await credit.requestSignInCode(email)
  const code = server.codeFor(email)
  expect(code).toMatch(/^\d{6}$/)
  await expect(credit.signIn(email, code === '000000' ? '000001' : '000000')).rejects.toThrow('That code is not right')
  expect(server.account('ada')).toBeUndefined()
  expect(await credit.signIn(email, code)).toEqual({ state: 'needs-handle', email })
  expect(saved).toEqual([expect.any(String)])
  // The handle finishes it, and brings the credit. Names kept for Rolla itself are nobody's.
  expect(await credit.handleFree('rolla')).toBe(false)
  await expect(credit.setHandle('rolla')).rejects.toThrow('@rolla is taken')
  expect(access()).toMatchObject({ usable: false, fix: 'sign-up' })
  expect(await credit.handleFree('ada')).toBe(true)
  await credit.setHandle('ada')
  expect(credit.current()).toMatchObject({ state: 'ready', account: { remainingMicros: 1_000_000, grantedMicros: 1_000_000, usable: true, email, handle: 'ada' } })
  expect(access()).toMatchObject({ usable: true, source: 'credit' })

  // The demo's first lesson, transcribed. Its file isn't there, so its pictures are black, but they are pictures.
  const { id } = db.createInstructional('Closed Guard Fundamentals')
  const { lines } = LESSONS[0]
  const video = db.createVideo({ instructionalId: id, title: 'Volume 1', sourcePath: join(root, '1.mp4'), sourceSize: 1, sourceMtimeMs: 1 })
  db.updateVideo(video.id, { durationMs: lines.length * SECONDS_PER_LINE * 1000, stage: 'ready' })
  db.replaceTranscript(video.id, 'embedded_subtitles', 'en', lines.map((text, line) => ({ startMs: line * SECONDS_PER_LINE * 1000, endMs: (line + 1) * SECONDS_PER_LINE * 1000, text, language: 'en' })))

  // The button is pressed.
  expect(maker.start(id).state).toBe('working')
  await maker.idle()
  await server.settle()
  expect(maker.making(id)).toMatchObject({ state: 'idle', message: null })
  expect(db.charts(id).map(kept => kept.shown)).toEqual([{ version: 1, chart: CHART, videos: { v1: { id: video.id, title: 'Volume 1' } } }])

  // Every step went to OpenAI from the server, with its key, on the model and effort charts have.
  const account = server.account('ada')
  expect(server.sent.map(({ url, init }) => [url, new Headers(init.headers).get('authorization')])).toEqual(CHART_REPLIES.map(() => ['https://api.openai.com/v1/responses', 'Bearer sk-server-key']))
  const asked = server.sent.map(({ init }) => JSON.parse(String(init.body)) as AgentRequest)
  for (const request of asked) expect(request).toMatchObject({ model: 'gpt-6.2-sol', reasoning: { effort: 'medium' }, safety_identifier: account.id })
  // By the last one, OpenAI has been sent the pictures it asked for, its own thinking, and the app's correction.
  const { input } = asked.at(-1)!
  expect(JSON.stringify(input).match(/"image_url":"data:image\/jpeg;base64,/g)).toHaveLength(3)
  expect(input.filter(item => item.type === 'reasoning')).toHaveLength(3)
  expect(JSON.stringify(input.at(-1))).toContain('ends after the video')

  // Each step was charged once, at its price, and there is credit left for questions.
  expect(server.ledger(account.id).map(({ kind, delta }) => [kind, delta])).toEqual([['signup_grant', 1_000_000], ...CHART_REPLIES.map(({ costs }) => ['usage', -costs])])
  expect(account.credit_micros).toBe(441_000)
  // The app, which stops a chart that costs too much, counts the same as the server.
  expect(CHART_REPLIES.map(({ usage }) => replyMicros(usage))).toEqual(CHART_REPLIES.map(({ costs }) => costs))
  await vi.waitFor(() => expect(credit.current()).toMatchObject({ state: 'ready', account: { remainingMicros: 441_000, usable: true } }))
})
