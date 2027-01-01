// Someone's first minutes with Rolla, clicked through in its own window: the notice, an instructional
// added, signing up with the code from the email, a first question and a flow chart. The app is the
// build in out/, started as npm start does with an empty data folder; the server is the credits server's
// real code with its shipped settings, on an address of this computer. Only OpenAI, the email and the
// system's file picker are stand-ins, so nothing is spent and nothing is sent.
//
//   npm run build && npm run smoke:setup
//
// ../server/signup-to-chart.test.ts checks the same without a window, down to every charge.
import { existsSync, mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { launchApp } from '../../scripts/lib/app-driver.mjs'
import { ROOT, electronBinary, ffmpegBinary } from '../../scripts/lib/common.mjs'
import { createDemoInstructional, DEMO_INSTRUCTIONAL_TITLE } from '../../scripts/lib/demo-library'
import { handle } from '../../server/src/app'
import { CREDIT_CHART_OPENING, CREDIT_CHAT_OPENING } from '../../src/shared/credit-requests'
import { responsesStream } from '../fake-responses'
import { removeTemp } from '../helpers/temp'
import { CHART, CHART_REPLIES, chartReplies } from '../server/chart-replies'
import { testServer } from '../server/harness'

const cleanUp: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanUp.splice(0).reverse()) await undo() })

const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

/** Puts the server on an address of this computer, and keeps what it was asked. */
async function listen(server: ReturnType<typeof testServer>): Promise<{ url: string; asked: string[] }> {
  const asked: string[] = []
  const http = createServer(async (incoming, reply) => {
    const { method = 'GET', url = '/' } = incoming
    asked.push(`${method} ${url}`)
    const body: Buffer[] = []
    for await (const piece of incoming) body.push(piece as Buffer)
    const request = new Request(`https://rolla.test${url}`, { method, headers: incoming.headers as Record<string, string>, body: body.length ? Buffer.concat(body) : undefined })
    request.headers.set('CF-Connecting-IP', '203.0.113.7')
    const response = await handle(request, server.deps)
    reply.writeHead(response.status, Object.fromEntries(response.headers))
    for await (const piece of response.body ?? []) reply.write(piece)
    reply.end()
  })
  await new Promise<void>(ready => http.listen(0, '127.0.0.1', ready))
  cleanUp.push(() => { http.closeAllConnections(); http.close() })
  return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, asked }
}

/** A whole reply of OpenAI's that says `text`. */
const says = (text: string) => ({
  id: 'resp_1', created_at: 0, model: 'gpt', status: 'completed',
  output: [{ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 100, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1100 },
})

/**
 * In the page: the middle of the button that says `label`, once a click there would reach it. A string says
 * what is in the way. One that says just that comes before one that only begins with it. The page then
 * keeps whether that button was clicked, in `window.reached`.
 */
const FIND = (label: string, within: string) => `(() => {
  const label = ${JSON.stringify(label.toLowerCase())}
  // In lower case: some labels are only shown in capitals. By its title too: the top bar shows some only as
  // icons where it is short of room, as it is on Windows, whose window buttons are in it.
  const names = button => [button.getAttribute('aria-label') ?? button.innerText, button.title].map(name => name.replace(/\\s+/g, ' ').trim().toLowerCase())
  const all = [...document.querySelectorAll(${JSON.stringify(within)} + ' button')].filter(button => button.getClientRects().length)
  const found = all.find(button => names(button).includes(label)) ?? all.find(button => names(button).some(name => name.startsWith(label)))
  if (!found) return 'there is none'
  if (found.disabled) return 'it is disabled'
  found.scrollIntoView({ block: 'nearest' })
  const { x, y, width, height } = found.getBoundingClientRect()
  const at = { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
  const top = document.elementFromPoint(at.x, at.y)
  if (!found.contains(top)) return 'it is covered by ' + (top?.className || top?.tagName || 'nothing')
  window.reached = false
  found.addEventListener('click', () => { window.reached = true }, { capture: true, once: true })
  return at
})()`

/** Rolla's window, used with the mouse and the keyboard, waiting for each thing as a person would. */
async function openRolla(env: Record<string, string>) {
  // Electron shows a message on the screen, and waits, when there is no app to start.
  if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) throw new Error('There is no build to test. Run npm run build first.')
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ELECTRON_|VITEST|OPENAI_|NODE_ENV$|NODE_OPTIONS$)/.test(name)))
  const app = await launchApp(electronBinary(), {
    ...inherited, ROLLA_DISABLE_UPDATES: '1',
    // Off the screen of whoever runs it, except in CI, as in the other launch tests.
    ...(process.env.CI ? {} : { ROLLA_HIDE_WINDOW: process.env.ROLLA_HIDE_WINDOW ?? '1' }),
    ...env,
  }, {
    // Neither the keychain nor the keyring of whoever runs it is touched, or asks them anything.
    args: ['--require', join(ROOT, 'scripts', 'lib', 'pick-folder.cjs'), ROOT, '--use-mock-keychain', '--password-store=basic'],
  })
  cleanUp.push(async () => {
    const gone = new Promise(done => app.child.once('exit', done))
    if (app.child.exitCode !== null || app.child.signalCode !== null) return
    app.child.kill()
    if (await Promise.race([gone, pause(20_000).then(() => 'still there')]) === 'still there') { app.child.kill('SIGKILL'); await gone }
  })
  // The same page on every computer, however small its screen: the top bar drops labels it has no room for.
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 0, mobile: false })
  const text = (within = 'body') => app.evaluate(`document.querySelector(${JSON.stringify(within)})?.innerText ?? ''`) as Promise<string>
  /** Asks until `good` has an answer, and otherwise fails with what the window shows. */
  const until = async <T>(what: string, good: () => Promise<T | false | null | undefined>, seconds = 20): Promise<T> => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(100)) { const answer = await good(); if (answer) return answer }
    throw new Error(`${what}. After ${seconds} seconds the window showed:\n${await text()}\n\nThe app said:\n${app.output().slice(-3000)}`)
  }
  return {
    rendererErrors: app.rendererErrors,
    sees: (words: string, { within = 'body', seconds = 20 } = {}) => until(`“${words}” never appeared`, async () => (await text(within)).includes(words), seconds),
    /**
     * Clicks the button that says `label`, once it is there, enabled, still and on top. Tries again if the
     * button moved as it was clicked: the top bar rearranges itself when what is in it changes.
     */
    async click(label: string, within = 'body') {
      let last: unknown; let reason: unknown
      await until(`“${label}” could not be clicked`, async () => {
        const found = await app.evaluate(FIND(label, within)) as { x: number; y: number } | string
        const still = JSON.stringify(found) === JSON.stringify(last)
        last = found
        if (typeof found === 'string') { reason = found; return false }
        if (!still) { reason = 'it is moving'; return false }
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...found, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
        reason = 'it moved away as it was clicked'
        return await app.evaluate('window.reached') as boolean
      }).catch((error: Error) => { throw new Error(`${error.message}\n\nThe button: ${String(reason)}.`) })
    },
    type: (words: string) => app.send('Input.insertText', { text: words }),
    focus: (field: string) => app.evaluate(`document.querySelector(${JSON.stringify(field)}).focus()`),
  }
}

it('takes someone new from the first screen to a flow chart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-setup-')); cleanUp.push(() => removeTemp(root))
  const folder = await createDemoInstructional(join(root, 'videos'), { ffmpeg: ffmpegBinary(), speak: false })
  const server = testServer({ now: () => Date.now() })
  const chart = chartReplies()
  const answer = 'Break their posture, post on your far hand, and drive your hips into them.'
  const [later, laterAnswer] = ['How do I keep their posture broken?', 'Pull with your knees, not with your arms.']
  const unexpected: string[] = []
  server.respond((_url, init) => {
    const body = String(init.body)
    if (body.includes(CREDIT_CHART_OPENING)) return chart()
    if (body.includes(CREDIT_CHAT_OPENING)) return responsesStream(says(body.includes(later) ? laterAnswer : answer), 'gpt-6.1-terra')
    // What the app asks for by itself: the conversation's title, and questions about the video that plays.
    if (body.includes('BJJ analysis title')) return Response.json(says('The hip bump sweep'))
    if (body.includes('quick comprehension checks')) return Response.json(says('{"segments":[]}'))
    unexpected.push(body.slice(0, 600))
    return new Response('{"error":{"message":"Not in this test."}}', { status: 400 })
  })
  const { url, asked } = await listen(server)

  const rolla = await openRolla({ ROLLA_USER_DATA_DIR: join(root, 'data'), ROLLA_CREDITS_URL: url, ROLLA_TEST_PICK: folder })
  const { click, sees, type, focus } = rolla

  // Nothing is sent to the server before the disclaimer is agreed to.
  await sees('Before you start')
  expect(asked).toEqual([])
  await click('Agree and continue')
  await click("Don't share")

  // Get started. Nobody has signed up, so the server has still not been asked anything.
  await sees('Create your Rolla account')
  expect(asked).toEqual([])

  // An instructional is added from this computer, and transcribed from its subtitles.
  await click('Add instructional', '.setup')
  await click('Folder or videos')
  await click('Add selected (1)')
  await click('Finish setup')
  await sees('2 videos ready', { seconds: 60 })

  // They sign up with the code that is emailed to them, and a handle.
  await click('Sign up', '.setup')
  await sees('Have one already?')
  // Not the address they meant to use, as they find out one step later.
  await type('ada@old.example.com')
  await click('Email me a code')
  await sees('We sent a 6-digit code to ada@old.example.com')
  await type(server.codeFor('ada@old.example.com'))
  await click('Continue')
  await sees('Choose your handle')
  await click('Use another address')
  await sees('Have one already?')
  await type('ada@example.com')
  await click('Email me a code')
  await sees('We sent a 6-digit code to ada@example.com')
  await type(server.codeFor('ada@example.com'))
  await click('Continue')
  await sees('Choose your handle')
  await type('ada')
  await sees('@ada is available')
  await click('Create account')
  await sees('@ada · 100% left')

  // The last step: a first question, and its answer.
  await click('Ask', '.setup')
  await sees(answer)

  // The flow chart, from its button to the finished drawing.
  await click('Instructionals')
  await click(DEMO_INSTRUCTIONAL_TITLE)
  await click('Flowcharts', '.watch-side-tabs')
  await click('Make the flow chart')
  await sees(CHART.title, { within: '.watch-flowcharts', seconds: 60 })
  for (const { name } of [...CHART.states, ...CHART.actions]) await sees(name, { within: '.watch-flowcharts' })

  // They sign out, and ask something all the same. Signing in, on the way, is all it takes to get the answer.
  await click('Free credit: 43% left')
  await click('Your account')
  await click('Sign out')
  await sees('Pays for your first answers')
  await click('Close')
  await click('Conversations')
  await click('Start Conversation')
  await focus('.composer textarea')
  await type(later)
  await click('Send')
  await sees('Sign up to get your answer')
  await type('ada@example.com')
  await click('Email me a code')
  await sees('We sent a 6-digit code to ada@example.com')
  await type(server.codeFor('ada@example.com'))
  await click('Continue')
  await sees(laterAnswer)

  // One account was made, it is theirs, and it paid for everything: the free credit, less two questions,
  // their titles, the quiz and the chart's four steps. The meter in the top bar shows what is left.
  await server.settle()
  const accounts = server.raw.prepare('SELECT id, email, handle, credit_micros AS left FROM accounts WHERE handle IS NOT NULL').all() as Array<{ id: string }>
  expect(accounts).toEqual([{ id: expect.any(String), email: 'ada@example.com', handle: 'ada', left: 437_040 }])
  const byAmount = (amounts: number[]) => amounts.sort((a, b) => a - b)
  expect(byAmount(server.ledger(accounts[0].id).map(({ delta }) => delta))).toEqual(byAmount([1_000_000, -1_500, -1_500, -320, -320, -320, ...CHART_REPLIES.map(({ costs }) => -costs)]))
  await sees('43%', { within: '.credit-meter' })

  expect(unexpected).toEqual([])
  expect(rolla.rendererErrors).toEqual([])
})
