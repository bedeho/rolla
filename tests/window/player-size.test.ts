// The Watch page's picture, in Rolla's own window: all of it is seen whatever the window's shape. In a window
// wider than the picture it was once as wide as the player and cut off at the bottom.
//
//   npm run build && npm run smoke:setup
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ffmpegBinary } from '../../scripts/lib/common.mjs'
import { LESSONS, createDemoInstructional } from '../../scripts/lib/demo-library'
import disclaimer from '../../scripts/lib/disclaimer.cjs'
import { removeTemp } from '../helpers/temp'
import { openRolla } from '../helpers/window'

const cleanUp: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanUp.splice(0).reverse()) await undo() })

it('shows the whole picture in a window of any shape', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-player-')); cleanUp.push(() => removeTemp(root))
  const folder = await createDemoInstructional(join(root, 'videos'), { ffmpeg: ffmpegBinary(), speak: false })
  const data = join(root, 'data')
  disclaimer.agreeToDisclaimer(data)
  const { click, evaluate, sees, send, until, rendererErrors } = await openRolla({ ROLLA_USER_DATA_DIR: data, ROLLA_CREDITS_URL: 'http://127.0.0.1:9' }, cleanUp)

  // Rolla opens on Get started, which comes up by itself.
  await until('Get started never opened', () => evaluate("Boolean(document.querySelector('.start-page'))"))
  const files = [join(folder, LESSONS[0].file)]
  await evaluate(`window.rolla.library.createInstructional('Closed guard').then(made => window.rolla.library.importFiles(made.id, ${JSON.stringify(files)}))`)
  await click('Instructionals')
  // Its card plays it once it lists the video, and asks for videos until then.
  await sees('1 video', { within: '.videos-page' })
  await click('Closed guard', '.videos-page')
  await until('The video never played', () => evaluate("Boolean(document.querySelector('.player video.ready'))"), 30)
  await evaluate("document.querySelector('.player video').pause(); document.querySelector('.player button[aria-label=\"Wide mode\"]').click()")

  const size = (width: number, height: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false })
  /** The box the picture is fitted into, next to the player it has to be all inside of. */
  const boxes = () => evaluate(`(() => {
    const box = element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height].map(Math.round) }
    const video = document.querySelector('.player video')
    return { player: box(document.querySelector('.player')), video: box(video), fit: getComputedStyle(video).objectFit }
  })()`) as Promise<{ player: number[]; video: number[]; fit: string }>
  for (const [width, height] of [[2000, 820], [1440, 900], [1000, 1300]]) {
    await size(width, height)
    await until(`The player never got as wide as a window of ${width} × ${height}`, async () => (await boxes()).player[2] > width - 120, 5)
    const { player, video, fit } = await boxes()
    expect({ video, fit }, `in a window of ${width} × ${height}`).toEqual({ video: player, fit: 'contain' })
  }
  expect(rendererErrors).toEqual([])
})
