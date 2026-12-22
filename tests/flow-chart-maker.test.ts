// Rolla making a flow chart itself, from a transcript to the drawing's source, with the model
// played by canned answers to each kind of question.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnalysisService, withoutDrawings } from '../src/main/analysis'
import { AppDatabase } from '../src/main/database'
import { makeFlowCharts, type ChartStage, type TeachingUnit } from '../src/main/flow-chart-maker'
import { FlowChartService } from '../src/main/flow-chart-service'
import { OpenAIAccess } from '../src/main/openai-access'
import { teachingUnits } from '../src/main/teaching-units'
import { flowChartAnswer } from '../src/shared/flow-chart-answer'
import { clipLines, emptyDraft, endInEachSystem, joinPositions, settleSystems, startsOf, tidyDraft, type Draft } from '../src/shared/flow-chart-build'
import { checkFlowCharts, flowChartMermaid, insideSystem, systemsIn, systemOpenAtFirst } from '../src/shared/flow-chart'
import { INSTRUCTIONAL_MAP_PROMPT } from '../src/shared/instructional-map'
import { responsesStream } from './fake-responses'
import { removeTemp } from './helpers/temp'

const unit = (title: string, count: number, from: number): TeachingUnit => ({ title, video: 'Part 1', chapter: true, lines: Array.from({ length: count }, (_, index) => ({ videoId: 'v', startMs: (from + index) * 10_000, endMs: (from + index) * 10_000 + 9_000, text: `Words of line ${from + index}.` })) })
const units = [unit('Welcome', 1, 0), unit('Breaking posture', 4, 1), unit('Sweeps', 5, 5)]

/** What a small model finds: the hub is there twice, and both answers from it are written as a free choice. */
const READ = {
  positions: [
    { id: 'M1', name: 'Closed guard', line: 1, ends: null }, { id: 'b', name: 'Closed guard, their posture broken', line: 3, ends: null },
    { id: 'c', name: 'Closed guard with their posture broken down', line: 5, ends: null }, { id: 'd', name: 'Mount after the hip bump', line: 7, ends: 'finish' }, { id: 'e', name: 'On top after taking the ankle', line: 9, ends: 'finish' },
  ],
  moves: [
    { from: 'M1', to: 'b', by: 'you', does: 'Pull them down with the knees', line: 2 }, { from: 'c', to: 'd', by: 'you', does: 'Hip bump over the post', line: 6 },
    { from: 'c', to: 'e', by: 'you', does: 'Take the ankle if they stand up', line: 8 },
  ],
  skipped: [{ chapter: 1, why: 'Introduction' }],
}
const ANSWERS: Partial<Record<ChartStage, object>> = {
  survey: { positions: ['Closed guard, their posture upright', 'Turtle'] },
  read: READ,
  join: { groups: [{ members: [2, 3], name: 'Closed guard, their posture broken down' }] },
  attach: { starts: [] },
  choose: { choices: [{ position: 1, moves: [{ move: 1, because: 'default' }, { move: 2, because: 'opponent', they: 'Stands up', position: 'Opponent standing in your closed guard' }] }] },
  arrange: { title: 'Closed guard', scope: 'You are on the bottom in closed guard.', systems: [] },
  reword: { lines: [{ line: 1, text: 'Take the ankle and push the hip' }] },
}
const playing = (answers: Partial<Record<ChartStage, object | string>>, asked: Array<{ stage: ChartStage; prompt: string }> = []) => async ({ stage, prompt }: { stage: ChartStage; prompt: string }) => {
  asked.push({ stage, prompt }); const answer = answers[stage] ?? ANSWERS[stage]
  return typeof answer === 'string' ? answer : JSON.stringify(answer)
}

describe('making a flow chart with a small model', () => {
  it('joins what is the same, finds the opponent move behind a choice, and passes every check', async () => {
    const asked: Array<{ stage: ChartStage; prompt: string }> = []
    const result = await makeFlowCharts({ units, ask: playing({}, asked) })
    expect(asked.map(item => item.stage)).toEqual(['survey', 'read', 'join', 'choose', 'reword', 'arrange'])
    const [chart] = result.charts
    expect(chart.title).toBe('Closed guard')
    expect(chart.positions.map(position => position.name)).toEqual(['Closed guard, their posture upright', 'Closed guard, their posture broken down', 'Mount after the hip bump', 'On top after taking the ankle', 'Opponent standing in your closed guard'])
    const name = (id: string) => chart.positions.find(position => position.id === id)!.name
    expect(chart.moves.map(move => `${move.actor}: ${name(move.from)} > ${move.action}`)).toEqual([
      'you: Closed guard, their posture upright > Pull them down with the knees',
      'you: Closed guard, their posture broken down > Hip bump over the post',
      'you: Opponent standing in your closed guard > Take the ankle and push the hip',
      'opponent: Closed guard, their posture broken down > Stands up',
    ])
    expect(chart.positions.some(position => position.noRule)).toBe(false)
    expect(result.leftOut).toEqual([{ chapter: 'Welcome', why: 'Introduction' }])
    expect(new Set(chart.positions.map(position => position.clip)).size).toBe(5)
    // The passages that teach both moves were in the question about what decides between them.
    expect(asked[3].prompt).toContain('6: Words of line 6.'); expect(asked[3].prompt).toContain('8: Words of line 8.')
  })

  it('says no rule is taught only when rereading finds none, with what the instructor prefers', async () => {
    const choose = { choices: [{ position: 1, prefers: 2, called: 'the ankle', moves: [{ move: 1, because: 'nothing' }, { move: 2, because: 'nothing' }] }] }
    const { charts, inOrder } = await makeFlowCharts({ units, ask: playing({ choose }) })
    // With nothing deciding anywhere, this is a list of options and not a chart.
    expect(charts).toEqual([])
    expect(inOrder[0].steps.map(step => step.text)).toEqual(['Pull them down with the knees', 'Hip bump over the post', 'Take the ankle and push the hip'])
  })

  it('draws nothing for teaching without positions, and says so', async () => {
    const result = await makeFlowCharts({ units, ask: playing({ read: { positions: [], moves: [], skipped: [{ chapter: 2, why: 'Solo drill' }] } }) })
    expect(result.charts).toEqual([]); expect(result.inOrder).toEqual([])
    expect(flowChartAnswer(result)).toEqual({ text: expect.stringContaining('nothing here to chart'), citations: [] })
  })

  it('gives steps for one way through', async () => {
    const result = await makeFlowCharts({ units, ask: playing({ read: { ...READ, moves: READ.moves.slice(0, 1), positions: READ.positions.slice(0, 2) } }) })
    const { text, citations } = flowChartAnswer(result)
    expect(text).toContain('1. Pull them down with the knees [▶](citation:'); expect(text).not.toContain('```mermaid')
    expect(citations).toHaveLength(1)
  })

  it('asks again when an answer cannot be used, naming the fault, and gives up when nothing can be read', async () => {
    const prompts: string[] = []
    const flaky = playing({})
    const result = await makeFlowCharts({ units, ask: request => { if (request.stage === 'read') { prompts.push(request.prompt); if (prompts.length === 1) return Promise.resolve('Sorry, here it is') } return flaky(request) } })
    expect(result.charts).toHaveLength(1)
    expect(prompts[1]).toContain('it was not valid JSON')
    await expect(makeFlowCharts({ units, ask: async () => 'no' })).rejects.toThrow('could not be read')
  })
})

describe('the draft between the questions', () => {
  const draft = (moves: string[], positions = 'abcdef'): Draft => ({ ...emptyDraft(), positions: [...positions].map((id, line) => ({ id, name: `Position ${id}`, line, ends: null })), moves: moves.map((move, line) => ({ from: move[0], to: move[1], by: move[2] === '!' ? 'opponent' : 'you', does: `Go ${move}`, line })) })
  it('never makes one position of the two ends of a move', () => {
    const item = draft(['ab', 'bc'])
    expect(joinPositions(item, [{ members: ['a', 'b', 'c'] }])).toBe(1)
    expect(item.positions.map(position => position.id)).toEqual(['a', 'b', 'd', 'e', 'f'])
    expect(item.moves.map(move => move.from + move.to)).toEqual(['ab', 'ba'])
  })
  it('makes one position of an opponent move that led to two, and drops what no move touches', () => {
    const item = draft(['ab!', 'ac!', 'bd', 'cd']); item.moves[0].does = item.moves[1].does = 'Stands up'
    tidyDraft(item)
    expect(item.positions.map(position => position.id)).toEqual(['a', 'b', 'd'])
  })
  it('gives each position a clip of its own', () => {
    const item = draft([]); for (const position of item.positions) position.line = 2
    const lines = Array.from({ length: 8 }, () => ({ videoId: 'v', startMs: 0, endMs: 1, text: '', chapter: 0 }))
    expect(new Set(clipLines(item, lines).values()).size).toBe(6)
  })
  it('takes no still from the title card between two chapters', () => {
    const item = draft([], 'ab'); item.positions[0].line = 2; item.positions[1].line = 3
    const lines = Array.from({ length: 6 }, (_, index) => ({ videoId: 'v', startMs: index * 8_000, endMs: index * 8_000 + 8_000, text: '', chapter: index < 3 ? 0 : 1 }))
    expect([...clipLines(item, lines)]).toEqual([['a', 1], ['b', 4]])
  })
  it('places every position in a system that fits on one drawing', () => {
    const ids = Array.from({ length: 40 }, (_, index) => `p${index}`)
    const item: Draft = { ...emptyDraft(), positions: ids.map((id, line) => ({ id, name: id, line, ends: null })), moves: ids.slice(1).map((id, index) => ({ from: ids[index], to: id, by: 'you', does: 'Go', line: index })) }
    const home = settleSystems(ids, item, [{ title: 'Guard [x]', positions: ids.slice(0, 30) }, { title: 'Top', positions: ['p0', 'p35'] }])
    expect(home.size).toBe(40)
    const sizes = [...new Set(home.values())].map(title => [...home.values()].filter(value => value === title).length)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(18)
  })
})

describe('a chart that can be read folded', () => {
  const draft = (names: string, moves: string[]): Draft => ({ ...emptyDraft(), positions: [...names].map((id, line) => ({ id, name: `Position ${id}`, line, ends: null })), moves: moves.map((move, line) => ({ from: move[0], to: move[1], by: move[2] === '!' ? 'opponent' : 'you', does: `Go ${move}`, line })) })
  it('shows the end of the exchange in each system that leads to it', () => {
    const item = draft('abcdz', ['ab', 'bz', 'bc!', 'cd', 'dz'])
    const { ids, systems } = endInEachSystem([...'abcdz'], item, [{ title: 'One', positions: ['a', 'b', 'z'] }, { title: 'Two', positions: ['c', 'd'] }])
    expect(ids).toEqual(['a', 'b', 'c', 'd', 'z', 'ze1'])
    expect(systems).toEqual([{ title: 'One', positions: ['a', 'b', 'z'] }, { title: 'Two', positions: ['c', 'd', 'ze1'] }])
    expect(item.moves.map(move => move.from + move.to)).toEqual(['ab', 'bz', 'bc', 'cd', 'dze1'])
  })
  it('uses no more systems than its size needs, joining those with the most between them', () => {
    const item = draft('abcdefgh', ['ab', 'bc', 'cb!', 'cd', 'de', 'ef', 'fg', 'gh'])
    const home = settleSystems([...'abcdefgh'], item, ['ab', 'cd', 'ef', 'gh'].map(ids => ({ title: `S${ids}`, positions: [...ids] })))
    expect([...new Set(home.values())]).toEqual(['Sab and scd', 'Sef', 'Sgh'])
  })
  it('moves a position in with its neighbours when that takes an arrow away', () => {
    const item = draft('abcdmefgh', ['ab', 'bc', 'cd', 'de!', 'bm!', 'mc', 'ef', 'fg', 'gh'])
    const home = settleSystems([...'abcdmefgh'], item, [{ title: 'One', positions: [...'abcd'] }, { title: 'Two', positions: [...'mefgh'] }])
    expect(home.get('m')).toBe('One'); expect(home.get('e')).toBe('Two')
  })
  it('starts where most of the teaching branches from, not only where nothing leads', () => {
    expect([...startsOf([...'abcdx'], draft('abcdx', ['ab', 'ac!', 'ad!', 'ba', 'xd', 'db']))].sort()).toEqual(['a', 'x'])
    // Pulling guard leads straight to the guard: one start says enough.
    expect([...startsOf([...'xabcd'], draft('xabcd', ['xa', 'ab', 'ac!', 'ad!']))]).toEqual(['x'])
  })
})

describe('teaching units', () => {
  const segments = Array.from({ length: 60 }, (_, index) => ({ id: String(index), videoId: 'v', startMs: index * 10_000, endMs: index * 10_000 + 9_000, text: 'x'.repeat(200), language: null }))
  it('are the chapters, or pieces of a video without any', () => {
    const chapters = teachingUnits([{ title: 'Part 1', segments, chapters: [{ title: 'Guard', startMs: 100_000 }] }])
    expect(chapters.map(item => [item.title, item.chapter])).toEqual([['The opening of Part 1', false], ['Guard', true]])
    const pieces = teachingUnits([{ title: 'Part 1', segments, chapters: [] }])
    expect(pieces.map(item => item.title)).toEqual(['Part 1, piece 1', 'Part 1, piece 2', 'Part 1, piece 3'])
    expect(pieces.flatMap(item => item.lines)).toHaveLength(60)
  })
})

describe('a flow chart in the app', () => {
  const roots: string[] = []
  afterEach(() => { vi.unstubAllGlobals(); roots.splice(0).forEach(root => removeTemp(root)) })
  const usage = { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 110 }
  const message = (text: string) => ({ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] })

  /** The app's real services on a small library, with OpenAI answering each stage by its prompt. */
  function app(analyst: object[] = []) {
    const root = mkdtempSync(join(tmpdir(), 'rolla-chart-')); roots.push(root)
    const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Closed Guard by Coach A')
    const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(video.id, 'local_whisper', 'en', units.flatMap(item => item.lines.map(line => ({ startMs: line.startMs, endMs: line.endMs, text: line.text, language: 'en' }))))
    db.replaceVideoChapters(video.id, 'bjjfanatics', units.map(item => ({ title: item.title, startMs: item.lines[0].startMs })))
    db.updateVideo(video.id, { stage: 'ready', durationMs: 120_000 })
    const requests: Array<{ model: string; stream?: boolean }> = []; let turn = 0
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string; stream?: boolean }; requests.push(body)
      if (body.stream) return responsesStream({ id: `resp_${++turn}`, output: [analyst[turn - 1] as never], usage })
      const sent = String(init.body)
      const stage = (Object.keys(ANSWERS) as ChartStage[]).find(key => sent.includes({ survey: 'list the main positions', read: 'write down the moves', join: 'written down chapter by chapter', attach: 'not connected', choose: 'say what decides', arrange: 'Divide its positions', reword: 'breaks one of the rules' }[key]))!
      return new Response(JSON.stringify({ id: 'resp_chart', created_at: 0, model: body.model, status: 'completed', output: [message(JSON.stringify(ANSWERS[stage]))], usage }), { headers: { 'Content-Type': 'application/json' } })
    })
    const access = new OpenAIAccess(() => 'test-key'); const charts = new FlowChartService(db, access)
    return { db, instructional, requests, charts, service: new AnalysisService(db, access, undefined, undefined, charts) }
  }
  const quiet = () => {}

  it('answers the first request of an instructional with the chart alone, on the small model, and pays once', async () => {
    const { db, instructional, requests, charts, service } = app()
    const session = db.sessionForInstructional(instructional.id, instructional.title)
    expect(charts.saved(instructional.id)).toBeNull()
    const steps: string[] = []
    const { text, citations } = await service.answer(session.id, INSTRUCTIONAL_MAP_PROMPT, quiet, step => steps.push(step), quiet)
    expect(requests.every(request => request.model === 'gpt-5.6-luna')).toBe(true)
    expect(text).toMatch(/^You are on the bottom in closed guard\.\n\n```mermaid\nflowchart TD\n {2}%% title: Closed guard\n/)
    expect(text).toContain('-->|"Opponent: Stands up"|'); expect(text).toContain('Not on the chart: “Welcome” (introduction).')
    // Every clip on the chart is in the answer, each a moment of its own.
    const linked = [...text.matchAll(/citation:([^)]+)\)/g)].map(match => match[1])
    expect(linked).toHaveLength(5); expect(citations.map(citation => citation.id).sort()).toEqual([...linked].sort())
    expect(citations.every(citation => citation.kind === 'visual')).toBe(true)
    // A still is captioned with its chapter, not with the name written under it.
    expect(citations.every(citation => units.some(item => item.title === citation.label))).toBe(true)
    expect(steps).toContain('Reading the teaching: 1 of 1 parts')
    const count = requests.length
    expect(db.turns(session.id)[0]).toMatchObject({ status: 'completed', inputTokens: 100 * count, outputTokens: 10 * count })
    // Asked again, the saved chart is shown without a request.
    expect(charts.saved(instructional.id)?.charts).toHaveLength(1)
    expect((await service.answer(session.id, INSTRUCTIONAL_MAP_PROMPT, quiet, quiet, quiet)).text).toBe(text)
    expect(requests).toHaveLength(count)
  })

  it('reads the volumes in the order they are taught, not the order they were added', async () => {
    const { db, instructional, requests, charts } = app()
    const later = db.createVideo({ instructionalId: instructional.id, title: 'Part 2', sourcePath: '/tmp/2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(later.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 4_000, text: 'The second volume.', language: 'en' }])
    db.updateVideo(later.id, { stage: 'ready', durationMs: 60_000 })
    await charts.draw({ instructionalIds: [instructional.id] })
    const survey = JSON.stringify(requests[0])
    expect(survey.indexOf(units[0].title)).toBeGreaterThan(0)
    expect(survey.indexOf('The second volume.')).toBeGreaterThan(survey.lastIndexOf(units.at(-1)!.title))
  })

  it('draws the same chart when the reader asks in words, whatever the analyst writes around it', async () => {
    const call = { id: 'fc_1', type: 'function_call', status: 'completed', call_id: 'call_1', name: 'draw_flow_chart', arguments: '{}' }
    const { db, instructional, service } = app([call, message('Here is the guard.\n\n[chart:F1]\n\n```mermaid\nflowchart TD\n  A["Mine"]\n```')])
    const session = db.sessionForInstructional(instructional.id, instructional.title)
    const { text, citations } = await service.answer(session.id, 'Draw me a flow chart', quiet, quiet, quiet)
    expect(text).toMatch(/^Here is the guard\.\n\nYou are on the bottom/)
    expect(text.match(/```mermaid/g)).toHaveLength(1); expect(text).not.toContain('Mine')
    expect(citations).toHaveLength(5); expect(citations.every(citation => citation.id!.startsWith('F1C'))).toBe(true)
  })

  it('places a chart the analyst forgot, once', () => {
    const drawn = new Map([['F1', {}], ['F2', {}]])
    expect(withoutDrawings('Two. [chart:F2|Top] and again [chart:F2]', drawn)).toBe('Two. [chart:F2|Top] and again\n\n[chart:F1]')
  })
})

describe('systems open at first', () => {
  it('are those the answer names, and only known ones', () => {
    const chart = { title: 'T', scope: 'S', positions: [{ id: 'a', name: 'A', clip: 'x', start: true, system: 'One' }, { id: 'b', name: 'B', clip: 'y', system: 'Two', ending: { kind: 'finish' as const } }], moves: [{ from: 'a', to: 'b', actor: 'you' as const, action: 'Go', source: 's' }] }
    expect(checkFlowCharts({ charts: [chart], leftOut: [] }, { passages: new Map(['x', 'y', 's'].map(key => [key, { videoId: 'v', startMs: 0, endMs: 1 }])), chapters: [] })).toEqual([])
    const { text } = flowChartAnswer({ charts: [chart], inOrder: [], leftOut: [], clips: {} }, { open: ['two', 'missing'] })
    const source = text.match(/```mermaid\n([\s\S]*?)\n```/)![1]
    expect(systemOpenAtFirst(source)).toBe('rollaSystem1')
    expect(systemOpenAtFirst(flowChartMermaid(chart))).toBeNull()
    expect(systemsIn(insideSystem(source, 'rollaSystem1')).map(system => system.title)).toEqual(['Two'])
  })
})
