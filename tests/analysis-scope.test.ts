import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/database'
import { instructionalScope } from '../src/main/analysis-scope'
import { transcriptTools } from '../src/main/transcript-tools'
import { toolText } from '../src/main/agent-tools'
import { askLink, linkAskMarkers } from '../src/shared/entity-links'
import { removeTemp } from './helpers/temp'
import { areaAsked, chartQuestion, mainArea, stepsQuestion, type InstructionalMap } from '../src/shared/instructional-map'
import { streamingAnswerText } from '../src/shared/citations'

const MAP: InstructionalMap = { areas: [
  { name: 'Side control escape', covers: 'Part 2, “Escaping side control”', anchor: 'Side control bottom, frames in', entries: [], options: [{ trigger: 'You: bridge and shrimp', result: 'Guard recovered' }], connectsTo: ['Closed guard attacks'] },
  { name: 'Closed guard attacks', covers: 'Part 1', anchor: 'Closed guard, posture broken', entries: ['Guard pull', 'Recovery from half guard'], options: [{ trigger: 'Opponent: posts a hand', result: 'Kimura grip' }, { trigger: 'Opponent: postures up', result: 'Hip bump position' }, { trigger: 'You: climb the legs', result: 'Armbar position' }], connectsTo: [] },
  { name: 'Half guard sweeps', covers: 'Part 3', anchor: 'Half guard bottom with the underhook', entries: ['Knee shield'], options: [{ trigger: 'Opponent: whizzers', result: 'Dogfight' }, { trigger: 'Opponent: drives in', result: 'Deep half' }], connectsTo: [] },
] }

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))
const library = () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-scope-')); roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const guard = db.createInstructional('Guard Retention by Coach A'); const passing = db.createInstructional('Passing by Coach B')
  const one = db.createVideo({ instructionalId: guard.id, title: 'Part 1', sourcePath: '/tmp/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  const other = db.createVideo({ instructionalId: passing.id, title: 'Knee cuts', sourcePath: '/tmp/3.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  db.replaceTranscript(one.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 4_000, text: 'Frame on the hip.', language: 'en' }, { startMs: 31_000, endMs: 35_000, text: 'Recover the knee.', language: 'en' }])
  db.replaceTranscript(other.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 1_000, text: 'Frame the knee cut.', language: 'en' }])
  db.replaceVideoChapters(one.id, 'bjjfanatics', [{ title: 'Frames', startMs: 0 }, { title: 'Recovering guard', startMs: 30_000 }])
  for (const video of [one, other]) db.updateVideo(video.id, { stage: 'ready', durationMs: 120_000 })
  return { db, guard, passing, one, other }
}

describe('a conversation kept beside one instructional', () => {
  it('is found again for the same instructional, and listed with it', () => {
    const { db, guard, passing } = library()
    const first = db.sessionForInstructional(guard.id, guard.title)
    db.addMessage(first.id, 'user', 'What is the first frame?')
    expect(db.sessionForInstructional(guard.id, 'A later title').id).toBe(first.id)
    expect(db.sessionForInstructional(passing.id, passing.title).id).not.toBe(first.id)
    const whole = db.createSession('Whole library')
    const listed = new Map(db.listSessions().map(session => [session.id, session.instructionalId]))
    expect(listed.get(first.id)).toBe(guard.id)
    expect(listed.get(whole.id)).toBeNull()
    expect(db.messages(first.id).map(message => message.text)).toEqual(['What is the first frame?'])
  })

  it('keeps a chart only for the transcripts it was made from', () => {
    const { db, guard } = library()
    const made = { charts: [], inOrder: [], leftOut: [{ chapter: 'Frames', why: 'Talk' }], clips: {} }
    expect(db.flowCharts('a', 'one')).toBeNull()
    db.saveFlowCharts('a', 'one', made)
    expect(db.flowCharts('a', 'one')).toEqual(made)
    expect(db.flowCharts('a', 'two')).toBeNull()
    // Another video's transcript arriving changes what a chart would be made from.
    const before = db.transcriptFingerprint(guard.id)
    const two = db.createVideo({ instructionalId: guard.id, title: 'Part 2', sourcePath: '/tmp/2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(two.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 1_000, text: 'Underhook.', language: 'en' }])
    expect(db.transcriptFingerprint(guard.id)).not.toBe(before)
  })

  it('gives the agent that instructional alone, with its parts and chapters up front', async () => {
    const { db, guard, one } = library()
    const scope = await instructionalScope(db, guard.id)
    expect(scope.instructionalIds).toEqual([guard.id])
    expect(scope.instructions).toContain('“Guard Retention by Coach A”')
    expect(scope.instructions).toContain(`${one.id.slice(0, 8)} | Part 1 | 2 min | 7 words`)
    expect(scope.instructions).toContain('chapters: 0 Frames; 30000 Recovering guard')
    expect(scope.instructions).not.toContain('Coach B')
    expect(scope.place).toBe('')

    // A search without targets, through tools scoped the same way, stays inside the instructional.
    const tools = transcriptTools({ database: db, instructionalIds: scope.instructionalIds, addEvidence: () => 'E1', trace: async (_name, _args, fn) => fn() })
    const hits = toolText(await tools.find(tool => tool.name === 'search_transcript')!.execute({ query: 'frame' }))
    expect(hits).toContain('Frame on the hip.')
    expect(hits).not.toContain('knee cut')
  })

  it('says where the viewer is, when that is in this instructional', async () => {
    const { db, guard, one, other } = library()
    expect((await instructionalScope(db, guard.id, { videoId: one.id, positionMs: 42_500 })).place)
      .toBe(`The reader is watching part ${one.id.slice(0, 8)} “Part 1” at 42500 ms, in the chapter “Recovering guard” (from 30000).`)
    expect((await instructionalScope(db, guard.id, { videoId: other.id, positionMs: 10 })).place).toBe('')
  })

  it('refuses an instructional that is gone or has nothing to research', async () => {
    const { db } = library()
    await expect(instructionalScope(db, 'missing')).rejects.toThrow('no longer in your library')
    const empty = db.createInstructional('Empty')
    await expect(instructionalScope(db, empty.id)).rejects.toThrow('ready to ask about')
  })
})

describe('follow-up questions offered as buttons', () => {
  it('turns a marker into a link that carries the whole question', () => {
    const linked = linkAskMarkers('Pick one:\n[ask:Chart the back takes|Draw the flow chart of the back takes (Part 2): anchor “seatbelt”, 100% of it.]\n[ask:|nothing] [ask:No question|  ]')
    const [, label, href] = linked.match(/\[([^\]]+)\]\((ask:[^)]+)\)/)!
    expect(label).toBe('Chart the back takes')
    expect(href).not.toMatch(/[()\s]/)
    expect(askLink(href)).toBe('Draw the flow chart of the back takes (Part 2): anchor “seatbelt”, 100% of it.')
    expect(linked.match(/\(ask:/g)).toHaveLength(1)
    expect(linked).not.toContain('[ask:No question')
  })
  it('reads nothing from other links or a broken address', () => {
    expect(askLink('citation:E1')).toBeNull()
    expect(askLink('ask:%E0%A4%A')).toBeNull()
    expect(askLink(undefined)).toBeNull()
  })
})

describe('the map of an instructional', () => {
  it('is still read from conversations with an earlier version', () => {
    expect(mainArea(MAP)?.name).toBe('Closed guard attacks')
    expect(mainArea({ areas: [MAP.areas[0]] })).toBeNull()
    expect(areaAsked(chartQuestion('Closed guard attacks'), MAP)).toEqual({ area: MAP.areas[1], kind: 'chart' })
    expect(areaAsked(stepsQuestion('Side control escape'), MAP)?.kind).toBe('steps')
    expect(areaAsked('Draw the flow chart of the guard.', MAP)).toBeNull()
  })
})

describe('an answer still being written', () => {
  it('shows finished clip markers as loading cards and holds back a half-written one', () => {
    expect(streamingAnswerText('See this [clip:E4|The grip] and')).toBe('See this [The grip](pending-clip:) and')
    expect(streamingAnswerText('See this [clip:E4|The gr')).toBe('See this ')
    expect(streamingAnswerText('First [clip:E1] then [ask:More|Tell me more] and [cl')).toBe('First [Clip](pending-clip:) then  and ')
    expect(streamingAnswerText('Here it is. [chart:F1|Guard]')).toBe('Here it is. ')
    expect(streamingAnswerText('A [link](https://example.com) stays.')).toBe('A [link](https://example.com) stays.')
  })
})
