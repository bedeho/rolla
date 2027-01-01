// Files dragged over the Instructionals page, in Rolla's own window: the page asks for them for as long as
// they are over it, and no longer. It once kept asking after they had left, over everything on the page.
//
//   npm run build && npm run smoke:setup
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { launchApp } from '../../scripts/lib/app-driver.mjs'
import { ROOT, electronBinary } from '../../scripts/lib/common.mjs'
import disclaimer from '../../scripts/lib/disclaimer.cjs'
import { removeTemp } from '../helpers/temp'

const cleanUp: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanUp.splice(0).reverse()) await undo() })

it('asks for dragged files only while they are over the page', async () => {
  const data = mkdtempSync(join(tmpdir(), 'rolla-drop-')); cleanUp.push(() => removeTemp(data))
  disclaimer.agreeToDisclaimer(data)
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ELECTRON_|VITEST|OPENAI_|NODE_ENV$|NODE_OPTIONS$)/.test(name)))
  const app = await launchApp(electronBinary(), {
    ...inherited, ...(process.env.CI ? {} : { ROLLA_HIDE_WINDOW: process.env.ROLLA_HIDE_WINDOW ?? '1' }),
    ROLLA_DISABLE_UPDATES: '1', ROLLA_USER_DATA_DIR: data, ROLLA_CREDITS_URL: 'http://127.0.0.1:9',
  }, { args: [ROOT, '--use-mock-keychain', '--password-store=basic'] })
  cleanUp.push(async () => { const gone = new Promise(done => app.child.once('exit', done)); app.child.kill('SIGKILL'); await gone })
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 0, mobile: false })

  // An instructional, as the page is only there with one.
  await app.evaluate("window.rolla.library.createInstructional('Closed guard')")
  const opened = `(() => {
    ;[...document.querySelectorAll('button.nav')].find(button => button.innerText.startsWith('Instructionals'))?.click()
    return Boolean(document.querySelector('.videos-page .instructional-cover-frame'))
  })()`
  await expect.poll(() => app.evaluate(opened), { timeout: 20_000 }).toBe(true)

  const drag = (type: string, x: number, y: number) => app.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: [join(ROOT, 'README.md')], dragOperationsMask: 1 } })
  const asks = (wanted: boolean) => expect.poll(() => app.evaluate("getComputedStyle(document.querySelector('.videos-page'), '::after').content.includes('Drop videos')"), { timeout: 5_000 }).toBe(wanted)
  const overPage = async () => { await drag('dragEnter', 700, 400); await drag('dragOver', 700, 400); await asks(true) }

  // Over other things on the page, then out of the window. The protocol has no way to leave it, so this sends
  // the page what macOS does: whatever was under the files is told that they left for nothing else.
  await overPage()
  await drag('dragOver', 200, 300); await drag('dragOver', 900, 700); await asks(true)
  await app.evaluate("document.elementFromPoint(900, 700).dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null }))"); await asks(false)

  // To the top bar, which takes no files.
  await overPage()
  await drag('dragOver', 700, 20); await asks(false)

  // Ended without a word to the page, as dragCancel does it: until the mouse moves again.
  await overPage()
  await drag('dragCancel', 700, 400)
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 500, button: 'none' }); await asks(false)

  expect(app.rendererErrors).toEqual([])
})
