import { describe, expect, it, vi } from 'vitest'
import { PREVIEW_RETRY_MS, PREVIEW_SHEET_MS, PreviewStore, previewPlace, previewSheets, type PreviewImage, type PreviewRequest } from '../src/shared/timeline-preview'

const SHEET: PreviewImage = { url: 'sheet', width: 1200, height: 675 }
const FRAME: PreviewImage = { url: 'frame', width: 640, height: 360 }
const settle = () => new Promise<void>(resolve => { setTimeout(resolve) })

/** A store over a video of ten sheets, whose requests are answered by `answer`. */
function setUp(answer: (request: PreviewRequest) => PreviewImage | null | Promise<PreviewImage | null>) {
  let now = 0
  const asked: PreviewRequest[] = []
  const released: PreviewImage[] = []
  const onChange = vi.fn()
  const store = new PreviewStore({
    durationMs: PREVIEW_SHEET_MS * 10, onChange, now: () => now, release: image => released.push(image),
    load: async request => { asked.push(request); return answer(request) },
  })
  return { store, asked, released, onChange, later: (ms: number) => { now += ms } }
}

describe('where a moment is among the pictures', () => {
  it('has one for every 5 seconds, 25 to a sheet', () => {
    expect(previewPlace(0)).toEqual({ sheet: 0, column: 0, row: 0 })
    expect(previewPlace(4_999)).toEqual({ sheet: 0, column: 0, row: 0 })
    expect(previewPlace(5_000)).toEqual({ sheet: 0, column: 1, row: 0 })
    expect(previewPlace(124_999)).toEqual({ sheet: 0, column: 4, row: 4 })
    expect(previewPlace(125_000)).toEqual({ sheet: 1, column: 0, row: 0 })
    expect([null, 0, 1, 125_000, 125_001].map(previewSheets)).toEqual([0, 0, 1, 1, 2])
  })
})

describe('the pictures of a video being pointed at', () => {
  it('come from the sheet with the moment, then its neighbours', async () => {
    const { store, asked, onChange } = setUp(() => SHEET)
    expect(store.at(PREVIEW_SHEET_MS * 4 + 35_000)).toBe('loading')
    await settle()
    expect(onChange).toHaveBeenCalled()
    expect(asked).toEqual([4, 5, 3, 6, 2].map(sheet => ({ sheet })))
    // The eighth picture: third across, second down.
    expect(store.at(PREVIEW_SHEET_MS * 4 + 35_000)).toEqual({ url: 'sheet', ratio: 16 / 9, size: '500% 500%', position: '50% 25%' })
    expect(asked).toHaveLength(5)
  })
  it('are fetched for where the pointer is now, not for everywhere it has been', async () => {
    const waiting: Array<() => void> = []
    const { store, asked } = setUp(() => new Promise(resolve => { waiting.push(() => resolve(SHEET)) }))
    for (const sheet of [0, 2, 4, 6, 8]) store.at(sheet * PREVIEW_SHEET_MS)
    expect(asked).toEqual([{ sheet: 0 }, { sheet: 2 }])
    waiting[0]()
    await settle()
    expect(asked[2]).toEqual({ sheet: 8 })
  })
  it('are the frames taken when the video was added until there are sheets, which are looked for again', async () => {
    let made = false
    const { store, asked, later } = setUp(request => ('sheet' in request ? (made ? SHEET : null) : FRAME))
    store.at(100_000)
    await settle()
    expect(asked).toContainEqual({ atMs: 90_000 })
    expect(store.at(100_000)).toEqual({ url: 'frame', ratio: 16 / 9, size: '100% 100%', position: '0% 0%' })
    const before = asked.length
    store.at(100_000)
    expect(asked).toHaveLength(before)
    made = true
    later(PREVIEW_RETRY_MS)
    // The frame stays until the sheet is here.
    expect(store.at(100_000)).toMatchObject({ url: 'frame' })
    await settle()
    expect(store.at(100_000)).toMatchObject({ url: 'sheet', position: '0% 100%' })
  })
  it('are none when there are none, or the computer cannot be asked', async () => {
    const { store } = setUp(() => { throw new Error('Not connected') })
    store.at(0)
    await settle()
    expect(store.at(0)).toBeNull()
  })
  it('stay within the video, and are given back when it is closed', async () => {
    const { store, asked, released, onChange } = setUp(() => SHEET)
    store.at(PREVIEW_SHEET_MS * 50)
    expect(asked[0]).toEqual({ sheet: 9 })
    await settle()
    const loaded = asked.length
    store.close()
    expect(released).toHaveLength(loaded)
    onChange.mockClear()
    store.at(0)
    await settle()
    expect(onChange).not.toHaveBeenCalled()
  })
})
