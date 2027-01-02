import { describe, expect, it } from 'vitest'
import { buildActivity, isArriving, isIdle, untilRetry, type ActivitySources } from '../src/shared/activity'
import type { ChapterMaking } from '../src/shared/chapter-maker'
import type { FolderImportJob, ProcessingStage, Video } from '../src/shared/types'
import type { YouTubeFailure, YouTubeImport } from '../src/shared/youtube'

const video = (id: string, stage: ProcessingStage, more: Partial<Video> = {}): Video => ({ id, instructionalId: 'a', title: `Video ${id}`, sourcePath: '', durationMs: null, availability: 'available', stage, progress: 0, error: null, transcriptOrigin: null, createdAt: '', ...more })
const instructional = (videos: Video[], id = 'a') => ({ id, title: 'Guard', coverPath: null, coverThumbnailPath: null, createdAt: '', videos })
const problem = (kind: YouTubeFailure['kind'], message = kind as string): YouTubeFailure => ({ kind, message, report: '' })
const download = (more: Partial<YouTubeImport> = {}): YouTubeImport => ({ id: 'y', instructionalId: 'a', source: 'playlist', sourceId: 'PL', title: 'Guard', state: 'downloading', total: 40, done: 0, current: null, problem: null, retryAt: null, failed: [], ...more })
const folder = (more: Partial<FolderImportJob> = {}): FolderImportJob => ({ id: 'f', folder: '', instructionalId: 'a', title: 'Guard', status: 'running', stage: 'scanning', discoveredFiles: 0, completedFiles: 0, videoFiles: 0, ignoredFiles: 0, error: null, createdAt: '', updatedAt: '', ...more })
const build = (more: Partial<ActivitySources>) => buildActivity({ instructionals: [], youtube: [], folders: [], fanatics: [], ...more })

describe('what is being worked on', () => {
  it('lists nothing for a library that is done', () => {
    expect(build({ instructionals: [instructional([video('1', 'ready')])], folders: [folder({ status: 'completed' })] })).toEqual({ problems: [], working: [], waiting: [] })
  })
  it('says how far transcription is, and what waits for it', () => {
    const { working, waiting } = build({ instructionals: [instructional([video('1', 'ready'), video('2', 'transcribing', { progress: 50 }), video('3', 'queued')]), instructional([video('4', 'queued')], 'b')] })
    expect(working).toMatchObject([{ status: 'Transcribing 2 of 3', current: 'Video 2', progress: 0.5, instructionalId: 'a' }])
    expect(waiting).toMatchObject([{ status: 'Waiting to be transcribed' }])
  })
  it('shows a download and the transcription of what it brought as one row', () => {
    const { working, problems } = build({
      instructionals: [instructional([video('1', 'ready'), video('2', 'transcribing')])],
      youtube: [download({ total: 4, done: 2, current: { title: 'Three', position: 3, step: 'downloading', progress: 0.5, bytesPerSecond: 2e6 } })],
    })
    expect(problems).toEqual([])
    // One done, one half way, and a quarter of the third.
    expect(working).toMatchObject([{ status: 'Downloading 3 of 4 · Transcribing 2 of 4', current: 'Three', progress: 1.75 / 4, bytesPerSecond: 2e6, cancel: { do: 'cancel-youtube', id: 'y' } }])
  })
  it('says in a few words what is being done now, for the closed drawer', () => {
    const brief = (more: Partial<ActivitySources>) => build(more).working.map(item => item.brief)
    expect(brief({
      instructionals: [instructional([video('1', 'ready'), video('2', 'transcribing')])],
      youtube: [download({ total: 4, done: 2, current: { title: 'Three', position: 3, step: 'downloading', progress: 0.5, bytesPerSecond: 2e6 } })],
    })).toEqual(['Downloading 3 of 4'])
    expect(brief({ instructionals: [instructional([])], folders: [folder({ discoveredFiles: 10, completedFiles: 4 })] })).toEqual(['Reading the folder'])
    expect(brief({ fanatics: [{ productId: 'p', title: 'Mount by Someone', status: 'downloading', progress: 0.3, step: 'Downloading volume 2 of 4', error: null }] })).toEqual(['Downloading volume 2 of 4'])
  })
  it('does not call a folder done because the videos it has given so far are', () => {
    const list = [instructional([video('1', 'ready'), video('2', 'ready')])]
    expect(build({ instructionals: list, folders: [folder({ discoveredFiles: 10, completedFiles: 4 })] }).working).toMatchObject([{ progress: 0.4 }])
    expect(build({ instructionals: list, folders: [folder({ status: 'queued' })] }).waiting).toMatchObject([{ progress: null }])
  })
  it('is idle only with nothing under way, in line or stuck', () => {
    expect(isIdle(build({}))).toBe(true)
    expect(isIdle(build({ instructionals: [instructional([video('1', 'queued')])] }))).toBe(false)
    expect(isIdle(build({ instructionals: [instructional([video('1', 'failed')])] }))).toBe(false)
  })
  it('waits for a connection without calling it a problem', () => {
    const { problems, waiting } = build({ instructionals: [instructional([])], youtube: [download({ state: 'waiting', done: 12, problem: problem('offline'), retryAt: 5 })] })
    expect(problems).toEqual([])
    expect(waiting).toMatchObject([{ status: 'Waiting for the internet · 12 of 40 videos downloaded', retryAt: null, retry: { do: 'retry-youtube' } }])
  })
  it('tells when YouTube is asked again after it limited downloads', () => {
    expect(build({ instructionals: [instructional([])], youtube: [download({ state: 'waiting', problem: problem('limited'), retryAt: 5 })] }).waiting).toMatchObject([{ status: 'Waiting: YouTube is limiting downloads for now', retryAt: 5 }])
    expect([untilRetry(30_000, 0), untilRetry(14 * 60_000, 0), untilRetry(6 * 3_600_000, 0)]).toEqual(['in a moment', 'in 14 minutes', 'in about 6 hours'])
  })
  it('shows a folder being read, and a BJJ Fanatics download, the same way', () => {
    const { working } = build({ instructionals: [instructional([])], folders: [folder({ discoveredFiles: 10, completedFiles: 4 })], fanatics: [{ productId: 'p', title: 'Mount by Someone', status: 'downloading', progress: 0.3, step: 'Downloading volume 2 of 4', error: null }] })
    expect(working).toMatchObject([{ status: 'Downloading volume 2 of 4', progress: 0.3 }, { status: 'Reading the folder: 4 of 10 files', progress: 0.4 }])
  })
})

describe('what needs someone', () => {
  it('says once what stopped every YouTube download', () => {
    const stopped = { state: 'stopped' as const, problem: problem('outdated', 'YouTube changed'), retryAt: 9 }
    const { problems, waiting } = build({ instructionals: [instructional([]), instructional([], 'b')], youtube: [download(stopped), download({ ...stopped, id: 'z', instructionalId: 'b' })] })
    expect(problems).toMatchObject([{ title: 'YouTube downloads have stopped', summary: 'YouTube changed', needsUpdate: true, retryAt: 9 }])
    expect(waiting.map(item => item.status)).toEqual(['Paused', 'Paused'])
  })
  it('groups videos that failed by why, the most common first', () => {
    const failed = [['One', 'Private'], ['Two', 'Gone'], ['Three', 'Gone']].map(([title, message], index) => ({ title, position: index + 1, problem: problem('unavailable', message) }))
    const { problems, working, waiting } = build({ instructionals: [instructional([video('1', 'ready')])], youtube: [download({ state: 'finished', total: 4, done: 1, failed })] })
    expect([working, waiting]).toEqual([[], []])
    expect(problems).toMatchObject([{ summary: '3 of 4 videos couldn’t be downloaded', reasons: [{ message: 'Gone', videos: ['Two', 'Three'] }, { message: 'Private', videos: ['One'] }], dismiss: { action: { do: 'dismiss-youtube', id: 'y' } } }])
  })
  it('offers to transcribe again what failed', () => {
    const { problems } = build({ instructionals: [instructional([video('1', 'failed', { error: 'No sound' }), video('2', 'cancelled')])] })
    expect(problems).toMatchObject([{ summary: 'Both videos couldn’t be transcribed', retry: { do: 'retry-videos', ids: ['1', '2'] } }])
  })
  it('offers to remove an instructional whose folder gave no videos', () => {
    const jobs = [folder({ status: 'failed', error: 'No videos in it' })]
    expect(build({ instructionals: [instructional([])], folders: jobs }).problems).toMatchObject([{ summary: 'No videos in it', dismiss: { label: 'Remove' }, retry: { do: 'retry-import', id: 'f' } }])
    expect(build({ instructionals: [instructional([video('1', 'ready')])], folders: jobs }).problems).toEqual([])
  })
})

it('keeps an instructional out of the library until its first video is there', () => {
  expect(isArriving(instructional([]), [download()], [])).toBe(true)
  expect(isArriving(instructional([]), [], [folder()])).toBe(true)
  expect(isArriving(instructional([]), [], [folder({ status: 'failed' })])).toBe(true)
  expect(isArriving(instructional([]), [], [folder({ status: 'completed' })])).toBe(false)
  expect(isArriving(instructional([video('1', 'queued')]), [download()], [])).toBe(false)
  // Empty because someone made it so.
  expect(isArriving(instructional([]), [], [])).toBe(false)
})

describe('chapters being made', () => {
  const making = (more: Partial<ChapterMaking>): ChapterMaking => ({ instructionalId: 'a', state: 'working', pause: null, message: null, retryAt: null, stopping: false, automatic: false, leftMicros: 20_000, offer: { videos: 0, costs: [], untranscribed: 0 }, videos: [{ videoId: '1', status: 'done', detail: null }, { videoId: '2', status: 'working', detail: null }], ...more })
  const list = [instructional([video('1', 'ready'), video('2', 'ready')])]
  const shown = (more: Partial<ChapterMaking>) => build({ instructionals: list, chapters: [making(more)] })
  it('are work while they are made, and can be stopped', () => {
    expect(shown({}).working).toMatchObject([{ status: 'Generating chapters · 2 of 2', brief: 'Chapters 2 of 2', current: 'Video 2', progress: 0.5, cancel: { do: 'stop-chapters', id: 'a' } }])
    expect(shown({ stopping: true }).working).toMatchObject([{ brief: 'Finishing chapters', cancel: null }])
    expect(shown({ state: 'waiting', message: 'No internet.', retryAt: 9 }).waiting).toMatchObject([{ status: expect.stringContaining('No internet.'), retryAt: 9, retry: { do: 'resume-chapters' } }])
    expect(shown({ state: 'idle', videos: [] })).toEqual({ problems: [], working: [], waiting: [] })
  })
  it('need someone when they are paused or failed', () => {
    expect(shown({ state: 'paused', pause: 'credit', message: 'Used up.' }).problems).toMatchObject([{ summary: 'Chapters paused · 1 of 2 done', reasons: [{ message: 'Used up.' }], retry: null, open: 'Choose how to continue' }])
    expect(shown({ state: 'paused', pause: 'own-key' }).problems[0]).toMatchObject({ retry: null, open: 'Continue on your key', reasons: [{ message: expect.stringContaining('about $0.02') }] })
    expect(shown({ state: 'paused', pause: 'own-credit' }).problems).toMatchObject([{ retry: { do: 'resume-chapters', id: 'a' } }])
    expect(shown({ state: 'failed', videos: [{ videoId: '1', status: 'done', detail: null }, { videoId: '2', status: 'failed', detail: 'Unreadable.' }] }).problems).toMatchObject([{ summary: '1 of 2 videos couldn’t be given chapters', reasons: [{ message: 'Unreadable.', videos: ['Video 2'] }], dismiss: { label: 'Dismiss', action: { do: 'stop-chapters', id: 'a' } } }])
  })
})
