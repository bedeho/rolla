import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { AppDatabase } from '../src/main/database'
import { transcriptTools } from '../src/main/transcript-tools'
import { forOpenAIAgents } from '../src/main/agent-tools'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))
describe('local transcript library', () => {
  it('displays numbered chapters and their folders in source order, including recovered lessons', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-'))
    roots.push(root)
    const file = join(root, 'library.sqlite')
    const db = new AppDatabase(file)
    const fixture = new Database(file)
    try {
      const course = db.createInstructional('Guard')
      const add = (title: string, sourcePath: string) => db.createVideo({ instructionalId: course.id, title, sourcePath, sourceSize: 1, sourceMtimeMs: 1 })
      add('Next week', '/Guard/Week 10/1.mp4')
      add('Tenth lesson', '/Guard/Week 2/10.mp4')
      const recovered = add('Recovered lesson', '/assets/uuid/recovered.mp4')
      fixture.prepare('INSERT INTO derivatives (id,video_id,kind,path,created_at) VALUES (?,?,?,?,?)')
        .run('original', recovered.id, 'original_damaged_source', '/Guard/Week 2/2.mp4.part', new Date().toISOString())
      add('First lesson', '/Guard/Week 2/1.mp4')
      expect(db.listVideosInChapterOrder().map(video => video.title)).toEqual(['First lesson', 'Recovered lesson', 'Tenth lesson', 'Next week'])
    } finally {
      fixture.close()
    }
  })
  it('keeps a cover on the instructional rather than its videos', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Guard retention', '/tmp/cover.jpg')
    const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/part-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    expect(db.listInstructionals()).toEqual([expect.objectContaining({ id: instructional.id, coverPath: '/tmp/cover.jpg' })])
    expect(db.getVideo(video.id)).not.toHaveProperty('posterPath')
  })

  it('keeps chapter marks and favourite instructionals, and resets hand-set viewed marks with the watching', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const course = db.createInstructional('Half guard')
    const video = db.createVideo({ instructionalId: course.id, title: 'Part 1', sourcePath: '/tmp/half-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    expect(db.recordWatched(video.id, 0, 30_000).ranges).toEqual([[0, 30_000]])
    expect(db.watchRanges(course.id)).toEqual({ [video.id]: [[0, 30_000]] })
    db.setChapterMark(video.id, 60_000, { favourite: true })
    expect(db.setChapterMark(video.id, 60_000, { viewed: true })).toEqual({ videoId: video.id, startMs: 60_000, favourite: true, viewed: true })
    db.setChapterMark(video.id, 0, { viewed: false })
    expect(db.chapterMarks(course.id)).toHaveLength(2)
    // Back to automatic, nothing left to keep: the mark goes.
    db.setChapterMark(video.id, 0, { viewed: null })
    expect(db.chapterMarks(course.id)).toEqual([{ videoId: video.id, startMs: 60_000, favourite: true, viewed: true }])
    db.clearWatched(course.id)
    expect(db.watchRanges(course.id)).toEqual({})
    expect(db.chapterMarks(course.id)).toEqual([{ videoId: video.id, startMs: 60_000, favourite: true, viewed: null }])
    db.setInstructionalFavourite(course.id, true)
    db.setInstructionalFavourite(course.id, true)
    expect(db.favouriteInstructionals()).toEqual([course.id])
    db.deleteInstructional(course.id)
    expect(db.favouriteInstructionals()).toEqual([])
    expect(db.chapterMarks(course.id)).toEqual([])
  })

  it('resolves a historic video ID without listing the lesson twice', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root)
    const path = join(root, 'library.sqlite'); const db = new AppDatabase(path)
    const course = db.createInstructional('X Guard')
    const video = db.createVideo({ instructionalId: course.id, title: 'Part 1', sourcePath: '/tmp/part.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const connection = new Database(path)
    try {
      connection.prepare('INSERT INTO video_aliases(id,video_id) VALUES (?,?)').run('historic-id', video.id)
      db.replaceTranscript(video.id, 'embedded_subtitles', 'en', [{ startMs: 0, endMs: 1000, text: 'Keep the grip', language: 'en' }])
      expect(db.getVideo('historic-id')?.id).toBe(video.id)
      expect(db.transcriptRange('historic-id', 0, 1000)[0]?.text).toBe('Keep the grip')
      expect(db.readTranscriptPage('historic-id').segments[0]?.videoId).toBe(video.id)
      expect(db.listVideos()).toHaveLength(1)
      db.deleteInstructional(course.id)
      expect(connection.prepare('SELECT id FROM video_aliases').all()).toEqual([])
    } finally { connection.close() }
  })

  it('checkpoints folder imports, recovers them, and never duplicates a delivered video', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const job = db.createFolderImport('/media/Passing', 'Passing')
    db.updateFolderImport(job.id, { status: 'running', stage: 'validating' })
    const first = db.completeFolderFile(job.id, { path: '/media/Passing/part-1.mp4', size: 100, mtimeMs: 10, kind: 'video' })
    const repeated = db.completeFolderFile(job.id, { path: '/media/Passing/part-1.mp4', size: 100, mtimeMs: 10, kind: 'video' })
    expect(first.video).toMatchObject({ instructionalId: job.instructionalId, title: 'part-1' })
    expect(repeated.video).toBeNull()
    expect(db.listVideos()).toHaveLength(1)
    expect(db.getFolderImport(job.id)).toMatchObject({ discoveredFiles: 1, completedFiles: 1, videoFiles: 1 })
    db.completeFolderFile(job.id, { path: '/media/Passing/cover.jpg', size: 20, mtimeMs: 10, kind: 'image', width: 1200, height: 675 })
    db.refreshFolderImportCover(job.id)
    expect(db.listInstructionals()).toEqual([expect.objectContaining({ id: job.instructionalId, coverPath: '/media/Passing/cover.jpg' })])
    expect(db.recoverFolderImports()).toEqual([expect.objectContaining({ id: job.id, status: 'queued', stage: 'queued' })])
  })

  it('recovers the latest non-terminal processing attempt after either a crash or a clean shutdown', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Recovery'); const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/part-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const crashed = db.createJob(video.id, join(root, 'crashed.log'), 'transcribing', 1); db.updateJob(crashed.id, { status: 'running' })
    expect(db.recoverableJobs()).toEqual([expect.objectContaining({ id: crashed.id, status: 'interrupted', stage: 'transcribing', attempt: 1 })])
    expect(db.getJob(crashed.id)).toMatchObject({ status: 'interrupted' })
    const resumed = db.createJob(video.id, join(root, 'resumed.log'), 'transcribing', 2); db.updateJob(resumed.id, { status: 'interrupted' })
    expect(db.recoverableJobs()).toEqual([expect.objectContaining({ id: resumed.id, status: 'interrupted', attempt: 2 })])
  })

  it('indexes timestamped segments with FTS', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Guard retention'); const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/part-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(video.id, 'embedded_subtitles', 'en', [{ startMs: 1000, endMs: 2400, text: 'Control the far wrist before you pummel.', language: 'en' }])
    expect(db.searchTranscript([video.id], 'wrist')).toMatchObject([{ videoId: video.id, startMs: 1000 }])
    expect(db.transcriptRange(video.id, 900, 2500)).toHaveLength(1)
  })

  it('reports inspection metrics for transcript depth and source metadata', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Passing'); const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/part-1.mp4', sourceSize: 8_388_608, sourceMtimeMs: 1_700_000_000_000 })
    db.replaceTranscript(video.id, 'local_whisper', 'en', [
      { startMs: 1_000, endMs: 2_400, text: 'Control the far wrist.', language: 'en' },
      { startMs: 3_000, endMs: 3_500, text: 'Then pummel inside.', language: 'en' }
    ])
    expect(db.listVideoInspections()).toEqual([expect.objectContaining({
      videoId: video.id, sourceSizeBytes: 8_388_608, transcriptLanguage: 'en', transcriptSegments: 2, transcriptWords: 7, transcriptSpanMs: 1_900
    })])
    const other = db.createVideo({ instructionalId: instructional.id, title: 'Part 2', sourcePath: '/tmp/part-2.mp4', sourceSize: 512, sourceMtimeMs: 1 })
    expect(db.listVideoInspections([other.id])).toEqual([expect.objectContaining({ videoId: other.id, transcriptSegments: 0, transcriptLanguage: null })])
    expect(db.listVideoInspections([])).toEqual([])
    expect(db.listVideoInspections([video.id, video.id, 'missing'])).toEqual([expect.objectContaining({ videoId: video.id, transcriptWords: 7 })])
  })

  it('deletes an analysis and its messages together', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const session = db.createSession('Passing choices'); db.addMessage(session.id, 'user', 'How do I start passing?')
    expect(db.deleteSession(session.id)).toBe(true)
    expect(db.listSessions()).toEqual([])
    expect(db.messages(session.id)).toEqual([])
    expect(db.deleteSession(session.id)).toBe(false)
  })

  it('knows whether a question was ever asked, which opening an instructional is not', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const session = db.sessionForInstructional('some-instructional', 'Guard')
    expect(db.anyQuestionAsked()).toBe(false)
    db.addMessage(session.id, 'user', 'Which guard?')
    expect(db.anyQuestionAsked()).toBe(true)
  })

  it('clears a conversation and keeps it', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const session = db.createSession('Passing choices'); const other = db.createSession('Guard')
    db.addMessage(session.id, 'user', 'How do I start passing?'); db.addMessage(other.id, 'user', 'Which guard?')
    const turn = db.createTurn(session.id, 'gpt-5.6-terra', 10); db.addToolCall(turn.id, 1, 'search_transcript', { query: 'pass' }, { hits: 3 }, ['E1']); db.setResponseId(session.id, 'resp_1')
    db.clearSession(session.id)
    expect(db.messages(session.id)).toEqual([])
    expect(db.turns(session.id)).toEqual([])
    expect(db.audit(turn.id)).toEqual([])
    expect(db.responseId(session.id)).toBeNull()
    expect(db.listSessions().map(item => item.id).sort()).toEqual([session.id, other.id].sort())
    expect(db.messages(other.id)).toHaveLength(1)
  })

  it('stores transcript totals for the catalogue and backfills older libraries', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const file = join(root, 'library.sqlite')
    let db = new AppDatabase(file)
    const instructional = db.createInstructional('Passing')
    const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/one.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(video.id, 'local_whisper', 'en', [
      { startMs: 0, endMs: 1_500, text: '  Knee cut  detail ', language: 'en' },
      { startMs: 2_000, endMs: 1_000, text: '', language: 'en' },
      { startMs: 3_000, endMs: 4_000, text: 'Underhook', language: 'en' }
    ])
    db.updateVideo(video.id, { stage: 'ready' })
    const expected = { transcriptSegments: 3, transcriptWords: 5, transcriptSpanMs: 2_500 }
    expect(db.transcriptCatalogue()[0]).toMatchObject(expected)
    db.replaceTranscript(video.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 500, text: 'Frame', language: 'en' }])
    expect(db.transcriptCatalogue()[0]).toMatchObject({ transcriptSegments: 1, transcriptWords: 1, transcriptSpanMs: 500 })
    db.replaceTranscript(video.id, 'local_whisper', 'en', [
      { startMs: 0, endMs: 1_500, text: '  Knee cut  detail ', language: 'en' },
      { startMs: 2_000, endMs: 1_000, text: '', language: 'en' },
      { startMs: 3_000, endMs: 4_000, text: 'Underhook', language: 'en' }
    ])
    db.close()
    const fixture = new Database(file)
    fixture.prepare('UPDATE transcripts SET segment_count=NULL, word_count=NULL, span_ms=NULL').run()
    fixture.close()
    db = new AppDatabase(file)
    expect(db.transcriptCatalogue()[0]).toMatchObject(expected)
    db.close()
  })

  it('pages literal search and transcript reads in stable natural part order', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Passing')
    const part10 = db.createVideo({ instructionalId: instructional.id, title: 'Part 10', sourcePath: '/tmp/ten.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const part2 = db.createVideo({ instructionalId: instructional.id, title: 'Part 2', sourcePath: '/tmp/two.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const part1 = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/one.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const segments = Array.from({ length: 7 }, (_, index) => ({ startMs: index * 10_000, endMs: index * 10_000 + 1000, text: `Knee pass detail ${index} ${'x'.repeat(240)}`, language: 'en' }))
    db.replaceTranscript(part1.id, 'local_whisper', 'en', segments)
    db.replaceTranscript(part2.id, 'local_whisper', 'en', [{ startMs: 1_000, endMs: 2_000, text: 'Knee pass from part two.', language: 'en' }])
    db.replaceTranscript(part10.id, 'local_whisper', 'en', [{ startMs: 1_000, endMs: 2_000, text: 'Knee pass from part ten.', language: 'en' }])
    for (const video of [part1, part2, part10]) db.updateVideo(video.id, { stage: 'ready' })
    expect(db.transcriptCatalogue().map(item => item.title)).toEqual(['Part 1', 'Part 2', 'Part 10'])
    const firstPage = db.searchTranscriptPage([part1.id, part2.id, part10.id], 'knee AND pass', null, 3)
    expect(firstPage.hits).toHaveLength(3)
    expect(firstPage.hits.every(hit => hit.videoId === part1.id)).toBe(true)
    expect(firstPage.nextCursor).toEqual(expect.any(String))
    const secondPage = db.searchTranscriptPage([part1.id, part2.id, part10.id], 'knee AND pass', firstPage.nextCursor, 6)
    expect(secondPage.hits).toHaveLength(6)
    expect(secondPage.hits.map(hit => hit.videoId)).toEqual([part1.id, part1.id, part1.id, part1.id, part2.id, part10.id])
    expect(secondPage.nextCursor).toBeNull()
    const quoted = db.searchTranscriptPage([part1.id], '"Knee pass"', null, 10)
    expect(quoted.hits).toHaveLength(7)
    const readFirst = db.readTranscriptPage(part1.id, { startMs: 0, maxCharacters: 500 })
    expect(readFirst.segments).toHaveLength(1)
    expect(readFirst.nextCursor).toEqual(expect.any(String))
    const readSecond = db.readTranscriptPage(part1.id, { cursor: readFirst.nextCursor, maxCharacters: 500 })
    expect(readSecond.segments[0].startMs).toBe(10_000)
    expect(db.readTranscriptPage(part1.id, { startMs: 40_000, maxCharacters: 500 }).segments[0].startMs).toBe(40_000)
  })

  it('searches scoped sources, paginates safely, and supports safe regexes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const passing = db.createInstructional('Passing'); const escapes = db.createInstructional('Escapes')
    const passingOne = db.createVideo({ instructionalId: passing.id, title: 'Part 1', sourcePath: '/tmp/passing-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const passingTwo = db.createVideo({ instructionalId: passing.id, title: 'Part 2', sourcePath: '/tmp/passing-2.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const escapesOne = db.createVideo({ instructionalId: escapes.id, title: 'Part 1', sourcePath: '/tmp/escapes-1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(passingOne.id, 'local_whisper', 'en', [{ startMs: 1_000, endMs: 2_000, text: 'Knee cut details.', language: 'en' }])
    db.replaceTranscript(passingTwo.id, 'local_whisper', 'en', [{ startMs: 1_000, endMs: 2_000, text: 'Knee-cut details.', language: 'en' }])
    db.replaceTranscript(escapesOne.id, 'local_whisper', 'en', [{ startMs: 1_000, endMs: 2_000, text: 'Knee cut escape.', language: 'en' }])
    for (const video of [passingOne, passingTwo, escapesOne]) db.updateVideo(video.id, { stage: 'ready' })

    expect(db.searchTranscriptPage([passingTwo.id], 'knee', null, 10).hits.map(hit => hit.videoId)).toEqual([passingTwo.id])
    const first = db.searchTranscriptPage([passingOne.id, passingTwo.id], 'knee', null, 1)
    expect(first.nextCursor).toEqual(expect.any(String))
    expect(() => db.searchTranscriptPage([passingOne.id], 'knee', first.nextCursor, 1)).toThrow('source scope')
    expect(db.searchTranscriptPage([passingOne.id, passingTwo.id], 'knee[- ]?cut', null, 10, 'regex').hits.map(hit => hit.videoId)).toEqual([passingOne.id, passingTwo.id])
    expect(() => db.searchTranscriptPage([passingOne.id], '(?=knee)', null, 10, 'regex')).toThrow('Invalid RE2 regular expression')

    const tools = transcriptTools({ database: db, addEvidence: () => 'E1', trace: async (_name, _args, fn) => fn() })
    const search = forOpenAIAgents(tools.find(tool => tool.name === 'search_transcript')!)
    const invoke = (input: object) => search.invoke({} as never, JSON.stringify(input)) as unknown as Promise<string>
    // Hits are grouped under a heading line per part that starts with the part's short ID.
    const parts = (output: string) => output.split('\n').filter(line => / "Part \d+" · /.test(line)).map(line => line.split(' ')[0])
    const short = (id: string) => id.slice(0, 8)
    expect(parts(await invoke({ query: 'knee', instructionalIds: [passing.id] }))).toEqual([short(passingOne.id), short(passingTwo.id)])
    expect(parts(await invoke({ query: 'knee', instructionalIds: [short(passing.id)] }))).toEqual([short(passingOne.id), short(passingTwo.id)])
    expect(parts(await invoke({ query: 'knee', videoIds: [short(passingTwo.id), escapesOne.id] }))).toEqual([short(escapesOne.id), short(passingTwo.id)])
    const union = await invoke({ query: 'knee', instructionalIds: [passing.id], videoIds: [escapesOne.id, passingOne.id] })
    expect(union).toMatch(/^3 hits/)
    expect(await invoke({ query: 'knee', videoIds: ['missing-video'] })).toContain('has no transcript in this catalogue')
    const passingOnly = forOpenAIAgents(transcriptTools({ database: db, instructionalIds: [passing.id], addEvidence: () => 'E1', trace: async (_name, _args, fn) => fn() }).find(tool => tool.name === 'search_transcript')!)
    const restricted = await passingOnly.invoke({} as never, JSON.stringify({ query: 'knee', videoIds: [escapesOne.id] })) as unknown as string
    expect(restricted).toContain('has no transcript in this catalogue')
  })

  it('returns source-diverse relevance hits when the agent requests broad discovery', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const first = db.createInstructional('First'); const second = db.createInstructional('Second')
    const one = db.createVideo({ instructionalId: first.id, title: 'One', sourcePath: '/tmp/one.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const two = db.createVideo({ instructionalId: second.id, title: 'Two', sourcePath: '/tmp/two.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(one.id, 'local_whisper', 'en', Array.from({ length: 8 }, (_, index) => ({ startMs: index * 1000, endMs: index * 1000 + 500, text: 'Duck under passing detail.', language: 'en' })))
    db.replaceTranscript(two.id, 'local_whisper', 'en', [{ startMs: 0, endMs: 500, text: 'Duck under passing detail.', language: 'en' }])
    db.updateVideo(one.id, { stage: 'ready' }); db.updateVideo(two.id, { stage: 'ready' })
    const hits = db.searchTranscriptRanked([one.id, two.id], 'duck AND under', 10)
    expect(hits.map(hit => hit.videoId)).toContain(two.id)
    expect(hits.filter(hit => hit.videoId === one.id)).toHaveLength(3)
  })

  it('rejects regex searches over more than 20,000 transcript segments', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Large source'); const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath: '/tmp/large.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    db.replaceTranscript(video.id, 'local_whisper', 'en', Array.from({ length: 20_001 }, (_, index) => ({ startMs: index * 1_000, endMs: index * 1_000 + 500, text: 'Knee cut detail.', language: 'en' })))
    db.updateVideo(video.id, { stage: 'ready' })
    expect(() => db.searchTranscriptPage([video.id], 'knee', null, 10, 'regex')).toThrow('more than 20,000')
  })

  it('retains an auditable turn', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-db-')); roots.push(root); const db = new AppDatabase(join(root, 'library.sqlite'))
    const session = db.createSession('Audit'); const turn = db.createTurn(session.id, 'gpt-5.6-terra', 10)
    db.addToolCall(turn.id, 1, 'search_transcript', { query: 'pass' }, { hits: 3 }, ['E1'])
    db.completeTurn(turn.id, { totalTokens: 25, latencyMs: 12 })
    expect(db.retainedTokens(session.id)).toBe(25)
    expect(db.audit(turn.id)).toMatchObject([{ name: 'search_transcript', evidenceIds: ['E1'] }])
    expect(db.deleteSession(session.id)).toBe(true)
    expect(db.audit(turn.id)).toEqual([])
  })
})
