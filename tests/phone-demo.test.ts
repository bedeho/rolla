import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connectionState, disconnect, onEvent, openMedia, rpc, useLocal } from '../phone/src/connection'
import { DEMO_CODE, demoLibrary, isDemoCode, type DemoContent } from '../phone/src/demo'
import type { PhoneEvent } from '../src/renderer/src/phone-link'
import { newPairingCode, readPairingCode } from '../src/shared/phone-pairing'
import { previewPlace } from '../src/shared/timeline-preview'
import { QUIZ_CHOICES } from '../src/shared/watch-quiz'

const SOURCE = join(__dirname, '../mobile/demo')
const text = readFileSync(join(SOURCE, 'library.json'), 'utf8')
const content = JSON.parse(text) as DemoContent

function setUp(saved = new Map<string, string>()) {
  const events: PhoneEvent[] = []
  const asked: string[] = []
  let now = 1000
  const library = demoLibrary({
    load: async file => { asked.push(file); return new TextEncoder().encode(file === 'library.json' ? text : file).buffer as ArrayBuffer },
    changed: event => events.push(event),
    storage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => { saved.set(key, value) } },
    now: () => ++now,
  })
  return { ...library, events, asked, saved }
}

describe('the code of the sample library', () => {
  it('is read however it is typed', () => {
    for (const typed of [DEMO_CODE, 'demo-2026', ' Demo 2026 ', 'DEMO2026', 'DEMO–2O26', 'dem0-2026']) expect(isDemoCode(typed), typed).toBe(true)
    for (const typed of ['', 'DEMO', 'DEMO-2027', 'DEMO-20266']) expect(isDemoCode(typed), typed).toBe(false)
  })

  it('is never the code of a computer', () => {
    expect(readPairingCode(DEMO_CODE)).toBeNull()
    for (let i = 0; i < 500; i++) expect(newPairingCode()).not.toMatch(/[O0]/)
  })
})

describe('the content of the sample library', () => {
  it('has a picture, texts and an answerable question for every chapter', () => {
    for (const { id, chapters } of content.instructionals) {
      expect(existsSync(join(SOURCE, 'pictures', `${id}-cover.jpg`))).toBe(true)
      chapters.forEach((chapter, index) => {
        expect(existsSync(join(SOURCE, 'pictures', `${id}-${index + 1}.jpg`)), `${id} ${index + 1}`).toBe(true)
        expect(chapter.lines[chapter.question.line], chapter.title).toBeTruthy()
        expect(new Set(chapter.question.choices).size, chapter.title).toBe(QUIZ_CHOICES)
      })
    }
  })

  it('uses only labels and areas it has', () => {
    const areas = content.areas.map(area => area.id)
    for (const label of content.labels) if (label.category) expect(areas).toContain(label.category)
    for (const { labels } of content.instructionals) for (const label of labels) expect(content.labels.map(item => item.id)).toContain(label)
  })
})

describe('the sample library', () => {
  it('lists its instructionals, not watched yet', async () => {
    const { request } = setUp()
    const { instructionals } = await request('library', {})
    expect(instructionals.map(item => [item.title, item.durationMs, item.watchedMs, item.resume?.chapter])).toEqual([
      ['The Closed Guard Clockwork by Otávio Quintela', 154_000, 0, undefined],
      ['Torreando Tempo Passing by Otávio Quintela', 140_000, 0, undefined],
    ])
    const catalogue = await request('catalogue', {})
    expect(catalogue.applied[0].labels.map(([index]) => catalogue.labels[index].name)).toEqual(['Otávio Quintela', 'Closed guard', 'Armbar', 'Spider guard'])
  })

  it('has chapters and subtitles that run through the whole video', async () => {
    const { request } = setUp()
    const { videos: [video] } = await request('instructional', { id: 'closed-guard' })
    expect(video.chapters.map(chapter => chapter.startMs)).toEqual([0, 21_000, 56_000, 84_000, 126_000])
    const subtitles = await request('subtitles', { videoId: 'closed-guard' })
    expect(subtitles[0].startMs).toBe(0)
    subtitles.slice(1).forEach((line, index) => expect(line.startMs).toBe(subtitles[index].endMs))
    expect(subtitles.at(-1)!.endMs).toBe(video.durationMs)
  })

  it('keeps what is watched, and says where to carry on', async () => {
    const { request, events } = setUp()
    await request('record', { videoId: 'closed-guard', startMs: 0, endMs: 30_000 })
    await request('record', { videoId: 'closed-guard', startMs: 20_000, endMs: 60_000 })
    await request('place', { instructionalId: 'closed-guard', videoId: 'closed-guard', positionMs: 60_000 })
    const [first] = (await request('library', {})).instructionals
    expect([first.watchedMs, first.resume?.positionMs, first.resume?.chapter]).toEqual([60_000, 60_000, 'Cutting the angle'])
    expect(events.map(event => event.what)).toEqual(['watch', 'watch', 'place'])
  })

  it('keeps where each chapter was left', async () => {
    const { request } = setUp()
    for (const positionMs of [30_000, 85_000, 100_000, 40_000]) await request('place', { instructionalId: 'closed-guard', videoId: 'closed-guard', positionMs })
    // 85 s is only just into its chapter.
    expect((await request('instructional', { id: 'closed-guard' })).places!.map(place => place.positionMs)).toEqual([100_000, 40_000])
  })

  it('keeps favourites, stars, viewed marks and settings the next time it is opened', async () => {
    const saved = new Map<string, string>()
    const first = setUp(saved)
    await first.request('setFavourite', { instructionalId: 'torreando', favourite: true })
    await first.request('setMark', { videoId: 'closed-guard', startMs: 84_000, favourite: true })
    await first.request('setMark', { videoId: 'closed-guard', startMs: 84_000, viewed: true })
    await first.request('setPreferences', { rate: 1.5 })
    await first.request('setQuizSetting', { instructionalId: 'torreando', enabled: false })
    const { request } = setUp(saved)
    expect((await request('library', {})).instructionals.map(item => item.favourite)).toEqual([false, true])
    expect(await request('favouriteChapters', {})).toEqual([{ instructionalId: 'closed-guard', videoId: 'closed-guard', startMs: 84_000, title: 'The armbar', volumeLabel: null }])
    expect((await request('instructional', { id: 'closed-guard' })).marks).toEqual([{ videoId: 'closed-guard', startMs: 84_000, favourite: true, viewed: true }])
    expect(await request('preferences', {})).toEqual({ rate: 1.5, subtitles: true, subtitleSize: 'medium' })
    expect([(await request('quizSetting', { instructionalId: 'torreando' })).enabled, (await request('quizSetting', { instructionalId: 'closed-guard' })).enabled]).toEqual([false, true])
    await request('setFavourite', { instructionalId: 'torreando', favourite: false })
    expect((await request('library', {})).instructionals.some(item => item.favourite)).toBe(false)
  })

  it('asks its questions and keeps the answers', async () => {
    const { request } = setUp()
    const quiz = (await request('quiz', { videoId: 'torreando' }))!
    expect([quiz.status, quiz.questions.length]).toEqual(['ready', 5])
    for (const question of quiz.questions) {
      expect(question.evidenceMs).toBeGreaterThanOrEqual(question.segmentStartMs)
      expect(question.evidenceMs).toBeLessThan(question.segmentEndMs)
    }
    const [right, wrong, skipped] = quiz.questions
    expect(await request('quizAnswer', { questionId: right.id, choice: right.correctIndex })).toEqual({ result: 'correct' })
    expect(await request('quizAnswer', { questionId: wrong.id, choice: 2 })).toEqual({ result: 'wrong' })
    expect(await request('quizAnswer', { questionId: skipped.id, choice: null })).toEqual({ result: 'skipped' })
    expect((await request('quiz', { videoId: 'torreando' }))!.questions.map(question => question.lastResult)).toEqual(['correct', 'wrong', 'skipped', null, null])
    const results = await request('quizResults', { instructionalId: 'torreando' })
    expect(results.segments.map(segment => segment.title)).toEqual(['Introduction', 'Grips and distance', 'The step around'])
  })

  it('starts again from what it cannot read, and refuses what it does not have', async () => {
    const { request } = setUp(new Map([['rolla-demo', '{not json']]))
    expect((await request('library', {})).instructionals).toHaveLength(2)
    await expect(request('instructional', { id: 'other' })).rejects.toThrow('no longer in the library')
  })

  it('tries again each time its content could not be read', async () => {
    let failures = 2
    const { request } = demoLibrary({
      load: async () => { if (failures-- > 0) throw new Error('Not now.'); return new TextEncoder().encode(text).buffer as ArrayBuffer },
      changed: () => undefined, storage: { getItem: () => null, setItem: () => undefined },
    })
    for (let i = 0; i < 2; i++) await expect(request('library', {})).rejects.toThrow('Not now.')
    expect((await request('library', {})).instructionals).toHaveLength(2)
  })

  it('finds the file of a video, cover, chapter picture and timeline picture', async () => {
    const { media, asked } = setUp()
    await media({ kind: 'play', videoId: 'torreando', startMs: 70_000, quality: '1080p' })
    await media({ kind: 'cover', instructionalId: 'torreando' })
    await media({ kind: 'still', videoId: 'torreando', atMs: 0 })
    await media({ kind: 'still', videoId: 'torreando', atMs: 139_000 })
    await media({ kind: 'preview', videoId: 'torreando', sheet: previewPlace(139_000).sheet })
    expect(asked.slice(1)).toEqual(['torreando.mp4', 'torreando-cover.jpg', 'torreando-1.jpg', 'torreando-5.jpg', 'torreando-sheet-1.jpg'])
  })
})

describe('the connection to a library on the phone', () => {
  beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }))
  afterEach(() => { disconnect(); vi.unstubAllGlobals() })

  it('is there at once, answers requests and passes on what changed, until it is left', async () => {
    let changed: (event: PhoneEvent) => void = () => undefined
    const heard: PhoneEvent[] = []
    onEvent(event => heard.push(event))
    useLocal(tell => { changed = tell; return setUp() })
    expect(connectionState()).toMatchObject({ stage: 'connected', paired: false, server: null })
    expect((await rpc('library', {})).instructionals).toHaveLength(2)
    changed({ event: 'changed', what: 'marks' })
    disconnect()
    changed({ event: 'changed', what: 'marks' })
    expect(heard).toHaveLength(1)
    expect(connectionState().stage).not.toBe('connected')
  })

  it('sends a whole video from its start, after the player has its channel', async () => {
    useLocal(() => setUp())
    const calls: unknown[] = []
    await new Promise<void>((resolve, reject) => {
      const channel = openMedia({ kind: 'play', videoId: 'closed-guard', startMs: 90_000, quality: '360p' }, {
        initialCredit: 1,
        onStart: start => calls.push(start),
        onBytes: bytes => calls.push([new TextDecoder().decode(bytes), channel.received()]),
        onEnd: resolve, onError: reject,
      })
    })
    expect(calls).toEqual([{ startMs: 0, quality: '720p' }, ['closed-guard.mp4', 'closed-guard.mp4'.length]])
  })

  it('sends nothing more once the channel is closed', async () => {
    useLocal(() => setUp())
    const heard = vi.fn()
    openMedia({ kind: 'cover', instructionalId: 'closed-guard' }, { initialCredit: 1, onBytes: heard, onEnd: heard, onError: heard }).close()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(heard).not.toHaveBeenCalled()
  })
})
