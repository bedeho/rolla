// The Watch page's picture, in Rolla's own window: all of it is seen whatever the window's shape. In a window
// wider than the picture it was once as wide as the player and cut off at the bottom.
//
//   npm run build && npm run smoke:setup
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { launchApp } from '../../scripts/lib/app-driver.mjs'
import { ROOT, electronBinary, ffmpegBinary } from '../../scripts/lib/common.mjs'
import { LESSONS, createDemoInstructional } from '../../scripts/lib/demo-library'
import disclaimer from '../../scripts/lib/disclaimer.cjs'
import { removeTemp } from '../helpers/temp'

const cleanUp: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanUp.splice(0).reverse()) await undo() })

it('shows the whole picture in a window of any shape', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-player-')); cleanUp.push(() => removeTemp(root))
  const folder = await createDemoInstructional(join(root, 'videos'), { ffmpeg: ffmpegBinary(), speak: false })
  const data = join(root, 'data')
  disclaimer.agreeToDisclaimer(data)
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ELECTRON_|VITEST|OPENAI_|NODE_ENV$|NODE_OPTIONS$)/.test(name)))
  const app = await launchApp(electronBinary(), {
    ...inherited, ...(process.env.CI ? {} : { ROLLA_HIDE_WINDOW: process.env.ROLLA_HIDE_WINDOW ?? '1' }),
    ROLLA_DISABLE_UPDATES: '1', ROLLA_USER_DATA_DIR: data, ROLLA_CREDITS_URL: 'http://127.0.0.1:9',
  }, { args: [ROOT, '--use-mock-keychain', '--password-store=basic'] })
  cleanUp.push(async () => { const gone = new Promise(done => app.child.once('exit', done)); app.child.kill('SIGKILL'); await gone })
  const size = (width: number, height: number) => app.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false })
  await size(1440, 900)

  const files = [join(folder, LESSONS[0].file)]
  await app.evaluate(`window.rolla.library.createInstructional('Closed guard').then(made => window.rolla.library.importFiles(made.id, ${JSON.stringify(files)}))`)
  await expect.poll(() => app.evaluate(`(() => {
    if (document.querySelector('.player video.ready')) return true
    const name = document.querySelector('.instructional-name')
    if (name) name.click()
    else [...document.querySelectorAll('button.nav')].find(button => button.innerText.startsWith('Instructionals'))?.click()
    return false
  })()`), { timeout: 30_000, interval: 500 }).toBe(true)
  await app.evaluate("document.querySelector('.player video').pause(); document.querySelector('.player button[aria-label=\"Wide mode\"]').click()")

  /** The box the picture is fitted into, next to the player it has to be all inside of. */
  const boxes = () => app.evaluate(`(() => {
    const box = element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height].map(Math.round) }
    const video = document.querySelector('.player video')
    return { player: box(document.querySelector('.player')), video: box(video), fit: getComputedStyle(video).objectFit }
  })()`) as Promise<{ player: number[]; video: number[]; fit: string }>
  for (const [width, height] of [[2000, 820], [1440, 900], [1000, 1300]]) {
    await size(width, height)
    await expect.poll(async () => (await boxes()).player[2], { timeout: 5_000 }).toBeGreaterThan(width - 120)
    const { player, video, fit } = await boxes()
    expect({ video, fit }, `in a window of ${width} × ${height}`).toEqual({ video: player, fit: 'contain' })
  }
  expect(app.rendererErrors).toEqual([])
})
