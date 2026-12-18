import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/database'
import { resolveRef, shortIds } from '../src/main/source-ids'
import { groupPassages } from '../src/main/transcript-blocks'
import { transcriptTools } from '../src/main/transcript-tools'
import { forOpenAIAgents } from '../src/main/agent-tools'
import type { TranscriptSegment } from '../src/shared/types'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))
const library = () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-tools-')); roots.push(root)
  return new AppDatabase(join(root, 'library.sqlite'))
}

describe('short source IDs', () => {
  it('uses 8 hex digits, a longer prefix on a clash, and leaves other IDs alone', () => {
    const a = '2cea019a-8f58-41b5-ab6d-1c4f29aee05c'; const b = '2cea019a-9999-41b5-ab6d-1c4f29aee05c'; const c = 'd692643c-ed15-46da-9131-dc27d440216f'
    const ids = shortIds([a, b, c, 'legacy-id'])
    expect([ids.get(a), ids.get(b), ids.get(c), ids.get('legacy-id')]).toEqual(['2cea019a-8f58', '2cea019a-9999', 'd692643c', 'legacy-id'])
    expect(resolveRef('D692643C', [a, b, c])).toBe(c)
    expect(resolveRef('2cea019a-9999', [a, b, c])).toBe(b)
    expect(resolveRef('2cea019a', [a, b, c])).toBeUndefined()
    expect(resolveRef(a, [a, b, c])).toBe(a)
    expect(resolveRef('2cea', [a, b, c])).toBeUndefined()
  })
})

describe('transcript passages', () => {
  const segment = (startMs: number, endMs: number, text: string): TranscriptSegment => ({ id: `s${startMs}`, videoId: 'v', startMs, endMs, text, language: 'en' })
  it('merges lines into passages split at pauses, length and chapter starts', () => {
    const segments = [segment(0, 4_000, ' Grip the collar.'), segment(4_000, 8_000, ' Step in.'), segment(15_000, 19_000, 'After the pause.'),
      segment(19_000, 23_000, 'Still going.'), segment(60_000, 64_000, 'New chapter here.'), ...Array.from({ length: 10 }, (_, i) => segment(64_000 + i * 4_000, 68_000 + i * 4_000, `Line ${i}.`))]
    const passages = groupPassages(segments, [{ title: 'Intro', startMs: 0 }, { title: 'Finish', startMs: 60_500 }, { title: 'Finish', startMs: 60_500 }])
    expect(passages.map(p => [p.segment.startMs, p.segment.endMs, p.chapter?.title, p.newChapter])).toEqual([
      [0, 8_000, 'Intro', true], [15_000, 23_000, 'Intro', false], [60_000, 88_000, 'Finish', true], [88_000, 104_000, 'Finish', false],
    ])
    expect(passages[0].segment.text).toBe('Grip the collar. Step in.')
    expect(passages[0].segment.id).toBe('s0')
  })
})

describe('transcript tools', () => {
  it('lists instructionals, then parts with chapters, and reads compact passages', async () => {
    const db = library()
    const guard = db.createInstructional('Guard Retention by Coach A'); const passing = db.createInstructional('Passing by Coach B')
    const one = db.createVideo({ instructionalId: guard.id, title: 'Part 1', sourcePath: '/tmp/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const two = db.createVideo({ instructionalId: guard.id, title: 'Part 2', sourcePath: '/tmp/2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const three = db.createVideo({ instructionalId: passing.id, title: 'Part 1', sourcePath: '/tmp/3.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(one.id, 'local_whisper', 'en', Array.from({ length: 12 }, (_, i) => ({ startMs: i * 5_000, endMs: i * 5_000 + 4_500, text: `Frame line ${i}.`, language: 'en' })))
    db.replaceTranscript(three.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 1_000, text: 'Knee cut.', language: 'en' }])
    db.replaceVideoChapters(one.id, 'bjjfanatics', [{ title: 'Frames', startMs: 0 }, { title: 'Recovering guard', startMs: 30_000 }])
    for (const video of [one, two, three]) db.updateVideo(video.id, { stage: 'ready', durationMs: 120_000 })
    db.updateVideo(two.id, { availability: 'available' })

    const evidence: TranscriptSegment[] = []
    const tools = transcriptTools({ database: db, includeVisualSources: true, addEvidence: segment => { evidence.push(segment); return `E${evidence.length}` }, trace: async (_name, _args, fn) => fn() })
    const call = (name: string, input: object) => forOpenAIAgents(tools.find(item => item.name === name)!).invoke({} as never, JSON.stringify(input)) as unknown as Promise<string>
    const short = (id: string) => id.slice(0, 8)

    const listed = await call('list_instructionals', {})
    expect(listed.split('\n')).toEqual([
      '2 instructionals. Columns: id | title | parts | running time.',
      `${short(guard.id)} | Guard Retention by Coach A | 2 parts, 1 without transcript | 4 min`,
      `${short(passing.id)} | Passing by Coach B | 1 part | 2 min`,
    ])
    expect(await call('list_instructionals', { titleContains: 'coach b' })).toContain('Passing by Coach B')
    expect(await call('list_instructionals', { titleContains: 'coach b' })).not.toContain('Guard Retention')

    const parts = await call('list_parts', { instructionalIds: [short(guard.id), 'ffffffff'] })
    expect(parts.split('\n')).toEqual([
      'Times in ms.',
      `Guard Retention by Coach A (${short(guard.id)}): 2 parts. Columns: id | title | length | transcript.`,
      `${short(one.id)} | Part 1 | 2 min | 36 words`,
      '  chapters: 0 Frames; 30000 Recovering guard',
      `${short(two.id)} | Part 2 | 2 min | no transcript; locate moments with browse_storyboard`,
      'ffffffff: not an instructional in this catalogue. Use an id from list_instructionals.',
    ])

    const read = await call('read_transcript', { videoId: short(one.id), startMs: 20_000 })
    expect(read.split('\n')).toEqual([
      `${short(one.id)} "Part 1" · Guard Retention by Coach A (${short(guard.id)}). Times in ms.`,
      '§ Frames (chapter from 0)',
      '[E1 20000-29500] Frame line 4. Frame line 5.',
      '§ Recovering guard (chapter from 30000)',
      '[E2 30000-59500] Frame line 6. Frame line 7. Frame line 8. Frame line 9. Frame line 10. Frame line 11.',
      'End of this part.',
    ])
    expect(evidence.map(item => [item.videoId, item.startMs, item.endMs])).toEqual([[one.id, 20_000, 29_500], [one.id, 30_000, 59_500]])
    expect(await call('read_transcript', { videoId: short(two.id) })).toContain('has no transcript')
  })

  it('keeps the search cursor short however many parts the search covers', async () => {
    const db = library()
    const instructional = db.createInstructional('Large')
    for (let i = 0; i < 60; i += 1) {
      const video = db.createVideo({ instructionalId: instructional.id, title: `Part ${i}`, sourcePath: `/tmp/${i}.mp4`, sourceSize: 1, sourceMtimeMs: 1 })
      db.replaceTranscript(video.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 1_000, text: 'Knee cut.', language: 'en' }])
      db.updateVideo(video.id, { stage: 'ready' })
    }
    const ids = db.transcriptCatalogue().map(item => item.videoId)
    const first = db.searchTranscriptPage(ids, 'knee', null, 1)
    expect(first.nextCursor!.length).toBeLessThan(200)
    expect(db.searchTranscriptPage(ids, 'knee', first.nextCursor, 1).hits[0].videoId).toBe(ids[1])
    expect(() => db.searchTranscriptPage(ids.slice(1), 'knee', first.nextCursor, 1)).toThrow('source scope')
  })
})
