import Database from 'better-sqlite3'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkAgainstNotes, checkChart, checkNotes, type AgentNotes } from '../src/main/chart-agent/checks'
import { correct, instructionalText, newRun, replyMicros, runChartAgent, takeNotes, type AgentReply, type AgentRequest } from '../src/main/chart-agent/agent'
import { wantedPictures } from '../src/main/chart-agent/pictures'
import { ChartMaker } from '../src/main/chart-maker'
import { AppDatabase } from '../src/main/database'
import { streamResponse } from '../src/main/openai-stream'
import { chartBlock, readChart, withoutCharts, type AgentChart, type ChartMaking, type ShownChart } from '../src/shared/agent-chart'
import type { ApiAvailability } from '../src/shared/api-key'
import { classifyOpenAIError } from '../src/shared/openai-failure'
import { removeTemp } from './helpers/temp'

const clip = (start: number, duration = 6) => ({ video: 'v1', start, duration })
const state = (id: string, kind: 'initial' | 'middle' | 'terminal', place: string): AgentChart['states'][number] => ({
  id, name: `State ${id}`, description: 'Where they are.', kind, you: 'On your back', they: 'Standing', introduced: clip(10), picture: { video: 'v1', at: 12 }, places: [place],
  ...(kind === 'terminal' ? { outcome: { winner: 'you' as const, type: 'points' as const } } : {}),
})
const NOTES: AgentNotes = {
  places: [{ id: 'p-guard', name: 'Guard', you: 'Back', they: 'Standing' }, { id: 'p-top', name: 'Top', you: 'Top', they: 'Back' }],
  notes: [{ id: 'n-sweep', where: clip(20, 20), begins: 'p-guard', begins_shown_by: { how: 'said', at: 20, words: 'from the open guard here' }, depends_on: null, actor: 'you', move: 'Sweep them', ends: 'p-top' }],
}
const CHART: AgentChart = {
  title: 'Guard `basics`', summary: 'One sweep.', players: { you: 'The guard player', they: 'The passer' },
  states: [state('s-guard', 'initial', 'p-guard'), state('s-top', 'terminal', 'p-top')], junctions: [],
  actions: [{ id: 'a-sweep', name: 'Sweep', actor: 'you', from: 's-guard', to: 's-top', condition: null, shown: clip(20, 20), preview: clip(25), notes: ['n-sweep'] }],
  groups: [], left_out: [], doubts: [],
}
const VIDEOS = { v1: { title: 'Volume 1', path: '/nowhere.mp4', duration: 1800 } }
const SAID = { v1: [[18, 'Now from the open'], [21, 'guard here we sweep.']] as Array<[number, string]> }

const usage = { input_tokens: 1000, output_tokens: 100, input_tokens_details: { cached_tokens: 500, cache_write_tokens: 200 } }
const says = (value: unknown): AgentReply => ({ status: 'completed', usage, output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: typeof value === 'string' ? value : JSON.stringify(value) }] }] })
const calls = (name: string, input: unknown): AgentReply => ({ status: 'completed', usage, output: [{ type: 'reasoning', id: 'rs_1' }, { type: 'function_call', id: 'fc_1', call_id: 'c1', name, arguments: JSON.stringify(input) }] })
const GOOD = [calls('view_frames', { moments: [{ video: 'v1', at: 25 }] }), calls('save_notes', NOTES), says(CHART)]

describe('the checks', () => {
  it('finds nothing wrong with a sound chart', () => {
    expect(checkNotes(NOTES, VIDEOS, SAID, [])).toEqual([])
    expect(checkChart(CHART, VIDEOS)).toEqual({ mistakes: [], questions: [] })
    expect(checkAgainstNotes(CHART, NOTES)).toEqual([])
  })
  it('finds words that were not said, and pictures never looked at', () => {
    const note = { ...NOTES.notes[0], begins_shown_by: { how: 'said' as const, at: 20, words: 'from the closed guard' }, depends_on: { how: 'seen' as const, at: 300, words: 'their arm', text: 'They post' } }
    const wrong = checkNotes({ ...NOTES, notes: [note] }, VIDEOS, SAID, [['v1', 20, 40]]).join('\n')
    expect(wrong).toMatch(/they are not: "from the closed guard"/)
    expect(wrong).toMatch(/never asked for a picture there/)
  })
  it('wants exactly one arm of a junction to apply at a time', () => {
    const junction = { id: 'j-post', name: 'Do they post?', decided_by: 'they' as const, places: ['p-guard'] }
    const arm = (id: string, text: string | null) => ({ ...CHART.actions[0], id, from: 'j-post', condition: text ? { text, about: 'they' as const } : null })
    const chart = { ...CHART, junctions: [junction], actions: [{ ...CHART.actions[0], to: 'j-post' }, arm('a-one', null), arm('a-two', null)] }
    expect(checkChart(chart, VIDEOS).mistakes.join('\n')).toMatch(/only one can be the default/)
    expect(checkChart({ ...chart, actions: [chart.actions[0], arm('a-one', null), arm('a-two', 'They post')] }, VIDEOS).mistakes).toEqual([])
  })
  it('finds dead ends, moves after the end, and times outside the video', () => {
    const wrong = checkChart({ ...CHART, actions: [{ ...CHART.actions[0], from: 's-top', to: 's-guard', shown: clip(1795, 20) }] }, VIDEOS).mistakes.join('\n')
    expect(wrong).toMatch(/s-top: it is terminal, yet a-sweep leaves it/)
    expect(wrong).toMatch(/s-guard: nothing leaves it/)
    expect(wrong).toMatch(/ends after the video/)
  })
})

describe('the agent', () => {
  const options = (replies: AgentReply[]) => {
    const run = newRun(instructionalText({ name: 'Guard', description: '', videos: VIDEOS, transcripts: SAID }), 'a-model', 'medium')
    const asked: AgentRequest[] = []
    return { run, asked, videos: VIDEOS, transcripts: SAID, maxMicros: 1e6, save: vi.fn(), pictures: vi.fn(async () => [{ type: 'input_text' as const, text: 'v1 at 25' }]), ask: async (request: AgentRequest) => { asked.push(structuredClone(request)); return replies.shift()! } }
  }

  it('looks, hands in notes, and returns the chart as the model wrote it', async () => {
    const world = options([...GOOD])
    expect(await runChartAgent(world)).toEqual(CHART)
    expect(world.pictures).toHaveBeenCalledTimes(1)
    expect(world.save).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(world.asked[2].input)).toContain('Saved: 1 notes, 2 places. Nothing wrong was found.')
    // What was sent before stays word for word, so that OpenAI reads it from its cache.
    expect(world.asked[2].input.slice(0, world.asked[1].input.length)).toEqual(world.asked[1].input)
    expect(world.run.micros).toBeCloseTo(3 * replyMicros(usage))
  })
  it('sends mistakes back, and puts the model’s own corrections in', async () => {
    const wrong = { ...CHART, actions: [{ ...CHART.actions[0], preview: clip(25, 30) }] }
    const world = options([GOOD[1], says(wrong), says({ replace: { actions: CHART.actions }, remove: [] })])
    expect(await runChartAgent(world)).toEqual(CHART)
    expect(JSON.stringify(world.asked[2].input.at(-1))).toContain('the preview must last 2 to 10 seconds')
  })
  it('gives up after three rounds of corrections, with the chart it has', async () => {
    const world = options([GOOD[1], ...Array.from({ length: 4 }, () => says({ ...CHART, actions: [{ ...CHART.actions[0], preview: clip(25, 30) }] }))])
    expect((await runChartAgent(world)).title).toBe(CHART.title)
    expect(world.asked).toHaveLength(5)
  })
  it('does not ask again when the model declines, and stops at the most it may cost', async () => {
    const declined = options([says('I can’t help with that.'), ...GOOD])
    await expect(runChartAgent(declined)).rejects.toThrow(/made no chart of this. I can’t help/)
    expect(declined.asked).toHaveLength(1)
    await expect(runChartAgent({ ...options([...GOOD]), maxMicros: 1 })).rejects.toThrow(/save your credit/)
  })
  it('merges notes and corrections by ID', () => {
    const next = takeNotes(NOTES, { places: [{ ...NOTES.places[0], name: 'Open guard' }], remove: ['n-sweep'] })
    expect(next.places.map(place => place.name)).toEqual(['Open guard', 'Top'])
    expect(next.notes).toEqual([])
    expect(correct(CHART, { replace: { title: 'New' }, remove: ['a-sweep'] })).toMatchObject({ title: 'New', actions: [], states: CHART.states })
  })
  it('answers a wrong request for pictures in words, and keeps moments inside the video', () => {
    expect(wantedPictures('view_frames', { moments: [{ video: 'v9', at: 3 }, { video: 'v1', at: 9999 }] }, VIDEOS).map(wanted => wanted.text)).toEqual(['There is no video "v9".', 'v1 at 1799'])
    expect(wantedPictures('view_sheets', { stretches: [{ video: 'v1', start: 10, end: 20, pictures: 6 }] }, VIDEOS)[0]).toMatchObject({ seconds: [10, 12, 14, 16, 18, 20], columns: 3 })
  })
})

describe('a chart in an answer', () => {
  const shown: ShownChart = { version: 1, chart: CHART, videos: { v1: { id: 'video-1', title: 'Volume 1' } } }
  it('comes back whole, and can’t end its block early', () => {
    const text = chartBlock({ ...shown, chart: { ...CHART, summary: '```\nnot the end' } })
    expect(text.split('```')).toHaveLength(3)
    expect(readChart(text.split('\n')[1])?.chart.summary).toBe('```\nnot the end')
    expect(readChart('{"version":2}')).toBeNull()
  })
  it('is kept with its instructional, and is moved out of its conversation', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-kept-')); const file = join(root, 'library.sqlite')
    let db = new AppDatabase(file)
    const { id } = db.createInstructional('Guard by Someone')
    const session = db.sessionForInstructional(id, 'Guard by Someone').id
    db.addMessage(session, 'user', 'Draw it')
    db.addMessage(session, 'assistant', `Here it is.\n${chartBlock(shown)}`)
    db.addMessage(session, 'assistant', chartBlock(shown))
    // As a library was before charts had a list.
    db.close()
    const older = new Database(file); older.exec('DROP TABLE made_charts'); older.close()
    db = new AppDatabase(file)
    expect(db.charts(id).map(chart => chart.shown)).toEqual([shown])
    // An answer that has a chart in it stays an answer.
    expect(db.messages(session).map(message => message.text.split('\n')[0])).toEqual(['Draw it', 'Here it is.'])
    db.addChart(id, { ...shown, chart: { ...CHART, title: 'Second' } }, '2999-01-01T00:00:00.000Z')
    expect(db.charts(id).map(chart => chart.shown.chart.title)).toEqual(['Second', 'Guard `basics`'])
    // One that was deleted does not come back from its message.
    db.removeChart(db.charts(id)[1].id); db.close(); db = new AppDatabase(file)
    expect(db.charts(id)).toHaveLength(1)
    db.deleteInstructional(id)
    expect(db.charts(id)).toEqual([])
    db.close(); removeTemp(root)
  })
  it('is remembered in one line', () => expect(withoutCharts(`Before\n${chartBlock(shown)}\nAfter`)).toBe('Before\n[flow chart shown: Guard `basics`. Positions: State s-guard; State s-top]\nAfter'))
})

describe('one request', () => {
  afterEach(() => vi.unstubAllGlobals())
  const answer = (text: string, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(text, { status })))
  const event = (value: object) => `event: x\ndata: ${JSON.stringify(value)}\n\n`
  it('returns the finished response', async () => {
    answer(event({ type: 'response.created', response: {} }) + event({ type: 'response.completed', response: { status: 'completed' } }))
    expect(await streamResponse('https://x.test', 'key', {})).toEqual({ status: 'completed' })
  })
  it('fails in ways the app understands', async () => {
    const kind = () => streamResponse('https://x.test', 'key', {}).then(() => 'none', error => classifyOpenAIError(error).kind)
    answer(event({ type: 'response.created' })); expect(await kind()).toBe('unreachable')
    answer(event({ type: 'response.failed', response: { error: { code: 'server_error', message: 'Oops' } } })); expect(await kind()).toBe('service-error')
    answer(event({ type: 'error', code: 'rate_limit_exceeded', message: 'Slow down' })); expect(await kind()).toBe('rate-limited')
    answer(JSON.stringify({ error: { code: 'credits_exhausted', message: 'Used up' } }), 402); expect(await kind()).toBe('credit-used-up')
  })
})

describe('making a chart in the background', () => {
  const roots: string[] = []; const makers: ChartMaker[] = []
  afterEach(() => { makers.splice(0).forEach(maker => maker.shutdown()); roots.splice(0).forEach(root => removeTemp(root)) })
  const OWN_KEY: ApiAvailability = { usable: true, source: 'own-key', models: [], message: null, fix: null }
  const ON_CREDIT: ApiAvailability = { ...OWN_KEY, source: 'credit' }

  function setUp() {
    const root = mkdtempSync(join(tmpdir(), 'rolla-charts-')); roots.push(root)
    const db = new AppDatabase(join(root, 'library.sqlite'))
    const { id } = db.createInstructional('Guard by Someone')
    const video = db.createVideo({ instructionalId: id, title: 'Volume 1', sourcePath: '/tmp/Guard/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.updateVideo(video.id, { durationMs: 1_800_000, stage: 'ready' })
    db.replaceTranscript(video.id, 'embedded_subtitles', 'en', SAID.v1.map(([at, text]) => ({ startMs: at * 1000, endMs: at * 1000 + 2000, text, language: 'en' })))
    const world = { availability: OWN_KEY, here: 'local' as 'local' | 'missing', replies: [...GOOD] as Array<AgentReply | Error>, asked: [] as AgentRequest[], kept: [] as ShownChart[], onAsk: () => undefined as void }
    const folder = join(root, 'runs')
    const open = () => {
      const emitted: ChartMaking[] = []
      const maker = new ChartMaker({
        db, folder, availability: async () => world.availability, failed: error => classifyOpenAIError(error).message, description: () => 'About guard.', fileState: async () => world.here,
        emit: making => emitted.push(making), keep: (_, shown) => world.kept.push(shown), pictures: async () => [{ type: 'input_text', text: 'v1 at 25' }],
        ask: async request => { world.asked.push(structuredClone(request)); world.onAsk(); const next = world.replies.shift()!; if (next instanceof Error) throw next; return structuredClone(next) },
      })
      makers.push(maker)
      return { maker, emitted }
    }
    return { db, id, video, world, folder, open, ...open() }
  }

  it('makes it, hands it over once, and leaves nothing behind', async () => {
    const { db, id, video, world, folder, maker, emitted } = setUp()
    expect(maker.making(id)).toMatchObject({ state: 'idle', notReady: null })
    expect(maker.start(id).state).toBe('working')
    maker.start(id)
    await maker.idle()
    expect(world.kept).toEqual([{ version: 1, chart: CHART, videos: { v1: { id: video.id, title: 'Volume 1' } } }])
    expect(JSON.stringify(world.asked[0].input[1])).toContain('About guard.')
    expect(emitted.filter(making => making.made)).toHaveLength(1)
    expect(new Set(emitted.map(making => making.step))).toEqual(new Set([null, 'reading', 'looking', 'noting', 'drawing', 'checking']))
    expect(db.chartJobs()).toEqual([]); expect(readdirSync(folder)).toEqual([])
  })

  it('goes on after losing the connection without paying for finished work again', async () => {
    const { id, world, maker } = setUp()
    world.replies.splice(2, 0, new Error('fetch failed'))
    maker.start(id); await maker.idle()
    expect(maker.making(id)).toMatchObject({ state: 'waiting', pause: null })
    maker.connectionMayBeBack(); await maker.idle()
    expect(world.asked).toHaveLength(4)
    expect(world.asked[3]).toEqual(world.asked[2])
    expect(world.kept).toHaveLength(1)
  })

  it('goes on after Rolla was closed', async () => {
    const { db, id, world, maker, open } = setUp()
    // It is closed while the second reply is on its way: that one is paid for, so it is kept too.
    world.onAsk = () => { if (world.asked.length === 2) maker.shutdown() }
    maker.start(id); await maker.idle()
    expect(db.chartJobs()[0]).toMatchObject({ status: 'waiting', attempts: 0 })
    const next = open(); next.maker.recover(); await next.maker.idle()
    expect(world.asked).toHaveLength(3)
    expect(world.kept).toHaveLength(1)
  })

  it('pauses when credit runs out, asks before a key pays for the rest, and then leaves out thinking the key can’t read', async () => {
    const { id, world, maker } = setUp()
    world.availability = ON_CREDIT
    world.replies.splice(1, 0, Object.assign(new Error('Used up'), { status: 402, error: { code: 'credits_exhausted' } }))
    maker.start(id); await maker.idle()
    expect(maker.making(id)).toMatchObject({ state: 'paused', pause: 'credit' })
    world.availability = OWN_KEY
    maker.accessChanged(true); await maker.idle()
    expect(maker.making(id)).toMatchObject({ state: 'paused', pause: 'own-key' })
    maker.resume(id); await maker.idle()
    expect(world.kept).toHaveLength(1)
    expect(world.asked[2].input.map(item => item.type)).toEqual([undefined, undefined, 'function_call', 'function_call_output'])
    expect(world.asked[2].input[2]).not.toHaveProperty('id')
  })

  it('says why there is no chart, and begins anew when tried again', async () => {
    const { id, world, maker, folder } = setUp()
    world.replies = [says('No.')]
    maker.start(id); await maker.idle()
    expect(maker.making(id)).toMatchObject({ state: 'failed', message: 'The AI made no chart of this. No.' })
    expect(readdirSync(folder)).toEqual([])
    world.replies = [...GOOD]; maker.resume(id); await maker.idle()
    expect(world.kept).toHaveLength(1)
  })

  it('stops at once, and pays for nothing when a video is not there', async () => {
    const { db, id, world, maker } = setUp()
    maker.start(id); maker.stop(id); await maker.idle()
    expect(db.chartJobs()).toEqual([]); expect(world.kept).toEqual([])
    world.asked = []; world.here = 'missing'
    maker.start(id); await maker.idle()
    expect(maker.making(id)).toMatchObject({ state: 'paused', pause: 'videos' }); expect(world.asked).toEqual([])
  })
})
