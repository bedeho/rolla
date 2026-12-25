import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase } from '../src/main/database'
import { OpenAIAccess } from '../src/main/openai-access'
import { firstJson } from '../src/main/picture-quiz'
import { WatchState } from '../src/main/watch-state'
import { quizBatches, quizPauseText, quizRequest, WatchQuizService } from '../src/main/watch-quiz-service'
import {
  QUIZ_PAUSED, quizNeedsAttention, quizStuckLabel, END_LEAD_MS, pickQuestion, QuizScheduler, quizSegments, RANDOM_GAP_MS, rewatchMs, shuffledChoices, summariseQuiz, withAnswer,
  type QuizMoment, type WatchQuizQuestion,
} from '../src/shared/watch-quiz'
import { readGeneratedQuiz } from '../src/shared/watch-quiz-draft'
import type { WatchChange } from '../src/shared/types'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
const states: WatchState[] = []
afterEach(() => { vi.unstubAllGlobals(); states.splice(0).forEach(state => state.stop()); roots.splice(0).forEach(root => removeTemp(root)) })

let count = 0
function question(patch: Partial<WatchQuizQuestion> = {}): WatchQuizQuestion {
  return {
    id: `q${++count}`, videoId: 'v1', segmentStartMs: 0, segmentEndMs: 120_000, segmentTitle: 'Knee shield', chapter: true, concept: 'Frame on the hip',
    prompt: 'Where does the knee go?', choices: ['On the hip', 'On the chest', 'On the floor'], correctIndex: 0, explanation: 'It frames the hip.', evidenceMs: 40_000, stillMs: null,
    askedCount: 0, lastAskedAt: null, lastResult: null, ...patch,
  }
}

/** Plays from `from` to `to` in quarter-second steps and returns every question asked on the way. */
function play(scheduler: QuizScheduler, from: number, to: number, moment: Omit<QuizMoment, 'now'>, now = 1_000_000): WatchQuizQuestion[] {
  const asked: WatchQuizQuestion[] = []
  for (let at = from; at <= to; at += 250) {
    const found = scheduler.progress(at, { ...moment, now: now + (at - from) })
    if (found) asked.push(found)
  }
  return asked
}

describe('the parts of a video', () => {
  it('are its chapters, each ending where the next starts', () => {
    expect(quizSegments([{ title: 'Sweep', startMs: 60_000 }, { title: 'Intro', startMs: 0 }], 200_000)).toEqual([
      { startMs: 0, endMs: 60_000, title: 'Intro', chapter: true },
      { startMs: 60_000, endMs: 200_000, title: 'Sweep', chapter: true },
    ])
  })

  it('are stretches of about five minutes when it has no chapters', () => {
    const segments = quizSegments([], 16 * 60_000)
    expect(segments).toHaveLength(3)
    expect(segments[0]).toMatchObject({ startMs: 0, endMs: 320_000, title: '0:00 – 5:20', chapter: false })
    expect(segments[2].endMs).toBe(16 * 60_000)
    expect(quizSegments([], null)).toEqual([])
  })
})

describe('reading a model’s reply', () => {
  const segments = quizSegments([{ title: 'Intro', startMs: 0 }, { title: 'Sweep', startMs: 60_000 }], 200_000)
  const good = { concept: 'Hip frame', prompt: 'Where does the knee go?', choices: ['Hip', 'Chest', 'Floor'], correctChoiceIndex: 1, explanation: 'It frames.', answeredAtSeconds: 90 }

  it('keeps the well-formed questions of known segments and drops the rest', () => {
    const drafts = readGeneratedQuiz('```json\n' + JSON.stringify({ segments: [
      { segment: 2, questions: [good, { ...good, prompt: 'where does the  KNEE go?' }, { ...good, prompt: 'Two alike?', choices: ['Hip', 'hip ', 'Floor'] }, { ...good, prompt: 'Four choices?', choices: ['a', 'b', 'c', 'd'] }, { ...good, prompt: 'Taught elsewhere?', answeredAtSeconds: 5 }] },
      { segment: 9, questions: [good] },
    ] }) + '\n```', segments)
    expect(drafts.map(draft => draft.prompt)).toEqual(['Where does the knee go?', 'Taught elsewhere?'])
    expect(drafts[0]).toMatchObject({ segment: segments[1], correctIndex: 1, evidenceMs: 90_000 })
    // A time outside the chapter falls back to the chapter's start.
    expect(drafts[1].evidenceMs).toBe(60_000)
  })

  it('keeps at most three questions for a segment, and refuses a reply that is not the JSON asked for', () => {
    const many = Array.from({ length: 5 }, (_, index) => ({ ...good, prompt: `Question number ${index}?` }))
    expect(readGeneratedQuiz(JSON.stringify({ segments: [{ segment: 1, questions: many }] }), segments)).toHaveLength(3)
    expect(() => readGeneratedQuiz('Sorry, I cannot.', segments)).toThrow()
    expect(() => readGeneratedQuiz('{"questions":[]}', segments)).toThrow('no list of segments')
  })
})

describe('choosing a question', () => {
  it('takes one never asked first, then the one asked longest ago', () => {
    const a = question({ lastAskedAt: 500 })
    const b = question({ lastAskedAt: 100 })
    const c = question()
    expect(pickQuestion([a, b, c])).toBe(c)
    expect(pickQuestion([a, b])).toBe(b)
    expect(pickQuestion([])).toBeNull()
  })

  it('moves on once a question was answered, so a chapter’s question changes', () => {
    let list = [question(), question()]
    const first = pickQuestion(list, () => 0)!
    list = withAnswer(list, first.id, 'correct', 1000)
    const second = pickQuestion(list, () => 0)!
    expect(second.id).not.toBe(first.id)
    list = withAnswer(list, second.id, 'wrong', 2000)
    expect(pickQuestion(list, () => 0)!.id).toBe(first.id)
    expect(list.find(item => item.id === second.id)).toMatchObject({ askedCount: 1, lastAskedAt: 2000, lastResult: 'wrong' })
  })

  it('shows the choices in a changing order, each keeping its own number', () => {
    const shown = shuffledChoices(question(), () => 0)
    expect(shown.map(choice => choice.text)).not.toEqual(['On the hip', 'On the chest', 'On the floor'])
    expect([...shown].sort((a, b) => a.index - b.index).map(choice => choice.text)).toEqual(['On the hip', 'On the chest', 'On the floor'])
  })

  it('rewatches from a little before the answer, inside the chapter', () => {
    expect(rewatchMs(question({ segmentStartMs: 30_000, evidenceMs: 40_000 }))).toBe(35_000)
    expect(rewatchMs(question({ segmentStartMs: 38_000, evidenceMs: 40_000 }))).toBe(38_000)
  })
})

describe('after each chapter', () => {
  const first = question({ segmentStartMs: 0, segmentEndMs: 120_000 })
  const second = question({ segmentStartMs: 120_000, segmentEndMs: 300_000, segmentTitle: 'Sweep', evidenceMs: 200_000 })
  const moment = { mode: 'chapter' as const, questions: [first, second], durationMs: 300_000 }

  it('asks about a chapter as it ends, and about the last one just before the video does', () => {
    const asked = play(new QuizScheduler(), 0, 300_000, moment)
    expect(asked).toEqual([first, second])
    const scheduler = new QuizScheduler()
    expect(play(scheduler, 0, 300_000 - END_LEAD_MS - 250, moment)).toEqual([first])
    expect(play(scheduler, 300_000 - END_LEAD_MS, 300_000 - END_LEAD_MS, moment)).toEqual([second])
  })

  it('does not ask about a chapter that was skipped into near its end, or jumped past', () => {
    const scheduler = new QuizScheduler()
    expect(play(scheduler, 100_000, 125_000, moment)).toEqual([])
    const other = new QuizScheduler()
    play(other, 0, 60_000, moment)
    expect(other.progress(130_000, { ...moment, now: 0 })).toBeNull()
  })

  it('asks about a chapter mostly watched, and not twice when its end is watched again', () => {
    const scheduler = new QuizScheduler()
    expect(play(scheduler, 50_000, 125_000, moment)).toEqual([first])
    expect(play(scheduler, 110_000, 125_000, moment, 1_100_000)).toEqual([])
  })

  it('asks once, as the video ends, when it has no chapters', () => {
    const a = question({ chapter: false, segmentStartMs: 0, segmentEndMs: 150_000, evidenceMs: 30_000 })
    const b = question({ chapter: false, segmentStartMs: 150_000, segmentEndMs: 300_000, evidenceMs: 200_000, lastAskedAt: 5 })
    const asked = play(new QuizScheduler(), 0, 300_000, { mode: 'chapter', questions: [a, b], durationMs: 300_000 })
    expect(asked).toEqual([a])
    // Only about something watched on the way there.
    expect(play(new QuizScheduler(), 180_000, 300_000, { mode: 'chapter', questions: [a, b], durationMs: 300_000 })).toEqual([b])
  })
})

describe('at random moments', () => {
  const questions = [
    question({ segmentStartMs: 0, segmentEndMs: 300_000, evidenceMs: 60_000 }),
    question({ segmentStartMs: 300_000, segmentEndMs: 900_000, evidenceMs: 400_000, segmentTitle: 'Later' }),
    question({ segmentStartMs: 900_000, segmentEndMs: 1_800_000, evidenceMs: 1_000_000, segmentTitle: 'Latest' }),
  ]

  it('asks after a few minutes of watching, only about what was already taught', () => {
    const scheduler = new QuizScheduler(() => 0)
    const asked = play(scheduler, 0, RANDOM_GAP_MS[0] + 1000, { mode: 'random', questions, durationMs: 1_800_000 })
    expect(asked).toEqual([questions[0]])
    // The next comes no sooner than the shortest gap, once something else has been taught.
    const more = play(scheduler, RANDOM_GAP_MS[0] + 1250, 430_000, { mode: 'random', questions, durationMs: 1_800_000 })
    expect(more).toEqual([questions[1]])
  })

  it('waits when nothing watched since the last jump has been taught yet', () => {
    const scheduler = new QuizScheduler(() => 0)
    const moment = { mode: 'random' as const, questions: [questions[2]], durationMs: 1_800_000 }
    expect(play(scheduler, 500_000, 500_000 + RANDOM_GAP_MS[0] + 60_000, moment)).toEqual([])
    expect(play(scheduler, 990_000, 1_030_000, moment)).toEqual([questions[2]])
  })
})

describe('results', () => {
  it('add up the answers by chapter and say what to watch again', () => {
    const a = question({ videoId: 'v1', segmentStartMs: 0, segmentTitle: 'Knee shield' })
    const b = question({ videoId: 'v1', segmentStartMs: 0, segmentTitle: 'Knee shield', concept: 'Underhook first', evidenceMs: 90_000 })
    const c = question({ videoId: 'v2', segmentStartMs: 0, segmentTitle: 'Sweep', concept: 'Off-balance forward' })
    const d = question({ videoId: 'v2', segmentStartMs: 500, segmentTitle: 'Finish', concept: 'Hips over' })
    const results = summariseQuiz([a, b, c, d], [
      { questionId: c.id, result: 'skipped', answeredAt: 4 },
      { questionId: a.id, result: 'correct', answeredAt: 1 },
      { questionId: b.id, result: 'wrong', answeredAt: 2 },
      { questionId: d.id, result: 'correct', answeredAt: 3 },
      { questionId: 'gone', result: 'wrong', answeredAt: 9 },
    ], [{ id: 'v2', label: 'Volume 1' }, { id: 'v1', label: 'Volume 2' }])
    expect(results).toMatchObject({ asked: 4, correct: 2, wrong: 1, skipped: 1 })
    expect(results.segments.map(entry => [entry.videoLabel, entry.title, entry.last])).toEqual([['Volume 1', 'Sweep', 'skipped'], ['Volume 1', 'Finish', 'correct'], ['Volume 2', 'Knee shield', 'wrong']])
    expect(results.segments[2]).toMatchObject({ asked: 2, correct: 1, wrong: 1, concept: 'Underhook first', rewatchMs: 85_000 })
    expect(results.review.map(entry => entry.title)).toEqual(['Knee shield', 'Sweep'])
    expect(results.advice).toBe('1 part to watch again, starting with “Knee shield”: Underhook first.')
  })

  it('say so when there is nothing to review, or nothing answered', () => {
    const a = question()
    expect(summariseQuiz([a], [], []).advice).toMatch(/No questions answered yet/)
    expect(summariseQuiz([a], [{ questionId: a.id, result: 'wrong', answeredAt: 1 }, { questionId: a.id, result: 'correct', answeredAt: 2 }], []).review).toEqual([])
  })
})

// ---------- The service: settings, writing questions, answers ----------

const line = (startMs: number, text: string) => ({ startMs, endMs: startMs + 4000, text, language: 'en' })
const talk = (startMs: number, endMs: number) => Array.from({ length: Math.floor((endMs - startMs) / 5000) }, (_, index) => line(startMs + index * 5000, 'Keep your knee across the hip and reach for the underhook before you move'))

function reply(text: string): Response {
  return new Response(JSON.stringify({
    id: 'resp_1', status: 'completed', created_at: 0, model: 'gpt-5.6-luna',
    output: [{ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
    usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 },
  }), { headers: { 'Content-Type': 'application/json' } })
}

function setUp(options: { key?: string | null; frame?: (videoId: string, atMs: number, maxSide: number) => Promise<Buffer | null>; chapters?: Array<{ title: string; startMs: number }> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'rolla-watch-quiz-')); roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const course = db.createInstructional('Half guard')
  const video = db.createVideo({ instructionalId: course.id, title: 'Part 1', sourcePath: '/tmp/Half guard/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  db.updateVideo(video.id, { durationMs: 300_000 })
  db.replaceVideoChapters(video.id, 'publisher', options.chapters ?? [{ title: 'Intro', startMs: 0 }, { title: 'Knee shield', startMs: 20_000 }, { title: 'Sweep', startMs: 160_000 }], { volumeLabel: 'Volume 1' })
  db.replaceTranscript(video.id, 'embedded_subtitles', 'en', [line(0, 'Welcome back everybody'), ...talk(20_000, 160_000), ...talk(160_000, 300_000)])
  let settings: Record<string, unknown> = {}
  const toWindow: WatchChange[] = []
  const toPhones: WatchChange[] = []
  const state = new WatchState({ db, readSettings: () => settings, writeSettings: patch => { settings = { ...settings, ...patch } }, toWindow: change => toWindow.push(change), toPhones: change => toPhones.push(change) })
  states.push(state)
  const key = options.key === undefined ? 'test-key' : options.key
  const frames: Array<[atMs: number, maxSide: number]> = []
  const service = new WatchQuizService({
    frame: options.frame ?? (async (_, atMs, maxSide) => { frames.push([atMs, maxSide]); return Buffer.from(`frame ${atMs}`) }),
    db, openai: new OpenAIAccess(() => key), state,
    model: async () => { if (!key) throw new Error('Set up AI access first.'); return 'gpt-5.6-luna' },
    readSettings: () => settings, writeSettings: patch => { settings = { ...settings, ...patch } },
  })
  return { db, course, video, service, toWindow, toPhones, frames }
}

const generated = (segment: number, prompts: string[]) => ({
  segment, questions: prompts.map((prompt, index) => ({ concept: 'Knee across the hip', prompt, choices: ['Across the hip', 'On the floor', 'Behind the knee'], correctChoiceIndex: index % 3, explanation: 'It frames the hip.', answeredAtSeconds: 30 })),
})

describe('the quiz setting of an instructional', () => {
  it('is on until turned off, and a new instructional starts in the mode last picked', () => {
    const { db, course, service, toWindow, toPhones } = setUp()
    expect(service.setting(course.id)).toEqual({ enabled: true, mode: 'chapter', pictures: false })
    expect(service.setSetting(course.id, { mode: 'random' }, 'window')).toEqual({ enabled: true, mode: 'random', pictures: false })
    expect(service.setSetting(course.id, { enabled: false }, 'phone')).toEqual({ enabled: false, mode: 'random', pictures: false })
    // A change in Rolla's window goes to the phones; one on a phone goes to both.
    expect(toPhones).toEqual([{ what: 'quiz', instructionalId: course.id }, { what: 'quiz', instructionalId: course.id }])
    expect(toWindow).toEqual([{ what: 'quiz', instructionalId: course.id }])
    const other = db.createInstructional('Leg locks')
    expect(service.setting(other.id)).toEqual({ enabled: true, mode: 'random', pictures: false })
    expect(() => service.setSetting(course.id, { mode: 'often' }, 'phone')).toThrow('mode must be')
    expect(() => service.setting('nope')).toThrow('no longer in the library')
  })
})

describe('a video’s questions', () => {
  it('are written once from its transcript, a request per video, then kept', async () => {
    const { video, course, service, toWindow, toPhones } = setUp()
    const sent: Array<{ model: string; input: string }> = []
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const body = await new Request(input, init).json() as { model: string }
      sent.push({ model: body.model, input: JSON.stringify(body) })
      return reply(JSON.stringify({ segments: [generated(1, ['Where does the knee go?', 'Why keep the knee there?']), generated(2, ['What comes before the sweep?'])] }))
    })
    expect(service.video(video.id)).toMatchObject({ status: 'preparing', questions: [] })
    expect(service.video(video.id).status).toBe('preparing')
    await service.idle()
    expect(sent).toHaveLength(1)
    expect(sent[0].model).toBe('gpt-5.6-luna')
    // The intro says too little to ask about, so it is left out and the chapters after it are numbered from 1.
    expect(sent[0].input).toContain('Segment 1: \\"Knee shield\\" (20s to 160s)')
    expect(sent[0].input).not.toContain('Welcome back')
    expect(toWindow).toEqual([{ what: 'quiz', instructionalId: course.id }])
    expect(toPhones).toEqual([{ what: 'quiz', instructionalId: course.id }])
    const ready = service.video(video.id)
    expect(ready.status).toBe('ready')
    expect(ready.questions.map(item => [item.segmentTitle, item.prompt, item.correctIndex, item.evidenceMs])).toEqual([
      ['Knee shield', 'Where does the knee go?', 0, 30_000], ['Knee shield', 'Why keep the knee there?', 1, 30_000], ['Sweep', 'What comes before the sweep?', 0, 160_000],
    ])
    expect(ready.questions[0]).toMatchObject({ videoId: video.id, segmentStartMs: 20_000, segmentEndMs: 160_000, chapter: true, askedCount: 0, lastAskedAt: null, lastResult: null })
    await service.idle()
    expect(sent).toHaveLength(1)
  })

  it('and their answers stay when Rolla makes the chapters itself', async () => {
    const { db, video, course, service } = setUp()
    let requests = 0
    vi.stubGlobal('fetch', async () => { requests++; return reply(JSON.stringify({ segments: [generated(1, ['Which side?'])] })) })
    service.video(video.id)
    await service.idle()
    service.answer(service.video(video.id).questions[0].id, 2, 'window')
    service.keepQuestions(video.id, () => db.replaceVideoChapters(video.id, 'publisher', [{ title: 'All of it', startMs: 0 }]))
    expect(service.video(video.id).status).toBe('ready')
    await service.idle()
    expect(requests).toBe(1)
    expect(service.results(course.id).asked).toBe(1)
  })

  it('are written again when the chapters change, and the old answers go with the old questions', async () => {
    const { db, video, course, service } = setUp()
    let requests = 0
    vi.stubGlobal('fetch', async () => { requests++; return reply(JSON.stringify({ segments: [generated(1, [`Question of request ${requests}?`])] })) })
    service.video(video.id)
    await service.idle()
    const [first] = service.video(video.id).questions
    service.answer(first.id, 2, 'window')
    expect(service.results(course.id).asked).toBe(1)
    db.replaceVideoChapters(video.id, 'publisher', [{ title: 'All of it', startMs: 0 }])
    expect(service.video(video.id).status).toBe('preparing')
    await service.idle()
    expect(service.video(video.id).questions.map(item => [item.segmentTitle, item.prompt])).toEqual([['All of it', 'Question of request 2?']])
    expect(service.results(course.id).asked).toBe(0)
  })

  it('say why there are none: no transcript, no AI access, a failed request, or nothing to ask', async () => {
    const without = setUp({ key: null })
    const bare = without.db.createVideo({ instructionalId: without.course.id, title: 'Part 2', sourcePath: '/tmp/Half guard/2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    expect(without.service.video(bare.id).status).toBe('no-transcript')
    expect(without.service.video(without.video.id).status).toBe('preparing')
    await without.service.idle()
    expect(without.service.video(without.video.id)).toMatchObject({ status: 'paused', detail: 'Set up AI access first.' })

    const failing = setUp()
    vi.stubGlobal('fetch', async () => reply('I would rather not.'))
    failing.service.video(failing.video.id)
    await failing.service.idle()
    expect(failing.service.video(failing.video.id)).toMatchObject({ status: 'failed', detail: 'The model’s reply could not be read.' })

    const empty = setUp()
    vi.stubGlobal('fetch', async () => reply('{"segments":[]}'))
    empty.service.video(empty.video.id)
    await empty.service.idle()
    expect(empty.service.video(empty.video.id).status).toBe('empty')
    expect(() => empty.service.video('nope')).toThrow('no longer in the library')
  })
})

describe('a quiz that nothing can pay for', () => {
  it('is paused, saying why, when the account runs out of credit, and tried again once access is back', async () => {
    const { video, course, service, toWindow } = setUp()
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: 'You exceeded your current quota.', code: 'insufficient_quota' } }), { status: 429, headers: { 'content-type': 'application/json' } }))
    service.video(video.id)
    await service.idle()
    expect(service.video(video.id)).toMatchObject({ status: 'paused', detail: QUIZ_PAUSED.ownCredit, questions: [] })
    expect(quizNeedsAttention(service.video(video.id))).toBe(true)
    expect(quizStuckLabel(service.video(video.id))).toBe('Paused · OpenAI credit used up')
    // Access still unusable: nothing changes. Usable again: the players are told, and the next ask writes.
    toWindow.length = 0
    service.accessChanged(false)
    expect(toWindow).toEqual([])
    vi.stubGlobal('fetch', async () => reply(JSON.stringify({ segments: [generated(1, ['Where does the knee go?'])] })))
    service.accessChanged(true)
    expect(toWindow).toEqual([{ what: 'quiz' }])
    expect(service.video(video.id).status).toBe('preparing')
    await service.idle()
    expect(service.video(video.id).status).toBe('ready')
    expect(service.overview()).toEqual([])
    const [question] = service.video(video.id).questions
    service.answer(question.id, question.correctIndex, 'window')
    expect(service.overview()).toMatchObject([{ instructionalId: course.id, title: course.title, asked: 1, correct: 1, wrong: 0, skipped: 0, review: 0 }])
  })

  it('says which credit ran out', () => {
    expect(quizPauseText({ source: 'credit', fix: 'set-up-access', message: 'Your free credit is used up. Choose how to keep asking questions.' })).toBe(QUIZ_PAUSED.freeCredit)
    expect(quizPauseText({ source: 'own-key', fix: 'add-credit', message: 'no credit' })).toBe(QUIZ_PAUSED.ownCredit)
    expect(quizPauseText({ source: null, fix: 'set-up-access', message: 'Questions, quizzes and diagrams need AI access.' })).toBe(QUIZ_PAUSED.access)
  })
})

// ---------- Questions about stills ----------

describe('questions about stills', () => {
  const chapters = [{ title: 'Intro', startMs: 0 }, { title: 'Knee shield', startMs: 20_000 }, { title: 'Sweep', startMs: 110_000 }, { title: 'Back take', startMs: 210_000 }]
  const setUpStills = (options: Parameters<typeof setUp>[0] = {}) => setUp({ chapters, ...options })
  /** Answers each step by how its instructions begin, and notes what was sent. */
  function model(answers: { moments?: unknown; question?: (request: string) => unknown; check?: unknown }) {
    const sent: Array<{ step: 'text' | 'moments' | 'question' | 'check'; body: string }> = []
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.stringify(await new Request(input, init).json())
      const step = body.includes('You choose moments') ? 'moments' : body.includes('You write one multiple-choice question about a still') ? 'question' : body.includes('You check a quiz question') ? 'check' : 'text'
      sent.push({ step, body })
      return reply(JSON.stringify(step === 'text' ? { segments: [generated(1, ['Where does the knee go?']), generated(2, ['What comes before the sweep?']), generated(3, ['Which hook goes in first?'])] }
        : step === 'moments' ? answers.moments ?? { moments: [{ segment: 1, setup: 'Knee shield', answer: 'Take the underhook', answerAtSeconds: 60 }, { segment: 2, setup: 'Up on the elbow', answer: 'Come up on top', answerAtSeconds: 150 }, { segment: 3, setup: 'Behind them', answer: 'Hook first', answerAtSeconds: 240 }] }
          : step === 'question' ? (answers.question?.(body) ?? picture) : answers.check ?? { position: 'Knee shield', matches: true, answerShowing: false, problem: null }))
    })
    return { sent, steps: () => sent.map(item => item.step) }
  }
  const picture = { usable: true, frame: 'C', seen: 'the knee', concept: 'Underhook', prompt: 'What does the person on the bottom do next?', choices: ['Take the underhook', 'Lie flat', 'Let go of the knee'], correctChoiceIndex: 0, explanation: 'It starts the sweep.' }
  const written = async (service: WatchQuizService, videoId: string) => { service.video(videoId); await service.idle(); service.video(videoId); await service.idle(); return service.video(videoId) }

  it('are off until turned on, on the computer, for every instructional', async () => {
    const { db, video, course, service } = setUpStills()
    const { steps } = model({})
    expect(await written(service, video.id)).toMatchObject({ status: 'ready' })
    expect(steps()).toEqual(['text'])
    expect(service.setting(course.id).pictures).toBe(false)
    expect(() => service.setSetting(course.id, { pictures: true }, 'phone')).toThrow('on the computer')
    expect(service.setSetting(course.id, { pictures: true }, 'window')).toEqual({ enabled: true, mode: 'chapter', pictures: true })
    expect(service.setting(db.createInstructional('Leg locks').id).pictures).toBe(true)
  })

  it('are added to the written ones, for every other part, and those keep their answers', async () => {
    const { video, course, service, frames } = setUpStills()
    const { sent, steps } = model({})
    const before = await written(service, video.id)
    service.answer(before.questions[0].id, 0, 'window')
    service.setSetting(course.id, { pictures: true }, 'window')
    expect(service.video(video.id).pictures).toEqual({ status: 'preparing', detail: null })
    await service.idle()
    const after = service.video(video.id)
    expect(after.pictures).toEqual({ status: 'ready', detail: null })
    expect(after.questions.map(item => [item.segmentTitle, item.prompt, item.evidenceMs, item.stillMs])).toEqual([
      ['Knee shield', 'Where does the knee go?', 30_000, null], ['Knee shield', picture.prompt, 60_000, 57_000],
      ['Sweep', 'What comes before the sweep?', 110_000, null],
      ['Back take', 'Which hook goes in first?', 210_000, null], ['Back take', picture.prompt, 240_000, 237_000],
    ])
    expect(after.questions[0].askedCount).toBe(1)
    expect(steps().sort()).toEqual(['check', 'check', 'moments', 'question', 'question', 'text'])
    // Six frames to choose from, the last marked as after the action; the check sees one, and no transcript.
    const asked = sent.find(item => item.step === 'question')!.body
    expect(asked.match(/data:image\/jpeg/g)).toHaveLength(6)
    expect(asked.match(/"detail":"high"/g)).toHaveLength(6)
    expect(asked).toContain('F, 65s (after)')
    const check = sent.find(item => item.step === 'check')!.body
    expect(check.match(/data:image\/jpeg/g)).toHaveLength(1)
    expect(check).not.toContain('underhook before you move')
    expect(frames).toContainEqual([57_000, 1280])
    // Kept: nothing is asked for twice. Off again, they are out of the way.
    await written(service, video.id)
    expect(sent).toHaveLength(6)
    service.setSetting(course.id, { pictures: false }, 'window')
    expect(service.video(video.id).questions).toHaveLength(3)
    expect(service.video(video.id).pictures).toBeUndefined()
  })

  it('never go to a phone, and a phone never has them written', async () => {
    const { video, course, service } = setUpStills()
    const { steps } = model({})
    service.setSetting(course.id, { pictures: true }, 'window')
    service.video(video.id, 'phone')
    await service.idle()
    expect(service.video(video.id, 'phone').questions).toHaveLength(3)
    await service.idle()
    expect(steps()).toEqual(['text'])
    await written(service, video.id)
    expect(service.video(video.id).questions).toHaveLength(5)
    expect(service.video(video.id, 'phone').questions).toHaveLength(3)
  })

  it('try a part’s second moment when the first can’t be asked from a still, and leave the part out after that', async () => {
    const { video, course, service } = setUpStills()
    const moments = { moments: [40, 90].flatMap(at => [{ segment: 1, setup: 'x', answer: `answer at ${at}`, answerAtSeconds: at }, { segment: 3, setup: 'x', answer: 'never', answerAtSeconds: at + 180 }]) }
    const { steps } = model({ moments, question: request => (request.includes('answer at 90') ? picture : { usable: false, why: 'talking to the camera' }) })
    service.setSetting(course.id, { pictures: true }, 'window')
    const { questions, pictures } = await written(service, video.id)
    expect(questions.filter(item => item.stillMs !== null).map(item => [item.segmentTitle, item.evidenceMs])).toEqual([['Knee shield', 90_000]])
    expect(pictures?.status).toBe('ready')
    expect(steps().filter(step => step === 'question')).toHaveLength(4)
    expect(steps().filter(step => step === 'check')).toHaveLength(1)
  })

  it('are dropped when the check finds the answer showing or something not in the picture', async () => {
    for (const check of [{ matches: true, answerShowing: true }, { matches: false, answerShowing: false }]) {
      const { video, course, service } = setUpStills()
      model({ check })
      service.setSetting(course.id, { pictures: true }, 'window')
      expect((await written(service, video.id)).questions).toHaveLength(3)
    }
  })

  it('wait for the file when it is not on this computer, without asking the model anything', async () => {
    const { video, course, service } = setUpStills({ frame: async () => null })
    const { steps } = model({})
    service.setSetting(course.id, { pictures: true }, 'window')
    const { questions, pictures } = await written(service, video.id)
    expect(questions).toHaveLength(3)
    expect(pictures?.status).toBe('no-video')
    expect(steps()).toEqual(['text'])
  })

  it('say why they stopped, and carry on with the parts left once they are asked for again', async () => {
    const { video, course, service } = setUpStills()
    service.setSetting(course.id, { pictures: true }, 'window')
    const { steps } = model({ question: request => { if (request.includes('Hook first')) throw new Error('offline'); return picture } })
    vi.stubGlobal('fetch', ((answer: typeof fetch): typeof fetch => async (input, init) => {
      try { return await answer(input, init) } catch { return new Response(JSON.stringify({ error: { message: 'You exceeded your current quota.', code: 'insufficient_quota' } }), { status: 429, headers: { 'content-type': 'application/json' } }) }
    })(globalThis.fetch))
    const stopped = await written(service, video.id)
    expect(stopped.pictures).toEqual({ status: 'paused', detail: QUIZ_PAUSED.ownCredit })
    expect(stopped.status).toBe('ready')
    expect(stopped.questions.filter(item => item.stillMs !== null)).toHaveLength(1)
    const before = steps().length
    const { sent } = model({ moments: { moments: [{ segment: 1, setup: 'x', answer: 'y', answerAtSeconds: 240 }] } })
    service.accessChanged(true)
    expect((await written(service, video.id)).questions.filter(item => item.stillMs !== null)).toHaveLength(2)
    expect(sent.map(item => item.step)).toEqual(['moments', 'question', 'check'])
    // Neither the part that has one nor the one after it is gone through again.
    expect(sent[0].body).toContain('Back take')
    expect(sent[0].body).not.toMatch(/Knee shield|"Sweep/)
    expect(before).toBeGreaterThan(0)
  })

  it('take turns with the written ones, whichever way questions come', () => {
    const parts = Array.from({ length: 6 }, (_, index) => ({ segmentStartMs: index * 60_000, segmentEndMs: (index + 1) * 60_000, evidenceMs: index * 60_000 + 20_000 }))
    const questions = parts.flatMap(part => [question(part), question({ ...part, stillMs: part.evidenceMs })])
    const kinds = (mode: 'chapter' | 'random', length = 360_000) => play(new QuizScheduler(() => 0), 0, length, { mode, questions, durationMs: 360_000 }).map(item => (item.stillMs === null ? 'text' : 'picture'))
    expect(kinds('chapter')).toEqual(['picture', 'text', 'picture', 'text', 'picture', 'text'])
    expect(kinds('random')).toEqual(['picture', 'text'])
    // Where a part has only the one kind, that is asked.
    const written = questions.filter(item => item.stillMs === null || item.segmentStartMs % 120_000 === 0)
    expect(play(new QuizScheduler(() => 0), 60_000, 360_000, { mode: 'chapter', questions: written, durationMs: 360_000 }).map(item => item.stillMs === null)).toEqual([true, false, true, false, true])
    // One already asked waits until the others of its part have been.
    const list = [question({ prompt: 'a' }), question({ prompt: 'b', stillMs: 5000 })]
    expect(pickQuestion(withAnswer(list, list[1].id, 'correct', 1000), () => 0)?.prompt).toBe('a')
  })

  it('are read even with something after the JSON', () => {
    expect(firstJson('Here: {"a":"}","b":{"c":1}}} {"a":2}')).toEqual({ a: '}', b: { c: 1 } })
    expect(() => firstJson('no')).toThrow('no JSON')
  })
})

describe('answers', () => {
  it('are kept with the question, counted in the results, and deleted with the instructional', async () => {
    const { db, video, course, service, toPhones } = setUp()
    vi.stubGlobal('fetch', async () => reply(JSON.stringify({ segments: [generated(1, ['Where does the knee go?', 'Why keep the knee there?']), generated(2, ['What comes before the sweep?'])] })))
    service.video(video.id)
    await service.idle()
    const [a, b, c] = service.video(video.id).questions
    toPhones.length = 0
    expect(service.answer(a.id, 0, 'window')).toEqual({ result: 'correct' })
    expect(service.answer(b.id, 0, 'phone')).toEqual({ result: 'wrong' })
    expect(service.answer(c.id, null, 'phone')).toEqual({ result: 'skipped' })
    expect(toPhones).toHaveLength(3)
    expect(() => service.answer(a.id, 3, 'phone')).toThrow('not one of the question’s choices')
    expect(() => service.answer('nope', 0, 'phone')).toThrow('no longer there')
    expect(service.video(video.id).questions.map(item => [item.askedCount, item.lastResult])).toEqual([[1, 'correct'], [1, 'wrong'], [1, 'skipped']])
    const results = service.results(course.id)
    expect(results).toMatchObject({ asked: 3, correct: 1, wrong: 1, skipped: 1 })
    expect(results.review.map(entry => [entry.videoLabel, entry.title, entry.last])).toEqual([['Volume 1', 'Knee shield', 'wrong'], ['Volume 1', 'Sweep', 'skipped']])
    db.deleteInstructional(course.id)
    expect(db.watchQuizQuestions([video.id])).toEqual([])
    expect(db.watchQuizAnswers([video.id])).toEqual([])
    expect(db.watchQuizSetting(course.id)).toBeNull()
  })
})

describe('the request', () => {
  it('gives each part its title, its span and its lines stamped in seconds, in batches of a manageable size', () => {
    const segments = quizSegments([{ title: 'A', startMs: 0 }, { title: 'B', startMs: 600_000 }], 1_200_000)
    const long = Array.from({ length: 400 }, (_, index) => line(index * 1500, 'one two three four five six seven eight nine ten'))
    const batches = quizBatches(segments, [...long, ...talk(600_000, 1_200_000)])
    expect(batches.map(batch => batch.map(part => part.segment.title))).toEqual([['A'], ['B']])
    expect(quizRequest('Half guard', 'Part 1', batches[1]).split('\n').slice(0, 5)).toEqual([
      'Instructional: Half guard', 'Video: Part 1', '', '## Segment 1: "B" (600s to 1200s)', '[600s] Keep your knee across the hip and reach for the underhook before you move',
    ])
  })
})
