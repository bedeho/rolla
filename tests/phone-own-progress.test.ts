import { describe, expect, it } from 'vitest'
import { ownProgress, type Ask } from '../phone/src/own-progress'
import type { PhoneEvent, PhoneInstructional, PhoneInstructionalDetail, PhoneRpcMethod } from '../src/renderer/src/phone-link'

const video = { id: 'v1', title: 'Part one', durationMs: 600_000, volumeLabel: 'Volume 1', chapters: [{ title: 'Grips', startMs: 0 }, { title: 'Sweep', startMs: 300_000 }], watched: [] }
const detail = { id: 'i1', title: 'Guard', videos: [video], favourite: false, marks: [], place: null, places: [] } as unknown as PhoneInstructionalDetail
const listed = { id: 'i1', title: 'Guard', favourite: false, watchedMs: 0, place: null, resume: null, lastWatchedAt: null } as unknown as PhoneInstructional

function setUp(saved = new Map<string, string>(), library = 'library') {
  const asked: PhoneRpcMethod[] = []
  const events: PhoneEvent[] = []
  const computer = (async (method: PhoneRpcMethod) => {
    asked.push(method)
    if (method === 'library') return { instructionals: [listed] }
    if (method === 'instructional') return detail
    throw new Error(`This phone asked the computer for ${method}`)
  }) as unknown as Ask
  let now = 1000
  const ask = ownProgress(computer, { library, storage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => { saved.set(key, value) } }, changed: event => events.push(event), now: () => ++now })
  return { ask, asked, events, saved }
}

describe('a phone that keeps its own progress', () => {
  it('keeps what is watched on the phone, and never tells the computer', async () => {
    const { ask, asked, events } = setUp()
    await ask('instructional', { id: 'i1' })
    await ask('record', { videoId: 'v1', startMs: 0, endMs: 60_000 })
    await ask('place', { instructionalId: 'i1', videoId: 'v1', positionMs: 310_000 })
    await ask('setFavourite', { instructionalId: 'i1', favourite: true })
    await ask('setMark', { videoId: 'v1', startMs: 300_000, favourite: true })
    await ask('setPreferences', { rate: 1.5 })
    const [item] = (await ask('library', {})).instructionals
    expect(item).toMatchObject({ favourite: true, watchedMs: 60_000, place: { videoId: 'v1', positionMs: 310_000 }, resume: { videoId: 'v1', number: 1, chapter: 'Sweep' } })
    expect(await ask('instructional', { id: 'i1' })).toMatchObject({ favourite: true, marks: [{ startMs: 300_000, favourite: true }], videos: [{ watched: [[0, 60_000]] }] })
    expect(await ask('favouriteChapters', {})).toMatchObject([{ instructionalId: 'i1', title: 'Sweep' }])
    expect(await ask('preferences', {})).toMatchObject({ rate: 1.5 })
    expect(new Set(asked)).toEqual(new Set(['instructional', 'library']))
    expect(events.map(event => event.what)).toEqual(['watch', 'place', 'favourites', 'marks', 'preferences'])
  })

  it('has it again after the app was closed, apart from other libraries', async () => {
    const first = setUp()
    await first.ask('instructional', { id: 'i1' })
    await first.ask('record', { videoId: 'v1', startMs: 0, endMs: 60_000 })
    const again = setUp(first.saved)
    expect((await again.ask('library', {})).instructionals[0].watchedMs).toBe(60_000)
    // What was watched without having been opened since the app started.
    await again.ask('record', { videoId: 'v1', startMs: 60_000, endMs: 90_000 })
    expect((await again.ask('library', {})).instructionals[0].watchedMs).toBe(90_000)
    expect((await setUp(first.saved, 'other').ask('library', {})).instructionals[0].watchedMs).toBe(0)
  })

  it('can be starred before it was ever opened', async () => {
    const { ask } = setUp()
    await ask('setFavourite', { instructionalId: 'i1', favourite: true })
    expect((await ask('library', {})).instructionals[0]).toMatchObject({ favourite: true, resume: null })
  })

  it('has no quizzes, and asks for none', async () => {
    const { ask, asked } = setUp()
    expect(await ask('quizSetting', { instructionalId: 'i1' })).toMatchObject({ enabled: false })
    expect(await ask('quiz', { videoId: 'v1' })).toMatchObject({ questions: [] })
    expect(asked).toEqual([])
  })
})
