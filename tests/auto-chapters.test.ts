// Chapters made without anyone pressing the button: when, what they may cost, and how little they say.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AutoChapters } from '../src/main/auto-chapters'
import { ChapterMaker } from '../src/main/chapter-maker'
import { AppDatabase } from '../src/main/database'
import type { ApiAvailability } from '../src/shared/api-key'
import { autoChapterChoice, autoChapterNote, autoCreditLeft, autoStart } from '../src/shared/auto-chapters'
import { justFinished, type ChapterMaking } from '../src/shared/chapter-maker'
import type { CreditAccount } from '../src/shared/credit'
import { classifyOpenAIError } from '../src/shared/openai-failure'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
const makers: ChapterMaker[] = []
afterEach(() => { vi.useRealTimers(); makers.splice(0).forEach(maker => maker.shutdown()); roots.splice(0).forEach(root => removeTemp(root)) })

const MINUTE = 60_000
const talk = (minutes: number) => Array.from({ length: minutes * 6 }, (_, index) => ({ startMs: index * 10_000, endMs: index * 10_000 + 9_000, text: `We hold the collar and step ${index}.`, language: 'en' }))
const GOOD = JSON.stringify({ chapters: [{ line: 1, title: 'Closed Guard Grips' }, { line: 61, title: 'Scissor Sweep' }] })
const ON_CREDIT: ApiAvailability = { usable: true, source: 'credit', models: ['gpt-5.6-luna'], message: null, fix: null }
const OWN_KEY: ApiAvailability = { usable: true, source: 'own-key', models: ['gpt-5.6-luna'], message: null, fix: null }
const NO_ACCESS: ApiAvailability = { usable: false, source: null, models: [], message: 'Questions, quizzes and diagrams need AI access.', fix: 'sign-up' }
const account = (more: Partial<CreditAccount> = {}): CreditAccount => ({ remainingMicros: 1_000_000, grantedMicros: 1_000_000, usable: true, low: false, email: 'a@example.com', handle: 'a', freeCreditWait: null, ...more })
const apiError = (statusCode: number, code: string) => Object.assign(new Error(code), { statusCode, data: { error: { code, message: code } } })
function held<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes }); return { promise, resolve } }
const soon = () => new Promise(resolve => setTimeout(resolve, 5))

function setUp() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-auto-chapters-')); roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const world = { availability: ON_CREDIT, account: account() as CreditAccount | null, settings: {} as Record<string, unknown>, ask: vi.fn<(system: string, prompt: string) => Promise<string>>(async () => GOOD) }
  const open = () => {
    const emitted: ChapterMaking[] = []
    const auto: AutoChapters = new AutoChapters({
      db, readSettings: () => world.settings, writeSettings: patch => { world.settings = { ...world.settings, ...patch } },
      availability: () => world.availability, account: () => world.account, make: (id, payer) => maker.startAutomatically(id, payer),
    })
    const maker = new ChapterMaker({ db, automatic: auto, ask: (system, prompt) => world.ask(system, prompt), availability: async () => world.availability, failed: error => classifyOpenAIError(error).message, emit: making => emitted.push(making) })
    makers.push(maker)
    return { auto, maker, emitted }
  }
  const first = open()
  /** An instructional whose videos are found, but not transcribed. */
  const course = (videos = 2) => {
    const { id } = db.createInstructional('Closed Guard by Someone')
    const ids = Array.from({ length: videos }, (_, index) => db.createVideo({ instructionalId: id, title: `Volume ${index + 1}`, sourcePath: `/tmp/${id}/${index + 1}.mp4`, sourceSize: 1, sourceMtimeMs: 1 }).id)
    return { id, ids }
  }
  const transcribe = (videoId: string, auto = first.auto) => {
    db.replaceTranscript(videoId, 'embedded_subtitles', 'en', talk(30))
    db.updateVideo(videoId, { durationMs: 30 * MINUTE, stage: 'ready' })
    auto.transcribed(db.getVideo(videoId)!.instructionalId)
  }
  const spent = () => Number(world.settings.autoChaptersSpentMicros ?? 0)
  const chaptered = (ids: string[]) => ids.filter(id => db.videoChapters(id).length).length
  return { db, world, open, ...first, course, transcribe, spent, chaptered }
}

describe('the rules', () => {
  it('sets a tenth of the free credit aside, and nothing once credit is low', () => {
    expect(autoCreditLeft(account(), 0)).toBe(100_000)
    expect(autoCreditLeft(account(), 70_000)).toBe(30_000)
    expect(autoCreditLeft(account(), 200_000)).toBe(0)
    expect(autoCreditLeft(account({ low: true }), 0)).toBe(0)
    expect(autoCreditLeft(account({ usable: false }), 0)).toBe(0)
  })

  it('makes up to three at once on arrival, and has more wait until they are opened', () => {
    expect([autoStart(1, 0), autoStart(3, 0), autoStart(4, 0), autoStart(1, 2), autoStart(1, 3)]).toEqual(['ready', 'ready', 'opened', 'ready', 'opened'])
  })

  it('leaves the box out only when nothing would come of it', () => {
    const choice = (availability: ApiAvailability, credit: CreditAccount | null, spentMicros = 0) => autoChapterChoice({ on: true, availability, account: credit, spentMicros })
    expect(choice(ON_CREDIT, account())).toEqual({ offered: true, on: true, payer: 'credit' })
    expect(choice(ON_CREDIT, account(), 100_000).offered).toBe(false)
    expect(choice({ ...ON_CREDIT, usable: false }, account({ usable: false, remainingMicros: 0 })).offered).toBe(false)
    expect(choice({ ...ON_CREDIT, usable: false }, account({ usable: false, grantedMicros: 0, freeCreditWait: { reason: 'daily-budget', at: 1 } })).offered).toBe(true)
    expect(choice(NO_ACCESS, null)).toEqual({ offered: true, on: true, payer: null })
    expect(choice(OWN_KEY, account(), 100_000)).toEqual({ offered: true, on: true, payer: 'own-key' })
  })

  it('says what is sent, and names a price only to someone who is billed', () => {
    expect(autoChapterNote('credit')).toBe('Sends the transcripts to OpenAI. Uses at most 10% of your free credit.')
    expect(autoChapterNote('own-key')).toBe('Sends the transcripts to OpenAI. About $0.01 per instructional on your key.')
    expect(autoChapterNote(null)).toBe('Sends the transcripts to OpenAI, once AI is set up.')
    expect(autoChapterNote('credit', 4)).toContain('when you first open each one')
  })
})

describe('when they are made', () => {
  it('makes each video’s as its transcript gets ready, and tells no one it finished', async () => {
    const { db, auto, maker, emitted, course, transcribe, world, chaptered } = setUp()
    const { id, ids } = course()
    auto.added([id])
    expect(world.ask).not.toHaveBeenCalled()
    transcribe(ids[0]); await maker.idle()
    expect(chaptered(ids)).toBe(1)
    expect(db.autoChapters()).toHaveLength(1)
    transcribe(ids[1]); await maker.idle()
    expect(chaptered(ids)).toBe(2)
    expect([db.autoChapters(), db.chapterJobs()]).toEqual([[], []])
    expect(emitted.some(making => making.state === 'working' && making.automatic)).toBe(true)
    expect(emitted.some((making, index) => justFinished(emitted[index - 1], making))).toBe(false)
  })

  it('leaves alone what was added with the box unticked, before there was one, or with chapters of its own', async () => {
    const { db, auto, maker, course, transcribe, world } = setUp()
    const old = course(1); transcribe(old.ids[0])
    auto.opened(old.id)
    expect(auto.setOn(false)).toMatchObject({ offered: true, on: false })
    const unticked = course(1); auto.added([unticked.id]); transcribe(unticked.ids[0])
    auto.setOn(true)
    const theirs = course(1); auto.added([theirs.id])
    db.replaceVideoChapters(theirs.ids[0], 'youtube', [{ title: 'Theirs', startMs: 0 }]); transcribe(theirs.ids[0])
    await maker.idle()
    expect(world.ask).not.toHaveBeenCalled()
    expect(maker.making(unticked.id)).toMatchObject({ state: 'idle', offer: { videos: 1 } })
  })

  it('waits for the first opening when many are added at once, also if it is opened before its transcripts are ready', async () => {
    const { auto, maker, course, transcribe, world, chaptered } = setUp()
    const courses = Array.from({ length: 4 }, () => course(2))
    auto.added(courses.map(item => item.id))
    transcribe(courses[0].ids[0]); transcribe(courses[0].ids[1]); transcribe(courses[1].ids[0]); await maker.idle()
    expect(world.ask).not.toHaveBeenCalled()
    auto.opened(courses[0].id); auto.opened(courses[1].id); await maker.idle()
    expect([chaptered(courses[0].ids), chaptered(courses[1].ids)]).toEqual([2, 1])
    transcribe(courses[1].ids[1]); transcribe(courses[2].ids[0]); await maker.idle()
    expect([chaptered(courses[1].ids), chaptered(courses[2].ids)]).toEqual([2, 0])
  })

  it('counts instructionals added one after the other, until their videos are through', () => {
    const { db, auto, course, transcribe } = setUp()
    const courses = Array.from({ length: 5 }, () => course(1))
    for (const { id } of courses.slice(0, 4)) auto.added([id])
    const starts = () => db.autoChapters().map(item => item.starts)
    expect(starts()).toEqual(['ready', 'ready', 'ready', 'opened'])
    for (const { ids } of courses.slice(0, 3)) transcribe(ids[0])
    auto.added([courses[4].id])
    expect(starts()).toEqual(['opened', 'ready'])
  })

  it('goes on after a restart, also with a transcript that got ready just before', async () => {
    const { db, auto, course, open, world, chaptered } = setUp()
    const { id, ids } = course(1)
    auto.added([id])
    db.replaceTranscript(ids[0], 'embedded_subtitles', 'en', talk(30)); db.updateVideo(ids[0], { durationMs: 30 * MINUTE, stage: 'ready' })
    const again = open(); again.maker.recover(); again.auto.recover(); await again.maker.idle()
    expect([chaptered(ids), world.ask.mock.calls.length, db.autoChapters().length]).toEqual([1, 1, 0])
  })

  it('reads one at a time, and what someone asks for meanwhile goes first', async () => {
    const { auto, maker, course, transcribe, world } = setUp()
    const answers = Array.from({ length: 5 }, () => held<string>()); let next = 0
    world.ask.mockImplementation(() => answers[next++].promise)
    const mine = course(3); auto.added([mine.id])
    const asked = course(2); asked.ids.forEach(id => transcribe(id))
    mine.ids.forEach(id => transcribe(id)); await soon()
    expect(world.ask).toHaveBeenCalledTimes(1)
    maker.start(asked.id); await soon()
    expect(world.ask).toHaveBeenCalledTimes(2)
    answers[0].resolve(GOOD); await soon()
    expect(maker.making(asked.id).videos.map(video => video.status)).toEqual(['working', 'working'])
    answers.forEach(answer => answer.resolve(GOOD)); await maker.idle()
    expect(world.ask).toHaveBeenCalledTimes(5)
  })
})

describe('what they may cost', () => {
  it('stops at a tenth of the free credit, and leaves the button for the rest', async () => {
    const { db, auto, maker, course, transcribe, world, spent, chaptered } = setUp()
    world.account = account({ grantedMicros: 60_000 })
    const { id, ids } = course(6)
    auto.added([id]); for (const video of ids) { transcribe(video); await maker.idle() }
    expect(chaptered(ids)).toBeGreaterThan(0)
    expect(chaptered(ids)).toBeLessThan(6)
    expect(spent()).toBeLessThanOrEqual(6_000)
    expect(maker.making(id)).toMatchObject({ state: 'idle', offer: { videos: 6 - chaptered(ids) } })
    expect(db.autoChapters()).toEqual([])
    // The button is not held to it.
    maker.start(id); await maker.idle()
    expect(chaptered(ids)).toBe(6)
  })

  it('stops when the credit is low, and waits while the credit left isn’t known', async () => {
    vi.useFakeTimers()
    const { auto, maker, course, transcribe, world, chaptered } = setUp()
    world.account = null
    const { id, ids } = course(1); auto.added([id]); transcribe(ids[0]); await maker.idle()
    expect([world.ask.mock.calls.length, maker.making(id).state]).toEqual([0, 'idle'])
    world.account = account(); await vi.advanceTimersByTimeAsync(61_000); await maker.idle()
    expect(chaptered(ids)).toBe(1)
    const other = course(1); auto.added([other.id]); world.account = account({ low: true }); transcribe(other.ids[0]); await maker.idle()
    expect(chaptered(other.ids)).toBe(0)
  })

  it('never turns to the person’s own key unless the box said so', async () => {
    const { auto, maker, course, transcribe, world, spent, chaptered } = setUp()
    const before = course(1); auto.added([before.id])
    world.availability = OWN_KEY; transcribe(before.ids[0]); await maker.idle()
    expect(chaptered(before.ids)).toBe(0)
    expect(maker.making(before.id).offer.videos).toBe(1)
    const after = course(1); auto.added([after.id]); transcribe(after.ids[0]); await maker.idle()
    expect([chaptered(after.ids), spent()]).toEqual([1, 0])
  })

  it('takes back only what the server turned away', async () => {
    const { auto, maker, course, transcribe, world, spent } = setUp()
    world.ask.mockRejectedValueOnce(apiError(429, 'rate_limit_exceeded'))
    const refused = course(1); auto.added([refused.id]); transcribe(refused.ids[0]); await maker.idle()
    expect(spent()).toBe(0)
    world.ask.mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }))
    const lost = course(1); auto.added([lost.id]); transcribe(lost.ids[0]); await maker.idle()
    expect(spent()).toBeGreaterThan(0)
  })
})

describe('when it doesn’t work', () => {
  it('says nothing without an account, and begins once there is credit', async () => {
    const { auto, maker, emitted, course, transcribe, world, chaptered } = setUp()
    world.availability = NO_ACCESS; world.account = null
    const { id, ids } = course(2); auto.added([id]); ids.forEach(video => transcribe(video)); await maker.idle()
    expect(emitted.every(making => making.state === 'idle')).toBe(true)
    expect(maker.list()).toEqual([])
    expect(maker.making(id)).toMatchObject({ state: 'idle', videos: [], offer: { videos: 2 } })
    world.availability = ON_CREDIT; world.account = account()
    maker.accessChanged(true); await maker.idle()
    expect(chaptered(ids)).toBe(2)
  })

  it('lets the button take over from one that is held up', async () => {
    const { db, auto, maker, course, transcribe, world } = setUp()
    world.ask.mockResolvedValueOnce(GOOD).mockRejectedValueOnce(apiError(503, 'overloaded'))
    const { id, ids } = course(3); ids.slice(1).forEach(video => db.updateVideo(video, { stage: 'transcribing' }))
    auto.added([id]); ids.forEach(video => transcribe(video)); await maker.idle()
    expect(maker.making(id)).toMatchObject({ state: 'idle', offer: { videos: 2 } })
    expect(maker.start(id)).toMatchObject({ state: 'working', automatic: false }); await maker.idle()
    expect(maker.making(id)).toMatchObject({ state: 'idle', offer: { videos: 0 } })
  })

  it('gives up quietly on a video it can’t read, for good, but not when asked', async () => {
    const { auto, maker, emitted, course, transcribe, world, open } = setUp()
    world.ask.mockResolvedValue('I cannot do that.')
    const { id, ids } = course(2); auto.added([id]); transcribe(ids[0]); await maker.idle()
    expect(world.ask).toHaveBeenCalledTimes(3)
    expect(emitted.at(-1)).toMatchObject({ state: 'idle', offer: { videos: 1 } })
    const again = open(); again.maker.recover(); again.auto.recover(); await again.maker.idle()
    expect(world.ask).toHaveBeenCalledTimes(3)
    again.maker.start(id); await again.maker.idle()
    expect(world.ask).toHaveBeenCalledTimes(6)
    expect(again.maker.making(id).state).toBe('failed')
  })

  it('stays stopped when Stop is pressed, also for videos still being transcribed', async () => {
    const { db, auto, maker, course, transcribe, world, chaptered } = setUp()
    const answer = held<string>(); world.ask.mockReturnValueOnce(answer.promise)
    const { id, ids } = course(3); auto.added([id]); transcribe(ids[0]); transcribe(ids[1]); await soon()
    maker.stop(id); answer.resolve(GOOD); await maker.idle()
    transcribe(ids[2]); await maker.idle()
    expect([chaptered(ids), world.ask.mock.calls.length]).toEqual([1, 1])
    expect([db.autoChapters(), db.chapterJobs()]).toEqual([[], []])
  })

  it('forgets an instructional that is deleted', () => {
    const { db, auto, course } = setUp()
    const { id } = course(1); auto.added([id]); db.deleteInstructional(id)
    expect(db.autoChapters()).toEqual([])
  })
})
