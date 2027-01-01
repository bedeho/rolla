import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppDatabase } from '../src/main/database'
import { phoneRpc, type PhoneRpcContext } from '../src/main/phone-rpc'
import { WatchState } from '../src/main/watch-state'
import { WatchQuizService } from '../src/main/watch-quiz-service'
import { LabelService } from '../src/main/labels'
import { OpenAIAccess } from '../src/main/openai-access'
import type { PhoneInstructional, PhoneInstructionalDetail, PhoneRpc } from '../src/renderer/src/phone-link'
import type { WatchChange } from '../src/shared/types'
import { OLDEST_PHONE_PROTOCOL, PHONE_PROTOCOL } from '../src/shared/phone-pairing'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
const states: WatchState[] = []
afterEach(() => { states.splice(0).forEach(state => state.stop()); roots.splice(0).forEach(root => removeTemp(root)) })

function setUp() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-phone-rpc-')); roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const course = db.createInstructional('Half guard')
  const one = db.createVideo({ instructionalId: course.id, title: 'Part 1', sourcePath: '/tmp/Half guard/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  const two = db.createVideo({ instructionalId: course.id, title: 'Part 2', sourcePath: '/tmp/Half guard/2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  db.updateVideo(one.id, { durationMs: 600_000 })
  db.updateVideo(two.id, { durationMs: 300_000 })
  db.replaceVideoChapters(one.id, 'publisher', [{ title: 'Sweep', startMs: 120_000 }, { title: 'Intro', startMs: 0 }, { title: 'Underhook', startMs: 60_000 }], { volumeLabel: 'Volume 1' })
  db.replaceTranscript(two.id, 'embedded_subtitles', 'en', [{ startMs: 0, endMs: 1000, text: 'Keep the knee shield', language: 'en' }])
  const empty = db.createInstructional('Nothing yet')
  let settings: Record<string, unknown> = {}
  const toWindow: WatchChange[] = []
  const toPhones: WatchChange[] = []
  const state = new WatchState({
    db, readSettings: () => settings, writeSettings: patch => { settings = { ...settings, ...patch } },
    toWindow: change => toWindow.push(change), toPhones: change => toPhones.push(change),
  })
  states.push(state)
  const quiz = new WatchQuizService({ db, openai: new OpenAIAccess(() => null), state, model: async () => { throw new Error('No AI access in this test.') }, readSettings: () => settings, writeSettings: patch => { settings = { ...settings, ...patch } } })
  const labels = new LabelService(db, () => undefined)
  const context: PhoneRpcContext = { db, state, quiz, labels: () => labels.library(), playbackOptions: async () => ({ qualities: [], original: true, sourceHeight: null, encoders: {} }), hostName: 'Studio', platform: 'mac', version: '9.9.9', shares: true }
  const call = <M extends keyof PhoneRpc>(method: M, params: PhoneRpc[M]['params'] | unknown) => phoneRpc(context, method, params) as PhoneRpc[M]['result']
  const apart = <M extends keyof PhoneRpc>(method: M, params: PhoneRpc[M]['params'] | unknown) => phoneRpc({ ...context, shares: false }, method, params) as PhoneRpc[M]['result']
  return { db, course, one, two, empty, call, apart, labels, toWindow, toPhones }
}

describe('the library on a phone', () => {
  it('lists instructionals with videos, favourites first, with where each was left off', () => {
    const { db, course, one, call } = setUp()
    const other = db.createInstructional('A leg lock course')
    db.createVideo({ instructionalId: other.id, title: 'Heel hook', sourcePath: '/tmp/legs.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.setInstructionalFavourite(course.id, true)
    db.recordWatched(one.id, 0, 30_000)
    db.setWatchPlace(course.id, one.id, 30_000, 77)
    const result = call('library', {})
    expect(result.hostName).toBe('Studio')
    expect(result.platform).toBe('mac')
    expect(result.instructionals.map((item: PhoneInstructional) => item.title)).toEqual(['Half guard', 'A leg lock course'])
    expect(result.instructionals[0]).toEqual({
      id: course.id, title: 'Half guard', videoCount: 2, durationMs: 900_000, hasCover: false, favourite: true, watchedMs: 30_000,
      place: { videoId: one.id, positionMs: 30_000, updatedAt: 77 },
      resume: { videoId: one.id, positionMs: 30_000, durationMs: 600_000, number: 1, chapter: 'Intro' },
      lastWatchedAt: expect.any(Number), addedAt: expect.any(Number),
    })
    expect(result.instructionals[1]).toMatchObject({ place: null, resume: null, lastWatchedAt: null })
  })

  it('carries on with the next video once one was finished', () => {
    const { db, course, one, two, call } = setUp()
    db.setWatchPlace(course.id, one.id, 599_000)
    expect(call('library', {}).instructionals[0].resume).toEqual({ videoId: two.id, positionMs: 0, durationMs: 300_000, number: 2, chapter: null })
    db.setWatchPlace(course.id, two.id, 299_000)
    expect(call('library', {}).instructionals[0].resume).toBeNull()
  })

  it('gives how the library is sorted: labels in use, strongest first, without those someone removed', () => {
    const { db, course, call } = setUp()
    const mine = db.createLabel({ kind: 'other', name: 'Competition prep' })
    db.createLabel({ kind: 'other', name: 'Never used' })
    db.saveAutoLabels(course.id, 'x', [{ labelId: 'technique:closed-guard', evidence: 'Title', score: 100 }, { labelId: 'instructor:gordon-ryan', evidence: 'Title', score: 40 }, { labelId: 'technique:open-guard', evidence: 'Title', score: 90 }])
    db.setLabel(course.id, mine.id, true)
    db.setLabel(course.id, 'technique:open-guard', false)
    const { labels, areas, applied } = call('catalogue', {})
    expect(labels.map(label => label.name)).toEqual(['Competition prep', 'Closed guard', 'Gordon Ryan'])
    expect(labels[1]).toEqual({ id: 'technique:closed-guard', kind: 'technique', name: 'Closed guard', category: 'guard' })
    expect(areas).toContainEqual({ id: 'guard', name: 'Guards' })
    expect(applied).toEqual([{ instructionalId: course.id, labels: [[0, 1000], [1, 100], [2, 40]] }])
  })

  it('lists the starred chapters, by their video where it has no chapters', () => {
    const { db, course, one, two, call } = setUp()
    db.setChapterMark(one.id, 60_000, { favourite: true })
    db.setChapterMark(one.id, 0, { viewed: true })
    db.setChapterMark(two.id, 0, { favourite: true })
    expect(call('favouriteChapters', {})).toEqual(expect.arrayContaining([
      { instructionalId: course.id, videoId: one.id, startMs: 60_000, title: 'Underhook', volumeLabel: 'Volume 1' },
      { instructionalId: course.id, videoId: two.id, startMs: 0, title: 'Part 2', volumeLabel: null },
    ]))
    expect(call('favouriteChapters', {})).toHaveLength(2)
  })

  it('gives an instructional’s videos with their volume, every chapter, what was watched, its marks and its places', () => {
    const { db, course, one, two, call } = setUp()
    db.recordWatched(one.id, 0, 30_000)
    db.setChapterMark(one.id, 60_000, { favourite: true })
    db.setWatchPlace(course.id, one.id, 70_000, 77)
    db.setWatchPlace(course.id, two.id, 5000, 88)
    const detail: PhoneInstructionalDetail = call('instructional', { id: course.id })
    expect(detail).toMatchObject({ id: course.id, title: 'Half guard', favourite: false, place: { videoId: two.id, positionMs: 5000, updatedAt: 88 } })
    expect(detail.places).toEqual([{ videoId: one.id, positionMs: 70_000, updatedAt: 77 }, { videoId: two.id, positionMs: 5000, updatedAt: 88 }])
    expect(detail.videos).toEqual([
      {
        id: one.id, title: 'Part 1', durationMs: 600_000, volumeLabel: 'Volume 1', watched: [[0, 30_000]], section: null,
        chapters: [{ title: 'Intro', startMs: 0 }, { title: 'Underhook', startMs: 60_000 }, { title: 'Sweep', startMs: 120_000 }],
      },
      { id: two.id, title: 'Part 2', durationMs: 300_000, volumeLabel: null, chapters: [], watched: [], section: null },
    ])
    expect(detail.marks).toEqual([{ videoId: one.id, startMs: 60_000, favourite: true, viewed: null }])
  })

  it('says which section each of many short videos comes under', () => {
    const { db, call } = setUp()
    const course = db.createInstructional('Crab Ride & X Hook')
    for (const [index, section] of ['Crab Ride', 'X Hook'].entries()) {
      for (let number = 1; number <= 5; number++) db.createVideo({ instructionalId: course.id, title: `Move ${index}${number}`, sourcePath: `/tmp/Crab/0${index + 1} - ${section}/0${number} - Move ${index}${number}.mp4`, sourceSize: 1, sourceMtimeMs: 1 })
    }
    expect(call('instructional', { id: course.id }).videos.map(video => video.section)).toEqual([...Array<string>(5).fill('Crab Ride'), ...Array<string>(5).fill('X Hook')])
  })

  it('gives a video’s subtitles, and the player’s settings', () => {
    const { two, call } = setUp()
    expect(call('subtitles', { videoId: two.id })).toEqual([{ startMs: 0, endMs: 1000, text: 'Keep the knee shield' }])
    expect(call('preferences', {})).toEqual({ rate: 1, subtitles: true, subtitleSize: 'medium' })
  })
})

describe('the first request', () => {
  it('says which versions this side is, and what it is called', () => {
    expect(setUp().call('hello', { protocol: 99, kind: 'ios', version: '1.0' })).toEqual({ protocol: PHONE_PROTOCOL, oldestPhone: OLDEST_PHONE_PROTOCOL, version: '9.9.9', hostName: 'Studio', platform: 'mac', shares: true })
    expect(OLDEST_PHONE_PROTOCOL).toBeLessThanOrEqual(PHONE_PROTOCOL)
  })
})

describe('changes from a phone', () => {
  it('saves them and tells Rolla’s window and the phones', () => {
    const { db, course, one, call, toWindow, toPhones } = setUp()
    expect(call('record', { videoId: one.id, startMs: 0, endMs: 20_000 })).toEqual({ ok: true })
    expect(call('place', { instructionalId: course.id, videoId: one.id, positionMs: 20_000 })).toEqual({ ok: true })
    expect(call('setFavourite', { instructionalId: course.id, favourite: true })).toEqual({ ok: true })
    expect(call('setMark', { videoId: one.id, startMs: 60_000, viewed: true })).toEqual({ videoId: one.id, startMs: 60_000, favourite: false, viewed: true })
    expect(call('setMark', { videoId: one.id, startMs: 60_000, viewed: null })).toEqual({ videoId: one.id, startMs: 60_000, favourite: false, viewed: null })
    expect(call('setPreferences', { rate: 1.5, subtitles: false })).toEqual({ rate: 1.5, subtitles: false, subtitleSize: 'medium' })
    expect(call('preferences', {})).toEqual({ rate: 1.5, subtitles: false, subtitleSize: 'medium' })
    expect(db.watchRanges(course.id)).toEqual({ [one.id]: [[0, 20_000]] })
    expect(db.watchPlace(course.id)).toMatchObject({ videoId: one.id, positionMs: 20_000 })
    expect(db.favouriteInstructionals()).toEqual([course.id])
    const told: WatchChange[] = [
      { what: 'watch', instructionalId: course.id },
      { what: 'place', instructionalId: course.id },
      { what: 'favourites', instructionalId: course.id },
      { what: 'marks', instructionalId: course.id },
      { what: 'marks', instructionalId: course.id },
      { what: 'preferences' },
    ]
    expect(toWindow).toEqual(told)
    expect(toPhones).toEqual(told)
  })

  it('refuses requests that don’t fit, saying why, and changes nothing', () => {
    const { db, course, one, empty, call, toPhones } = setUp()
    const refusals: Array<[keyof PhoneRpc | string, unknown, string]> = [
      ['instructional', { id: 'gone' }, 'no longer in the library'],
      ['instructional', {}, 'needs id'],
      ['instructional', 'not an object', 'must be an object'],
      ['record', { videoId: 'gone', startMs: 0, endMs: 1000 }, 'no longer in the library'],
      ['record', { videoId: one.id, startMs: -1, endMs: 1000 }, 'startMs must be'],
      ['record', { videoId: one.id, startMs: 0, endMs: '1000' }, 'endMs must be'],
      ['record', { videoId: one.id, startMs: 5000, endMs: 1000 }, 'endMs must come after'],
      ['place', { instructionalId: course.id, videoId: one.id, positionMs: Number.NaN }, 'positionMs must be'],
      ['place', { instructionalId: empty.id, videoId: one.id, positionMs: 0 }, 'not part of that instructional'],
      ['place', { instructionalId: 'gone', videoId: one.id, positionMs: 0 }, 'no longer in the library'],
      ['setFavourite', { instructionalId: course.id, favourite: 1 }, 'true or false'],
      ['setFavourite', { instructionalId: 'gone', favourite: true }, 'no longer in the library'],
      ['setMark', { videoId: one.id, startMs: 0 }, 'Say which mark'],
      ['setMark', { videoId: one.id, startMs: 0, viewed: 'no' }, 'true, false or null'],
      ['setMark', { videoId: 'gone', startMs: 0, favourite: true }, 'no longer in the library'],
      ['subtitles', { videoId: 'gone' }, 'no longer in the library'],
      ['setPreferences', { rate: 1.1 }, 'speed must be one of'],
      ['setPreferences', { subtitleSize: 'huge' }, 'subtitle size must be one of'],
      ['setPreferences', { subtitles: 'on' }, 'true (on) or false (off)'],
      ['setPreferences', { volume: 1 }, 'Unknown player setting'],
      ['playback', { videoId: 'gone' }, 'no longer in the library'],
      ['deleteEverything', {}, 'Unknown request'],
    ]
    for (const [method, params, reason] of refusals) expect(() => call(method as keyof PhoneRpc, params), `${method} ${JSON.stringify(params)}`).toThrow(reason)
    expect(toPhones).toEqual([])
    expect(db.watchRanges(course.id)).toEqual({})
    expect(db.watchPlace(course.id)).toBeNull()
    expect(db.chapterMarks(course.id)).toEqual([])
    expect(call('preferences', {})).toEqual({ rate: 1, subtitles: true, subtitleSize: 'medium' })
  })
})

describe('a phone that keeps its own progress', () => {
  it('gets the library as if nobody had watched any of it', () => {
    const { db, course, one, apart } = setUp()
    const other = db.createInstructional('A leg lock course')
    db.createVideo({ instructionalId: other.id, title: 'Heel hook', sourcePath: '/tmp/legs.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.setInstructionalFavourite(course.id, true)
    db.recordWatched(one.id, 0, 30_000)
    db.setWatchPlace(course.id, one.id, 30_000, 77)
    const { instructionals } = apart('library', {})
    // By title: the owner's favourites aren't first.
    expect(instructionals.map((item: PhoneInstructional) => item.title)).toEqual(['A leg lock course', 'Half guard'])
    for (const item of instructionals) expect(item).toMatchObject({ favourite: false, watchedMs: 0, place: null, resume: null, lastWatchedAt: null })
    const detail = apart('instructional', { id: course.id }) as PhoneInstructionalDetail
    expect(detail).toMatchObject({ favourite: false, marks: [], place: null, places: [] })
    expect(detail.videos.every(video => video.watched.length === 0)).toBe(true)
    expect(detail.videos[0].chapters).toHaveLength(3)
  })

  it('is told whether progress is shared', () => {
    expect(setUp().apart('hello', {})).toMatchObject({ shares: false })
    expect(setUp().call('hello', {})).toMatchObject({ shares: true })
  })

  it('can change and ask for nothing else', () => {
    const { db, course, one, apart, toWindow } = setUp()
    for (const [method, params] of [
      ['setFavourite', { instructionalId: course.id, favourite: true }], ['recordWatched', { videoId: one.id, startMs: 0, endMs: 30_000 }], ['preferences', {}], ['starred', {}], ['unpair', {}], ['anything', {}],
    ] as const) expect(() => apart(method as keyof PhoneRpc, params)).toThrow('its own progress')
    expect(db.favouriteInstructionals()).toEqual([])
    expect(toWindow).toEqual([])
  })
})
