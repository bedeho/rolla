// Someone's first minutes with Rolla, clicked through in its own window: the notice, an instructional
// added, signing up with the code from the email, a first question and a flow chart. The app is the
// build in out/, started as npm start does with an empty data folder; the server is the credits server's
// real code with its shipped settings, on an address of this computer. Only OpenAI, the email and the
// system's file picker are stand-ins, so nothing is spent and nothing is sent.
//
//   npm run build && npm run smoke:setup
//
// ../server/signup-to-chart.test.ts checks the same without a window, down to every charge.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ffmpegBinary } from '../../scripts/lib/common.mjs'
import { createDemoInstructional, DEMO_INSTRUCTIONAL_TITLE } from '../../scripts/lib/demo-library'
import { CREDIT_CHART_OPENING, CREDIT_CHAT_OPENING } from '../../src/shared/credit-requests'
import { responsesStream } from '../fake-responses'
import { removeTemp } from '../helpers/temp'
import { listen, openRolla, says } from '../helpers/window'
import { CHART, CHART_REPLIES, chartReplies } from '../server/chart-replies'
import { testServer } from '../server/harness'

const cleanUp: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanUp.splice(0).reverse()) await undo() })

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
  const { url, asked } = await listen(server, cleanUp)

  const rolla = await openRolla({ ROLLA_USER_DATA_DIR: join(root, 'data'), ROLLA_CREDITS_URL: url, ROLLA_TEST_PICK: folder }, cleanUp)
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
