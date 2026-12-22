import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/database'
import { safeName, YouTubeService, type YouTubeDeps } from '../src/main/youtube'
import { anonymousOutput, REPORT_AGAIN_AFTER, YouTubeReporter, type YouTubeProblem, type YouTubeProblemReport } from '../src/main/youtube-report'
import { childEnv, classify, coverCandidates, playlistInfo, problemOf, type PlaylistInfo, type VideoInfo } from '../src/main/ytdlp'
import { parseYouTubeLink, resolveYouTubeLink, type YouTubeImport } from '../src/shared/youtube'
import { removeTemp } from './helpers/temp'

const V = (n: number) => `video-id-${String(n).padStart(2, '0')}`
const LIST = 'PLabcdefghijklmnop'

describe('YouTube links', () => {
  it('reads the ways YouTube writes a video and a playlist', () => {
    const video = { videoId: 'jNQXAC9IVRw', playlistId: null }
    for (const link of ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'youtube.com/watch?v=jNQXAC9IVRw&t=42s', 'https://youtu.be/jNQXAC9IVRw?si=abc', 'https://m.youtube.com/shorts/jNQXAC9IVRw', ' https://www.youtube.com/live/jNQXAC9IVRw ', 'https://www.youtube.com/embed/jNQXAC9IVRw']) expect(parseYouTubeLink(link), link).toEqual(video)
    expect(parseYouTubeLink(`https://www.youtube.com/playlist?list=${LIST}`)).toEqual({ videoId: null, playlistId: LIST })
    expect(parseYouTubeLink(`https://www.youtube.com/watch?v=jNQXAC9IVRw&list=${LIST}&index=3`)).toEqual({ videoId: 'jNQXAC9IVRw', playlistId: LIST })
  })
  it('refuses anything else, including look-alike hosts', () => {
    for (const link of ['', 'guard passing', 'https://vimeo.com/123', 'https://youtube.com.evil.example/watch?v=jNQXAC9IVRw', 'file:///etc/passwd', 'javascript:alert(1)', 'https://www.youtube.com/@channel', 'https://www.youtube.com/watch?v=--exec']) expect(parseYouTubeLink(link), link).toBeNull()
  })
  it('takes the kind that was asked for, and says when the link is the other kind', () => {
    const both = `https://www.youtube.com/watch?v=jNQXAC9IVRw&list=${LIST}`
    expect(resolveYouTubeLink('video', both)).toEqual({ id: 'jNQXAC9IVRw' })
    expect(resolveYouTubeLink('playlist', both)).toEqual({ id: LIST })
    expect(resolveYouTubeLink('playlist', 'https://youtu.be/jNQXAC9IVRw')).toMatchObject({ other: 'video' })
    expect(resolveYouTubeLink('video', `https://www.youtube.com/playlist?list=${LIST}`)).toMatchObject({ other: 'playlist' })
    expect(resolveYouTubeLink('playlist', 'https://www.youtube.com/watch?v=jNQXAC9IVRw&list=RDjNQXAC9IVRw')).toHaveProperty('problem')
    expect(resolveYouTubeLink('playlist', 'https://www.youtube.com/playlist?list=WL')).toHaveProperty('problem')
  })
})

describe('explaining a failure', () => {
  const cases: Array<[string, string]> = [
    // As yt-dlp 2026.12.12 printed them.
    ['ERROR: [youtube] BaW_jenozKc: This video is unavailable', 'unavailable'],
    ['ERROR: [youtube:tab] PLzzzzzzzzzzzzzzzz: Unable to download API page: HTTP Error 400: Bad Request (caused by <HTTPError 400: Bad Request>)', 'unavailable'],
    ["ERROR: [youtube] jNQXAC9IVRw: Unable to download API page: ('Unable to connect to proxy', NewConnectionError(\"HTTPSConnection(host='127.0.0.1', port=9): Failed to establish a new connection: [Errno 61] Connection refused\")); please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template", 'offline'],
    // From yt-dlp's source and issue tracker.
    ['ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.', 'limited'],
    ['ERROR: [youtube] x: Video unavailable. This content isn’t available, try again later. The current session has been rate-limited by YouTube for up to an hour.', 'limited'],
    ['ERROR: [youtube] x: Unable to download API page: HTTP Error 429: Too Many Requests', 'limited'],
    ['ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users.', 'unavailable'],
    ['ERROR: [youtube] x: Private video. Sign in if you\'ve been granted access to this video.', 'unavailable'],
    ['ERROR: [youtube] x: Join this channel to get access to members-only content like this video, and other exclusive perks.', 'unavailable'],
    ['ERROR: [youtube] x: The uploader has not made this video available in your country', 'unavailable'],
    ['ERROR: [youtube] x: This live event will begin in 3 hours.', 'unavailable'],
    ["ERROR: [youtube] x: Unable to download webpage: <urlopen error [Errno 8] nodename nor servname provided, or not known>", 'offline'],
    // Windows, in English and in Norwegian.
    ["ERROR: [generic] video: Unable to download webpage: HTTPConnection(host='127.0.0.1', port=9): Failed to establish a new connection: [WinError 10061] No connection could be made because the target machine actively refused it", 'offline'],
    ['ERROR: unable to download video data: [WinError 10054] En eksisterende tilkobling ble tvangslukket av den eksterne verten', 'offline'],
    ['ERROR: unable to open for writing: [WinError 1005] The volume does not contain a recognized file system', 'files'],
    ['ERROR: [download] Got error: 1048576 bytes read, 5242880 more expected. Giving up after 3 retries', 'offline'],
    ['ERROR: unable to download video data: HTTP Error 503: Service Unavailable', 'offline'],
    ['ERROR: unable to download video data: HTTP Error 403: Forbidden', 'outdated'],
    ['ERROR: [youtube] x: Requested format is not available. Use --list-formats for a list of available formats', 'outdated'],
    ['ERROR: [youtube] x: Unable to extract yt initial data; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues', 'outdated'],
    ['ERROR: unable to write data: [Errno 28] No space left on device', 'disk'],
    ["ERROR: unable to open for writing: [Errno 13] Permission denied: 'video.mp4.part'", 'files'],
    ['ERROR: something nobody has seen', 'unknown'],
  ]
  it.each(cases)('%s', (line, kind) => { expect(classify(`WARNING: [youtube] HTTP Error 429 earlier\n${line}\n`).kind).toBe(kind) })
})

describe('what yt-dlp tells about a playlist', () => {
  it('leaves out private, deleted and repeated videos, and counts the ones it can’t have', () => {
    const info = playlistInfo({ id: LIST, title: ' Guard ', channel: 'Gym', entries: [{ id: V(1), title: 'One', duration: 60.4 }, { id: V(2), title: '[Private video]' }, { id: V(3), title: '[Deleted video]' }, { id: V(1), title: 'One' }, { id: V(4), title: 'Four', duration: null }] })
    expect(info).toMatchObject({ title: 'Guard', channel: 'Gym', unavailable: 2, videos: [{ id: V(1), title: 'One', durationMs: 60_400 }, { id: V(4), title: 'Four', durationMs: null }] })
  })
  it('finds the full-size cover behind a small one, and prefers a playlist’s own picture', () => {
    const small = 'https://i.ytimg.com/vi/GvgqDSnpRQM/hqdefault.jpg?sqp=x&rs=y'
    expect(coverCandidates({ thumbnails: [{ url: small, width: 336 }] })[0]).toBe('https://i.ytimg.com/vi/GvgqDSnpRQM/maxresdefault.jpg')
    expect(coverCandidates({ thumbnails: [{ url: small, width: 336 }] })).toContain(small)
    expect(coverCandidates({ thumbnails: [{ url: 'https://i9.ytimg.com/pl_c/x/studio.jpg', width: 1280 }, { url: small, width: 336 }] })[0]).toContain('pl_c')
    // Without a list of pictures, YouTube still has them at the usual address.
    expect(coverCandidates({ id: 'jNQXAC9IVRw' })[0]).toBe('https://i.ytimg.com/vi/jNQXAC9IVRw/maxresdefault.jpg')
    expect(coverCandidates({ id: LIST, entries: [{ id: 'GvgqDSnpRQM' }] })[0]).toBe('https://i.ytimg.com/vi/GvgqDSnpRQM/maxresdefault.jpg')
    expect(coverCandidates({ id: LIST, entries: [] })).toEqual([])
  })
  it('names files so that every system takes them', () => {
    expect(safeName('Guard: 50/50 "sweeps" [part 1]?', 60)).toBe('Guard 50 50 sweeps part 1')
    expect(safeName('../../etc', 60)).toBe('etc')
    expect(safeName('...', 60)).toBe('Untitled')
    expect([...safeName('🥋'.repeat(80), 60)]).toHaveLength(60)
  })
  it('gives yt-dlp none of Rolla’s settings or keys', () => {
    expect(childEnv({ PATH: '/bin', HTTPS_PROXY: 'http://p', OPENAI_API_KEY: 'x', ROLLA_CREDITS_URL: 'x', NODE_OPTIONS: '--x', PYTHONPATH: '/x' })).toEqual({ PATH: '/bin', HTTPS_PROXY: 'http://p', ELECTRON_RUN_AS_NODE: '1' })
  })
})

// ---------- The queue ----------

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

/** A YouTube that answers as each test needs, and a computer around it. */
function world(options: { videos?: number; root?: string } = {}) {
  const root = options.root ?? mkdtempSync(join(tmpdir(), 'rolla-youtube-'))
  if (!options.root) cleanups.push(() => removeTemp(root))
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const state = { online: true, free: 1e12, version: '2026.01.01', updateChecks: 0, coverStatus: 200, downloads: [] as string[], added: [] as string[], events: [] as YouTubeImport[][], reported: [] as YouTubeProblem[] }
  let respond: (id: string, attempt: number, signal: AbortSignal, folder: string) => Promise<void> | void = () => undefined
  const count = options.videos ?? 3
  const list: PlaylistInfo = { id: LIST, title: 'Guard: basics', channel: 'Gym', thumbnails: ['https://i.ytimg.com/vi/aaaaaaaaaaa/maxresdefault.jpg', 'https://i.ytimg.com/vi/aaaaaaaaaaa/mqdefault.jpg'], unavailable: 0, videos: Array.from({ length: count }, (_, index) => ({ id: V(index + 1), title: `Zz lesson ${count - index}`, durationMs: 60_000 })) }
  const video = (id: string): VideoInfo => ({ id, title: 'One video', channel: 'Gym', durationMs: 60_000, thumbnails: list.thumbnails, chapters: [], live: false })
  const attempts = new Map<string, number>()
  const deps: YouTubeDeps = {
    db,
    ytdlp: {
      get version() { return state.version },
      video: async id => video(id),
      playlist: async () => list,
      download: async (id, folder, onProgress, signal) => {
        const attempt = (attempts.get(id) ?? 0) + 1
        attempts.set(id, attempt)
        state.downloads.push(id)
        onProgress({ step: 'downloading', progress: 0.5, bytesPerSecond: 1e6 })
        await respond(id, attempt, signal, folder)
        writeFileSync(join(folder, 'video.info.json'), JSON.stringify({ id, title: `Full title ${id}`, chapters: [{ title: 'Grips', start_time: 0 }, { title: 'Finish', start_time: 30.5 }] }))
        writeFileSync(join(folder, 'video.mp4'), id)
      },
    },
    root: () => join(root, 'youtube'),
    appVersion: '1.0.0',
    fetch: async () => new Response(state.coverStatus === 200 ? 'jpeg' : null, { status: state.coverStatus, headers: { 'content-type': 'image/jpeg' } }),
    online: () => state.online,
    emit: imports => { state.events.push(imports) },
    onVideo: item => { state.added.push(item.title) },
    onInstructional: () => undefined,
    checkForUpdate: () => { state.updateChecks++ },
    log: () => undefined,
    report: problem => { state.reported.push(problem) },
    freeBytes: async () => state.free,
    waits: { betweenVideos: () => 0, betweenTries: 1, onlineCheck: 5, retryAfter: { offline: [60_000], limited: [60_000], disk: [60_000], outdated: [60_000] } },
  }
  const service = new YouTubeService(deps)
  let shut = false
  const shutdown = async () => { if (shut) return; shut = true; await service.shutdown(); db.close() }
  cleanups.push(shutdown)
  return { root, db, state, deps, service, list, shutdown, attempts, respond: (next: typeof respond) => { respond = next } }
}
const until = async (condition: () => boolean, what = 'the condition') => { for (let i = 0; i < 400; i++) { if (condition()) return; await new Promise(resolve => setTimeout(resolve, 5)) } throw new Error(`Waited too long for ${what}`) }
const hang = (signal: AbortSignal) => new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
const addPlaylist = async (w: ReturnType<typeof world>) => {
  const preview = await w.service.preview('playlist', `https://www.youtube.com/playlist?list=${LIST}`)
  if (!preview.ok) throw new Error(preview.error.message)
  const added = await w.service.add('playlist', LIST)
  if (!added.ok) throw new Error(added.error.message)
  return added.value.instructionalId
}

describe('downloading a playlist', () => {
  it('becomes one instructional with its videos in the playlist’s order, their chapters and YouTube’s cover', async () => {
    const w = world({ videos: 12 })
    const id = await addPlaylist(w)
    await until(() => w.state.added.length === 12)
    await until(() => w.service.imports().length === 0)
    // The titles sort the other way round, so the order can only come from the playlist.
    expect(w.db.listVideosInChapterOrder().map(video => video.title)).toEqual(w.list.videos.map(video => `Full title ${video.id}`))
    expect(w.db.listVideos().every(video => video.instructionalId === id && existsSync(video.sourcePath))).toBe(true)
    const [instructional] = w.db.listInstructionals()
    expect(instructional.title).toBe('Guard: basics')
    expect(instructional.coverPath).toMatch(/cover\.jpg$/)
    expect(w.db.videoChapters(w.db.listVideosInChapterOrder()[0].id).map(chapter => [chapter.title, chapter.startMs])).toEqual([['Grips', 0], ['Finish', 30_500]])
    // Nothing half-done is left behind.
    expect(readdirSync(join(w.root, 'youtube', readdirSync(join(w.root, 'youtube'))[0])).filter(name => name.startsWith('.'))).toEqual([])
  })
  it('makes a single video an instructional of its own', async () => {
    const w = world()
    await w.service.preview('video', 'https://youtu.be/jNQXAC9IVRw')
    expect(await w.service.add('video', 'jNQXAC9IVRw')).toMatchObject({ ok: true })
    await until(() => w.state.added.length === 1)
    expect(w.db.listInstructionals()[0].title).toBe('One video')
  })
  it('shows a video in the library as soon as it is there, while the rest carry on', async () => {
    const w = world()
    w.respond((id, _attempt, signal) => (id === V(2) ? hang(signal) : undefined))
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.current?.position === 2)
    expect(w.db.listVideos()).toHaveLength(1)
    expect(w.service.imports()[0]).toMatchObject({ state: 'downloading', total: 3, done: 1, problem: null })
  })
  it('passes over a video YouTube won’t give out, and says which and why', async () => {
    const w = world()
    w.respond(id => { if (id === V(2)) throw classify('ERROR: [youtube] x: Private video.') })
    await addPlaylist(w)
    await until(() => w.state.added.length === 2)
    await until(() => w.service.imports()[0]?.state === 'finished')
    expect(w.service.imports()[0]).toMatchObject({ done: 2, total: 3, failed: [{ position: 2, problem: { kind: 'unavailable', message: 'This video is private.', report: '' } }] })
    expect(w.attempts.get(V(2))).toBe(1)
    w.service.dismiss(w.service.imports()[0].id)
    expect(w.service.imports()).toEqual([])
  })
})

describe('when something goes wrong', () => {
  it('carries on after a crash from what was left, without adding or downloading anything twice', async () => {
    const w = world()
    w.respond((id, _attempt, signal, folder) => { if (id !== V(2)) return undefined; writeFileSync(join(folder, 'video.mp4.part'), 'half'); return hang(signal) })
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.current?.position === 2)
    // Rolla ends; the half-downloaded file stays for the next run.
    await w.shutdown()
    const again = world({ root: w.root })
    let resumed = false
    again.respond((id, _attempt, _signal, folder) => { if (id === V(2)) resumed = existsSync(join(folder, 'video.mp4.part')) })
    again.service.recover()
    await until(() => again.db.listVideos().length === 3)
    expect(resumed).toBe(true)
    expect(again.state.downloads).toEqual([V(2), V(3)])
    expect(again.db.listVideosInChapterOrder().map(video => video.title)).toEqual([1, 2, 3].map(n => `Full title ${V(n)}`))
  })
  it('adds a file that was finished just before a crash instead of downloading it again', async () => {
    const w = world({ videos: 1 })
    w.respond((_id, _attempt, signal) => hang(signal))
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.current !== null)
    await w.shutdown()
    const folder = join(w.root, 'youtube', readdirSync(join(w.root, 'youtube'))[0])
    writeFileSync(join(folder, `001 - Lesson [${V(1)}].mp4`), 'done')
    const again = world({ root: w.root })
    again.state.online = false // not even a connection is needed
    again.service.recover()
    await until(() => again.db.listVideos().length === 1)
    expect(again.state.downloads).toEqual([])
  })
  it('waits while offline without trying, and carries on when the connection is back', async () => {
    const w = world()
    w.respond((id, attempt) => { if (id === V(2) && attempt === 1) { w.state.online = false; throw problemOf('offline') } })
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.state === 'waiting')
    expect(w.service.imports()[0].problem?.kind).toBe('offline')
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(w.state.downloads).toEqual([V(1), V(2)])
    w.state.online = true
    await until(() => w.state.added.length === 3)
    expect(w.service.imports()).toEqual([])
  })
  it('stops for every import when YouTube turns the connection away, and Try again starts it at once', async () => {
    const w = world()
    let refusing = true
    w.respond(() => { if (refusing) throw problemOf('limited') })
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.state === 'waiting')
    expect(w.state.downloads).toEqual([V(1)])
    expect(w.service.imports()[0].retryAt).toBeGreaterThan(Date.now())
    refusing = false
    w.service.retry(w.service.imports()[0].id)
    await until(() => w.state.added.length === 3)
  })
  it('stops before the disk is full and says how much it needs', async () => {
    const w = world()
    w.state.free = 1e6
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.state === 'stopped')
    expect(w.service.imports()[0].problem).toMatchObject({ kind: 'disk', message: expect.stringContaining('GB') })
    expect(w.state.downloads).toEqual([])
  })
  it('sees that the downloader is broken, says so, and downloads everything with the next version', async () => {
    const w = world()
    w.respond(() => { throw problemOf('outdated', 'ERROR: [youtube] x: Unable to extract player from /Users/someone') })
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.state === 'stopped')
    const [stopped] = w.service.imports()
    expect(stopped.problem).toMatchObject({ kind: 'outdated', message: expect.stringContaining('Rolla update') })
    expect(stopped.problem?.report).toContain('yt-dlp 2026.01.01')
    // Three tries of two videos, then no more: the third is never asked for, and none is blamed.
    expect(w.state.downloads).toEqual([V(1), V(1), V(1), V(2), V(2), V(2)])
    expect(stopped.failed).toEqual([])
    expect(w.state.updateChecks).toBeGreaterThan(0)
    await w.shutdown()
    const updated = world({ root: w.root })
    updated.state.version = '2026.02.02'
    updated.service.recover()
    await until(() => updated.db.listVideos().length === 3)
  })
  it('tries a single failed video again after an update, but not with the same downloader', async () => {
    const w = world({ videos: 1 })
    w.respond(() => { throw problemOf('outdated') })
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.state === 'finished')
    await w.shutdown()
    const same = world({ root: w.root, videos: 1 })
    same.service.recover()
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(same.state.downloads).toEqual([])
    await same.shutdown()
    const updated = world({ root: w.root, videos: 1 })
    updated.state.version = '2026.02.02'
    updated.service.recover()
    await until(() => updated.db.listVideos().length === 1)
  })
  it('gets past a hiccup by trying the video again', async () => {
    const w = world()
    w.respond((id, attempt) => { if (id === V(1) && attempt < 3) throw problemOf('outdated') })
    await addPlaylist(w)
    await until(() => w.state.added.length === 3)
    expect(w.service.imports()).toEqual([])
  })
  it('gets the cover after the video when the connection dropped while it was fetched', async () => {
    const w = world({ videos: 1 })
    w.state.coverStatus = 503
    w.respond(() => { w.state.coverStatus = 200 })
    await addPlaylist(w)
    await until(() => w.state.added.length === 1 && Boolean(w.db.listInstructionals()[0].coverPath))
  })
  it('gets the cover of one that waits for another download, and says its videos are on their way', async () => {
    const w = world()
    w.respond((_id, _attempt, signal) => hang(signal))
    await addPlaylist(w)
    await until(() => w.state.downloads.length === 1)
    const link = 'https://youtu.be/bbbbbbbbbbb'
    expect(await w.service.preview('video', link)).toMatchObject({ value: { missing: 1, queued: 0 } })
    const added = await w.service.add('video', 'bbbbbbbbbbb')
    const id = added.ok ? added.value.instructionalId : ''
    await until(() => Boolean(w.db.listInstructionals().find(item => item.id === id)?.coverPath))
    expect(w.service.imports().map(item => item.state)).toEqual(['downloading', 'queued'])
    expect(w.state.downloads).toHaveLength(1)
    expect(await w.service.preview('video', link)).toMatchObject({ value: { instructionalId: id, missing: 0, queued: 1 } })
  })
  it('leaves nothing behind when it is cancelled while its cover is on its way', async () => {
    const w = world()
    w.respond((_id, _attempt, signal) => hang(signal))
    let answer = () => undefined as void
    w.deps.fetch = () => new Promise(resolve => { answer = () => resolve(new Response('jpeg', { headers: { 'content-type': 'image/jpeg' } })) })
    await addPlaylist(w)
    await until(() => w.state.downloads.length === 1)
    await w.service.cancel(w.service.imports()[0].id)
    answer()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(w.db.listInstructionals()).toEqual([])
    expect(readdirSync(join(w.root, 'youtube'))).toEqual([])
  })
  it('does without a cover when YouTube has none', async () => {
    const w = world()
    w.state.coverStatus = 404
    await addPlaylist(w)
    await until(() => w.state.added.length === 3)
    expect(w.db.listInstructionals()[0].coverPath).toBeNull()
  })
})

describe('stopping and adding again', () => {
  it('cancelling before the first video leaves nothing behind', async () => {
    const w = world()
    w.respond((_id, _attempt, signal) => hang(signal))
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.current !== null)
    await w.service.cancel(w.service.imports()[0].id)
    expect(w.db.listInstructionals()).toEqual([])
    expect(w.service.imports()).toEqual([])
    expect(readdirSync(join(w.root, 'youtube'))).toEqual([])
  })
  it('cancelling later keeps what arrived, and adding it again gets the rest', async () => {
    const w = world()
    w.respond((id, _attempt, signal) => (id === V(2) ? hang(signal) : undefined))
    const id = await addPlaylist(w)
    await until(() => w.service.imports()[0]?.current?.position === 2)
    await w.service.cancel(w.service.imports()[0].id)
    expect(w.db.listVideos()).toHaveLength(1)
    w.respond(() => undefined)
    w.list.videos.push({ id: V(4), title: 'New this week', durationMs: 1000 })
    expect(await w.service.preview('playlist', `https://www.youtube.com/playlist?list=${LIST}`)).toMatchObject({ value: { instructionalId: id, missing: 3 } })
    expect(await addPlaylist(w)).toBe(id)
    await until(() => w.db.listVideos().length === 4)
    expect(w.db.listInstructionals()).toHaveLength(1)
    expect(w.state.downloads.filter(video => video === V(1))).toHaveLength(1)
  })
  it('deleting the instructional stops its download, and others carry on', async () => {
    const w = world()
    w.respond((id, _attempt, signal) => (id.startsWith('video-id') ? hang(signal) : undefined))
    const id = await addPlaylist(w)
    await w.service.add('video', 'jNQXAC9IVRw')
    await until(() => w.service.imports()[0]?.current !== null)
    await w.service.removeInstructional(id)
    w.db.deleteInstructional(id)
    await until(() => w.state.added.length === 1)
    expect(w.db.listInstructionals().map(item => item.title)).toEqual(['One video'])
    expect(w.db.youtubeImports()).toHaveLength(1)
  })
})

describe('what the Rolla team is told', () => {
  it('reports a broken downloader once per video, and then that downloads stopped', async () => {
    const w = world()
    w.respond(() => { throw problemOf('outdated', `ERROR: [youtube] ${V(1)}: Unable to extract player`) })
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.state === 'stopped')
    // Not each of the three tries.
    expect(w.state.reported.map(({ kind, stopped }) => [kind, stopped])).toEqual([['outdated', false], ['outdated', false], ['outdated', true]])
    expect(w.state.reported[0]).toMatchObject({ operation: 'Downloading a video', downloader: '2026.01.01', output: expect.stringContaining('Unable to extract') })
    expect(w.state.reported[0].names).toEqual(expect.arrayContaining([V(1), LIST, 'Guard: basics']))
  })
  it('sends each kind of problem once in a while, and only those that are Rolla’s or YouTube’s', () => {
    const sent: YouTubeProblemReport[] = []
    let now = 0
    const reporter = new YouTubeReporter(report => sent.push(report), () => now)
    const problem: YouTubeProblem = { kind: 'outdated', operation: 'Downloading a video', stopped: false, downloader: '1', output: '', names: [] }
    for (const kind of ['link', 'unavailable', 'offline', 'disk'] as const) reporter.report({ ...problem, kind })
    expect(sent).toEqual([])
    reporter.report(problem)
    reporter.report(problem)
    reporter.report({ ...problem, stopped: true })
    reporter.report({ ...problem, kind: 'limited' })
    expect(sent.map(({ message, level }) => [message, level])).toEqual([['YouTube: downloading a video failed (outdated)', 'error'], ['YouTube downloads stopped: outdated', 'error'], ['YouTube: downloading a video failed (limited)', 'warning']])
    expect(new Set(sent.map(report => report.fingerprint.join())).size).toBe(3)
    now = REPORT_AGAIN_AFTER
    reporter.report(problem)
    expect(sent).toHaveLength(4)
  })
  it('never says which video it was', () => {
    const output = [
      '[youtube] Extracting URL: https://www.youtube.com/watch?v=GvgqDSnpRQM',
      '[download] Destination: /Users/sam/rolla/youtube/My guard [PLx]/.partial/GvgqDSnpRQM/video.f137.mp4',
      'WARNING: [youtube] GvgqDSnpRQM: nsig extraction failed: see https://github.com/yt-dlp/yt-dlp/wiki',
      'ERROR: [youtube:tab] PLabc_123-x: Unable to extract "My guard"; please report this issue',
      'ERROR: unable to rename file: [Errno 2] No such file: \'/Users/sam/rolla/youtube/My guard [PLx]/.partial/GvgqDSnpRQM/video.mp4\'',
      'ERROR: unable to open C:\\Users\\sam\\youtube\\My guard\\video.mp4',
    ].join('\n')
    const text = anonymousOutput(output, ['My guard', 'GvgqDSnpRQM', 'PLx'])
    expect(text).toContain('nsig extraction failed')
    expect(text).toContain('ERROR: [youtube:tab] <id>: Unable to extract')
    expect(text).toContain('[Errno 2] No such file')
    expect(text).not.toMatch(/GvgqDSnpRQM|My guard|PLabc|sam|https?:|video\.mp4/)
  })
  it('leaves no empty instructional when nothing could be downloaded and that is dismissed', async () => {
    const w = world({ videos: 1 })
    w.respond(() => { throw classify('ERROR: [youtube] x: Private video') })
    await addPlaylist(w)
    await until(() => w.service.imports()[0]?.state === 'finished')
    w.service.dismiss(w.service.imports()[0].id)
    expect(w.service.imports()).toEqual([])
    expect(w.db.listInstructionals()).toEqual([])
    expect(w.state.reported).toEqual([])
  })
})
