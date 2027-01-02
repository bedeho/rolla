// Chapters that come by themselves, in Rolla's own window: an instructional added with the box ticked gets
// them once there is credit, and of several added at once, each when it is first opened. OpenAI is a stand-in.
//
//   npm run build && npm run smoke:setup
import { execFile } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, expect, it } from 'vitest'
import { ffmpegBinary } from '../../scripts/lib/common.mjs'
import { removeTemp } from '../helpers/temp'
import { listen, openRolla, says } from '../helpers/window'
import { testServer } from '../server/harness'

const cleanUp: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanUp.splice(0).reverse()) await undo() })

const TITLES = ['Half Guard', 'Mount Escapes', 'Arm Drags', 'Leg Locks', 'Back Takes']

/** A folder for each title, with one video long enough for chapters: a small picture, a frame a second, and subtitles. */
async function longInstructionals(parent: string): Promise<string[]> {
  const minutes = 21
  const time = (seconds: number) => `00:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')},000`
  const subtitles = join(parent, 'talk.srt'); const video = join(parent, 'talk.mp4')
  writeFileSync(subtitles, Array.from({ length: minutes * 6 }, (_, index) => `${index + 1}\n${time(index * 10)} --> ${time(index * 10 + 9)}\nNow we hold the collar and take step ${index}.\n`).join('\n'))
  await promisify(execFile)(ffmpegBinary()!, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=1:duration=${minutes * 60}`, '-i', subtitles, '-map', '0:v', '-map', '1:s', '-c:v', 'mpeg4', '-q:v', '9', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', video])
  return TITLES.map(title => { const folder = join(parent, title); mkdirSync(folder); copyFileSync(video, join(folder, 'Volume 1.mp4')); return folder })
}

it('makes chapters by itself for what is added with the box ticked', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-auto-')); cleanUp.push(() => removeTemp(root))
  const folders = await longInstructionals(root)
  const server = testServer({ now: () => Date.now() })
  let made = 0
  server.respond((_url, init) => {
    const body = String(init.body)
    if (body.includes('You divide the transcript')) { made++; return Response.json(says('{"chapters":[{"line":1,"title":"Collar Grip Basics"},{"line":60,"title":"Scissor Sweep Entry"}]}')) }
    return Response.json(says('{"segments":[]}'))
  })
  const { url } = await listen(server, cleanUp)
  const rolla = await openRolla({ ROLLA_USER_DATA_DIR: join(root, 'data'), ROLLA_CREDITS_URL: url, ROLLA_TEST_PICK: folders.join(delimiter) }, cleanUp)
  const { click, sees, type, evaluate, until } = rolla
  const shot = async (name: string) => {
    if (!process.env.ROLLA_TEST_SHOTS) return
    const { result } = await rolla.send('Page.captureScreenshot', { format: 'png' }) as { result: { data: string } }
    writeFileSync(join(process.env.ROLLA_TEST_SHOTS, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
  const untick = (titles: string[]) => evaluate(`${JSON.stringify(titles)}.forEach(title => document.querySelector('input[aria-label="Import ' + title + '"]').click())`)
  /** Once everything in the library has its transcript: how many of its videos have chapters, by title. */
  const chapters = (count: number) => until(`${count} transcripts never got ready`, async () => evaluate(`(async () => {
    const { instructionals, videos } = await window.rolla.library.list()
    if (videos.filter(video => video.stage === 'ready').length !== ${count}) return null
    return Object.fromEntries(await Promise.all(instructionals.map(async item => [item.title, (await window.rolla.chapters.forInstructional(item.id)).length])))
  })()`) as Promise<Record<string, number> | null>, 60)
  const settled = (what: string, count: number, good: (found: Record<string, number>) => boolean) => until(what, async () => good(await chapters(count)))

  // One is added before there is an account: the box is ticked, and says when it will matter.
  await click('Agree and continue'); await click("Don't share")
  await click('Add instructional', '.setup'); await click('Folder or videos')
  await sees('Generate chapters for long videos')
  await untick(TITLES.slice(1))
  await sees('Sends the transcripts to OpenAI, once AI is set up.', { seconds: 5 })
  await shot('box-before-account')
  await click('Add selected (1)')
  expect(await chapters(1)).toEqual({ 'Half Guard': 0 })
  expect(await evaluate('window.rolla.chapters.makingAll()')).toEqual([])

  // With the account comes the credit, and with that its chapters.
  await click('Finish setup')
  await click('Sign up', '.setup'); await sees('Have one already?')
  await type('ada@example.com'); await click('Email me a code'); await sees('We sent a 6-digit code')
  await type(server.codeFor('ada@example.com')); await click('Continue'); await sees('Choose your handle')
  await type('ada'); await sees('@ada is available'); await click('Create account'); await sees('@ada')
  await settled('The first one got no chapters', 1, found => found['Half Guard'] === 2)
  expect(made).toBe(1)

  // Four at once wait, each for its own opening.
  await click('Instructionals'); await click('Add instructional'); await click('Folder or videos')
  await sees('Sends the transcripts to OpenAI when you first open each one. Uses at most 10% of your free credit.')
  await untick(TITLES.slice(0, 1))
  await shot('box-four')
  await click('Add selected (4)')
  expect(Object.values(await chapters(5)).reduce((sum, count) => sum + count, 0)).toBe(2)
  // The page hears of new videos at most once a second.
  await until('The cards never showed their videos', async () => (await evaluate("document.body.innerText.split('1 video').length - 1")) === 5)
  // On a busy computer the chapters can be begun and done before the page has drawn once. So that it happens here
  // every time, React's drawing, which it asks for over a MessagePort, is held back from the click until they are done.
  await evaluate(`{
    const port = MessagePort.prototype; const post = port.postMessage
    window.heldBack = []
    addEventListener('click', () => { port.postMessage = function (...message) { window.heldBack.push(() => post.apply(this, message)) } }, { capture: true, once: true })
    const stop = window.rolla.chapters.onMaking(({ state, offer }) => {
      if (state !== 'idle' || offer.videos) return
      stop()
      setTimeout(() => { port.postMessage = post; for (const draw of window.heldBack) draw() })
    })
  }`)
  await click('Arm Drags')
  await sees('Scissor Sweep Entry')
  expect(await evaluate('window.heldBack.length'), 'nothing was held back, so this no longer tests a busy computer').toBeGreaterThan(0)
  await shot('opened')
  expect(await chapters(5)).toEqual({ 'Half Guard': 2, 'Mount Escapes': 0, 'Arm Drags': 2, 'Leg Locks': 0, 'Back Takes': 0 })
  expect(made).toBe(2)
  expect(rolla.rendererErrors).toEqual([])
})
