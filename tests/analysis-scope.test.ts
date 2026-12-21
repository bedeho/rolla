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
import { areaAsked, chartEntries, chartQuestion, expectedChartStates, followUpMarkers, mainArea, stepsQuestion, type InstructionalMap } from '../src/shared/instructional-map'
import { afterMapping, cleanMap, instructionalMapTool } from '../src/main/instructional-map-tool'
import { chartBrief } from '../src/main/analysis-scope'
import { chartOnly } from '../src/shared/mermaid-clips'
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

  it('keeps a map per instructional and knows when its transcripts have moved on', async () => {
    const { db, guard, one } = library()
    const first = db.transcriptFingerprint(guard.id)
    expect(first).not.toBe('')
    expect(db.instructionalMap(guard.id)).toBeNull()
    const before = await instructionalScope(db, guard.id)
    expect(before.map).toBeNull(); expect(before.mapCurrent).toBe(false)
    before.saveMap(MAP)
    const mapped = await instructionalScope(db, guard.id)
    expect(mapped.map).toEqual(MAP); expect(mapped.mapCurrent).toBe(true)
    // The recorded areas are listed for the agent, the one with the most options first.
    expect(mapped.instructions).toContain('- Closed guard attacks: Closed guard, posture broken (3 taught options, 2 taught entries)')
    expect(mapped.instructions.indexOf('- Closed guard attacks')).toBeLessThan(mapped.instructions.indexOf('- Side control escape'))
    // Another video's transcript arriving makes the map out of date, but it is still there to chart from.
    const two = db.createVideo({ instructionalId: guard.id, title: 'Part 2', sourcePath: '/tmp/2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(two.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 1_000, text: 'Underhook.', language: 'en' }])
    expect(db.transcriptFingerprint(guard.id)).not.toBe(first)
    expect(db.transcriptFingerprint(guard.id)).toContain(one.id)
    const stale = await instructionalScope(db, guard.id)
    expect(stale.map).toEqual(MAP); expect(stale.mapCurrent).toBe(false)
    expect(db.transcriptFingerprint(db.createInstructional('Empty').id)).toBe('')
  })

  it('gives the agent that instructional alone, with its parts and chapters up front', async () => {
    const { db, guard, one } = library()
    const scope = await instructionalScope(db, guard.id)
    expect(scope.instructionalIds).toEqual([guard.id])
    expect(scope.instructions).toContain('“Guard Retention by Coach A”')
    expect(scope.instructions).toContain(`${one.id.slice(0, 8)} | Part 1 | 2 min | 7 words`)
    expect(scope.instructions).toContain('chapters: 0 Frames; 30000 Recovering guard')
    expect(scope.instructions).not.toContain('Coach B')
    // What a chart is stays a few principles; the areas themselves come from the recorded map.
    expect(scope.instructions).toContain('It is never the chapters in order')
    expect(scope.instructions).toContain('are never a state')
    expect(scope.instructions).not.toContain('The app keeps a map')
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
  it('charts the area with the most options first, and offers the rest as buttons', () => {
    expect(mainArea(MAP)?.name).toBe('Closed guard attacks')
    expect(mainArea({ areas: [MAP.areas[0]] })).toBeNull()
    expect(followUpMarkers(MAP, 'Closed guard attacks')).toBe([
      '[ask:Chart: Half guard sweeps|Draw the flow chart of “Half guard sweeps”.]',
      '[ask:Steps: Side control escape|Walk me through “Side control escape” as numbered steps, with a clip for each.]',
    ].join('\n'))
    // The buttons survive the trip into links and back out as the questions they ask.
    const links = [...linkAskMarkers(followUpMarkers(MAP, null)).matchAll(/\]\(([^)]+)\)/g)].map(match => askLink(match[1]))
    expect(links).toContain(chartQuestion('Closed guard attacks'))
    expect(areaAsked(links[0]!, MAP)).toEqual({ area: MAP.areas[1], kind: 'chart' })
    expect(areaAsked(stepsQuestion('Side control escape'), MAP)?.kind).toBe('steps')
    expect(areaAsked('Draw the flow chart of the guard.', MAP)).toBeNull()
  })

  it('says what a chart of an area has to contain', () => {
    const area = MAP.areas[1]
    expect(expectedChartStates(MAP, area)).toBe(6)
    const brief = chartBrief(MAP, area)
    expect(brief).toContain('Hub: Closed guard, posture broken')
    expect(brief).toContain('- Guard pull')
    expect(brief).toContain('- Opponent: posts a hand → Kimura grip')
    // An area with many entries shows only some of them.
    expect(expectedChartStates(MAP, { ...area, entries: Array.from({ length: 9 }, (_, index) => `Entry ${index}`) })).toBe(9)
    expect(chartBrief(MAP, MAP.areas[0])).not.toContain('Entries')
    // Areas taught as one sequence that lead into the hub count as ways into it, a few from each.
    const fed: InstructionalMap = { areas: [{ ...area, entries: [] }, { ...MAP.areas[0], entries: ['From mount', 'From knee on belly'] }, { ...MAP.areas[0], name: 'Turtle recovery', entries: ['From turtle'] }] }
    expect(chartEntries(fed, fed.areas[0])).toEqual(['From mount', 'From turtle', 'From knee on belly'])
    expect(chartEntries(fed, fed.areas[1])).toEqual(['From mount', 'From knee on belly'])
  })

  it('is recorded by the agent through a tool, which then says what to draw', async () => {
    let saved: InstructionalMap | null = null
    const tool = instructionalMapTool({ save: map => { saved = map }, trace: async (_name, _args, fn) => await fn() })
    const result = toolText(await tool.execute({ areas: [...MAP.areas, { ...MAP.areas[0] }].map(area => ({ ...area, name: `${area.name} [1]|“x”` })) }))
    expect(saved!.areas.map(area => area.name)).toEqual(['Side control escape 1 x', 'Closed guard attacks 1 x', 'Half guard sweeps 1 x'])
    expect(result).toContain('only the flow chart of “Closed guard attacks 1 x”')
    expect(afterMapping({ areas: [MAP.areas[0]] })).toContain('do not draw a chart')
    expect(cleanMap([{ ...MAP.areas[0], name: ' | ' }]).areas).toEqual([])
  })
})

describe('an answer that was asked for a chart', () => {
  const fence = '```mermaid\nflowchart TD\n  A["Hub [clip:E1|Hub]"]\n```'
  it('keeps the one line before the diagram and drops what came ahead of it', () => {
    expect(chartOnly(`A long survey of five areas.\n\n[clip:E3|Anchor]\n\n### Chart\n\nYou are the bottom player.\n\n${fence}\n\nModel note.`)).toBe(`You are the bottom player.\n\n${fence}\n\nModel note.`)
    expect(chartOnly(`### Chart: guard\n\n${fence}`)).toBe(fence)
    expect(chartOnly('No diagram here.')).toBe('No diagram here.')
  })
})

describe('an answer still being written', () => {
  it('shows finished clip markers as loading cards and holds back a half-written one', () => {
    expect(streamingAnswerText('See this [clip:E4|The grip] and')).toBe('See this [The grip](pending-clip:) and')
    expect(streamingAnswerText('See this [clip:E4|The gr')).toBe('See this ')
    expect(streamingAnswerText('First [clip:E1] then [ask:More|Tell me more] and [cl')).toBe('First [Clip](pending-clip:) then  and ')
    expect(streamingAnswerText('A [link](https://example.com) stays.')).toBe('A [link](https://example.com) stays.')
  })
})
