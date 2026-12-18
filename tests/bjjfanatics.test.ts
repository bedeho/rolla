import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { apiRequest, bugReportUrl, FanaticsError, handleize, LibraryResponse, parseProductLink, planVolumes, ProductResponse, scrub, toFailure, tokenFromAccountPage, type Fetch } from '../src/main/bjjfanatics-api'
import { durationFromFfmpeg, downloadInstructional, instructionalFolderName } from '../src/main/fanatics-download'
import { compareTitles, findMatches, words, type LocalInstructional } from '../src/main/fanatics-match'
import { ffmpegPath } from '../src/main/ffmpeg'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })
const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), 'rolla-fanatics-')); temporary.push(dir); return dir }

const TOKEN = '1797000000*someone@example.com*abcdef0123456789'
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fetching = (answer: (url: string, init?: RequestInit) => Response | Promise<Response>): Fetch & { calls: Array<{ url: string; init?: RequestInit }> } => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  return Object.assign(async (url: string, init?: RequestInit) => { calls.push({ url, init }); return answer(url, init) }, { calls })
}
const thrown = (work: () => unknown): FanaticsError | null => { try { work() } catch (error) { return error as FanaticsError } return null }
const failure = async (promise: Promise<unknown>) => { try { await promise } catch (error) { return error as FanaticsError } throw new Error('expected a failure') }

// The shape of library/products/<id>, trimmed from a real answer.
const product = (overrides: Record<string, unknown> = {}) => ({
  product: {
    id: 6581802434658,
    title: 'Modern 50/50 Fundamentals: Guard',
    image: 'https://cdn.shopify.com/s/files/1/1800/2299/products/cover.jpg',
    bunnyNetVideos: {
      pullZoneId: 'vz-06ca9ab2-0c7.b-cdn.net',
      bundlePullZonesIds: ['vz-06ca9ab2-0c7.b-cdn.net'],
      libraryId: 514890,
      collections: [{ id: 'col-1', name: '1' }, { id: 'col-2', name: '2' }],
      videos: [
        { id: 'f717facc-a041-4be0-b949-ac4c5831c157', title: ' Intro', chapter: 1, collectionId: 'col-1', time: '00:00:58', resolution: '720p', status: 4 },
        { id: 'c451b1ef-8646-4737-b68f-13b293276f68', title: ' Show Weight Distribution', chapter: 2, collectionId: 'col-1', time: '00:02:31' },
        { id: 'e196d2b1-5591-4b31-a556-fa1146565cf0', title: ' Kick Out', chapter: 1, collectionId: 'col-2', time: '00:09:45' },
      ],
    },
    videoList: {
      volumeCount: 2,
      volumes: [
        { title: 'Modern 5050 Fundamentals Guard 1', vendorData: { bunnyLibraryId: 'col-1' }, videos: [{ id: 'f717facc-a041-4be0-b949-ac4c5831c157', title: 'Intro', duration: 58 }, { id: 'c451b1ef-8646-4737-b68f-13b293276f68', title: 'Show Weight Distribution', duration: 151 }] },
        { title: 'Modern 5050 Fundamentals Guard 2', vendorData: { bunnyLibraryId: 'col-2' }, videos: [{ id: 'e196d2b1-5591-4b31-a556-fa1146565cf0', title: 'Kick Out', duration: 585 }] },
      ],
    },
    ...overrides,
  },
})

describe('reading the account page', () => {
  it('takes the members-area token from a signed-in page', () => {
    const html = `<main><bjjfanatics-members-area lang="en" uid="${TOKEN.replace('@', '&#64;')}" site="bjj"></bjjfanatics-members-area></main>`
    expect(tokenFromAccountPage(html, 'https://bjjfanatics.com/account')).toBe(TOKEN)
  })
  it('reports signed out when /account redirected to the login form', () => {
    const error = thrown(() => tokenFromAccountPage('<form id="customer_login"></form>', 'https://bjjfanatics.com/account/login'))
    expect(error?.kind).toBe('signed-out')
  })
  it('reports signed out for an empty token, and an integration problem when the members area is gone', () => {
    const empty = thrown(() => tokenFromAccountPage('<bjjfanatics-members-area uid="" site="bjj">', 'https://bjjfanatics.com/account'))
    expect(empty?.kind).toBe('signed-out')
    const gone = thrown(() => tokenFromAccountPage('<div id="new-account-app"></div>', 'https://bjjfanatics.com/account'))
    expect(gone?.kind).toBe('integration')
  })
})

describe('library API requests', () => {
  it('sends the token as the members area does', async () => {
    const fetch = fetching(() => json(200, { products: [{ id: '6581802434658', title: 'Modern 50/50 Fundamentals: Guard by Nick Salles and Danny Maira', image: null, vendor: 'bunny' }] }))
    const result = await apiRequest(fetch, TOKEN, 'GET', 'library/products', LibraryResponse)
    expect(result.products[0].id).toBe('6581802434658')
    const headers = fetch.calls[0].init!.headers as Record<string, string>
    expect(fetch.calls[0].url).toBe('https://vapi.bjjfanatics.com/api/v1/library/products')
    expect(headers.Authorization).toBe(TOKEN) // tokens with "@" carry no "Bearer " prefix
    expect(headers['X-Auth-Source']).toBe('shopify-account')
    expect(await apiRequest(fetching(() => json(200, { products: [] })), 'abc', 'GET', 'library/products', LibraryResponse)).toEqual({ products: [] })
  })
  it('classifies failures so the user is told what to do', async () => {
    const get = (fetch: Fetch) => failure(apiRequest(fetch, TOKEN, 'GET', 'library/products/1', ProductResponse))
    expect((await get(fetching(() => json(401, { error: { code: 'unauthorized', message: 'Authentication required.' } })))).kind).toBe('signed-out')
    const forbidden = await get(fetching(() => json(403, { error: { code: 'forbidden', message: 'User does not have access to this product.', requestId: 'req-1' } })))
    expect(forbidden.kind).toBe('not-owned')
    expect(forbidden.detail.requestId).toBe('req-1')
    expect((await get(fetching(() => json(503, { error: { code: 'unavailable' } })))).kind).toBe('integration')
    expect((await get(fetching(() => new Response('<html>Gateway</html>', { status: 200 })))).kind).toBe('integration')
    const changed = await get(fetching(() => json(200, { item: {} })))
    expect(changed.kind).toBe('integration')
    expect(String(changed.detail.issues)).toContain('product')
    expect((await get(() => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND vapi.bjjfanatics.com') })))).kind).toBe('offline')
    expect((await get(() => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')))).kind).toBe('offline')
    expect((await get(() => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')))).kind).toBe('integration')
  })
})

describe('failure reports', () => {
  it('explains integration problems and never includes the account', () => {
    const error = new FanaticsError('integration', 'Unexpected answer', { request: 'GET library/products', status: 200, serverMessage: `bad token ${TOKEN} for someone@example.com` })
    const report = toFailure(error, { operation: 'list library', appVersion: '0.1.0', platform: 'darwin arm64', now: new Date('2026-12-18T10:00:00Z') })
    expect(report.kind).toBe('integration')
    expect(report.message).toMatch(/temporary problems.*fixed.*bug report/)
    expect(report.report).toContain('Operation: list library')
    expect(report.report).toContain('Rolla 0.1.0 on darwin arm64')
    expect(report.report).not.toContain('someone@example.com')
    expect(report.report).not.toContain('abcdef0123456789')
    const url = new URL(bugReportUrl(report.report))
    expect(url.origin + url.pathname).toBe('https://github.com/bedeho/rolla/issues/new')
    expect(url.searchParams.get('title')).toBe('BJJ Fanatics integration: integration (Unexpected answer)')
    expect(url.searchParams.get('body')).toContain('Operation: list library')
  })
  it('treats unknown errors as integration problems', () => {
    expect(toFailure(new Error('boom'), { operation: 'x', appVersion: '1', platform: 'p' }).kind).toBe('integration')
    expect(scrub('mail a.b@c.com')).toBe('mail <email>')
  })
})

describe('planning volumes', () => {
  it('lists each volume’s chapter clips in playing order with their host', () => {
    const volumes = planVolumes(ProductResponse.parse(product()).product)
    expect(volumes.map(volume => volume.label)).toEqual(['Volume 1', 'Volume 2'])
    expect(volumes[0].clips.map(clip => [clip.title, clip.durationMs, clip.host])).toEqual([['Intro', 58_000, 'vz-06ca9ab2-0c7.b-cdn.net'], ['Show Weight Distribution', 151_000, 'vz-06ca9ab2-0c7.b-cdn.net']])
  })
  it('falls back to collections when there is no volume list, and finds bundle hosts', () => {
    const base = product().product
    const volumes = planVolumes(ProductResponse.parse(product({
      videoList: null,
      bunnyNetVideos: { ...base.bunnyNetVideos, pullZoneId: null, bundleLibrariesIds: ['111', '222'], bundlePullZonesIds: ['vz-a.b-cdn.net', 'vz-b.b-cdn.net'], collections: [{ id: 'col-1', libraryId: 111 }, { id: 'col-2', libraryId: '222' }] },
    })).product)
    expect(volumes.map(volume => volume.clips.map(clip => [clip.title, clip.host, clip.durationMs]))).toEqual([[['Intro', 'vz-a.b-cdn.net', 58_000], ['Show Weight Distribution', 'vz-a.b-cdn.net', 151_000]], [['Kick Out', 'vz-b.b-cdn.net', 585_000]]])
  })
  it('says which products it cannot download', () => {
    const cincopa = ProductResponse.parse(product({ bunnyNetVideos: null, videoList: null, cincopaVideos: { videos: [{ id: 'x' }] } })).product
    expect(thrown(() => planVolumes(cincopa))?.kind).toBe('unsupported')
    // Hosts end up in URLs: a host with a path is a changed API, not something to fetch.
    expect(ProductResponse.safeParse(product({ bunnyNetVideos: { ...product().product.bunnyNetVideos, pullZoneId: 'evil.com/x' } })).success).toBe(false)
  })
})

describe('product links', () => {
  it('reads product page links in their usual forms', () => {
    expect(parseProductLink('https://bjjfanatics.com/products/modern-50-50-fundamentals-guard-by-nick-salles-and-danny-maira?variant=123')).toEqual({ handle: 'modern-50-50-fundamentals-guard-by-nick-salles-and-danny-maira' })
    expect(parseProductLink('bjjfanatics.com/collections/guard/products/the-double-guard-pull-system')).toEqual({ handle: 'the-double-guard-pull-system' })
    expect(parseProductLink('  https://www.bjjfanatics.com/products/X-Guard  ')).toEqual({ handle: 'x-guard' })
    expect(parseProductLink('6581802434658')).toEqual({ id: '6581802434658' })
    expect(parseProductLink('https://bjjfanatics.com/account')).toBeNull()
    expect(parseProductLink('https://evil.example/products/x')).toBeNull()
    expect(parseProductLink('not a link')).toBeNull()
  })
  it('makes Shopify handles from titles', () => {
    expect(handleize('Modern 50/50 Fundamentals: Guard by Nick Salles and Danny Maira')).toBe('modern-50-50-fundamentals-guard-by-nick-salles-and-danny-maira')
    expect(handleize('Gordon’s Back Attacks — Vol. 2')).toBe('gordons-back-attacks-vol-2')
  })
})

describe('finding an instructional already in the library', () => {
  const STORE = 'Modern 50/50 Fundamentals: Guard by Nick Salles and Danny Maira'
  const item = (title: string, extra: Partial<LocalInstructional> = {}): LocalInstructional => ({ id: title, title, durationMs: null, videoCount: 4, linkedProductId: null, ...extra })
  const best = (title: string, extra: Partial<LocalInstructional> = {}, durationMs: number | null = null) => findMatches({ id: 'p1', title: STORE, durationMs }, [item(title, extra)])[0]?.kind ?? null

  it('recognises the same instructional under differently written names', () => {
    expect(best('Nick Salles & Danny Maira - Modern 5050 Fundamentals Guard [4] (1080p)')).toBe('likely')
    expect(best('Modern 50-50 Fundamentals Guard')).toBe('likely')
    expect(best('Modern.50.50.Fundementals.Guard.Nick.Salles')).toBe('likely') // dots and a typo
    expect(best('Salles - Modern 50/50 Fundamentals: Guard')).toBe('likely')
  })
  it('does not confuse siblings, other parts or other instructors', () => {
    expect(best('Modern 50/50 Fundamentals: Passing by Nick Salles and Danny Maira')).toBeNull()
    expect(findMatches({ id: 'p', title: 'Back Attacks Part 2 by John Danaher' }, [item('Back Attacks Part 1 by John Danaher')])).toEqual([])
    expect(findMatches({ id: 'p', title: 'Closed Guard Fundamentals by Adele Fornarino' }, [item('Closed Guard Fundamentals by Roger Gracie')])).toEqual([])
    expect(best('Leg Locks Enter the System')).toBeNull()
  })
  it('uses the total length when both are known', () => {
    const hour = 3_600_000
    expect(best('Modern 5050 Fundamentals Guard', { durationMs: 2 * hour + 30_000 }, 2 * hour)).toBe('likely')
    // Same title, very different length: still asked about, with the reason.
    const differentLength = findMatches({ id: 'p1', title: STORE, durationMs: 2 * hour }, [item('Modern 5050 Fundamentals Guard', { durationMs: hour })])[0]
    expect(differentLength.kind).toBe('possible')
    expect(differentLength.reason).toContain('60 min long instead of 120 min')
  })
  it('is certain about linked instructionals and ignores ones linked to other products', () => {
    const matches = findMatches({ id: 'p1', title: STORE }, [item('Anything', { linkedProductId: 'p1' }), item('Modern 50/50 Fundamentals Guard', { linkedProductId: 'p2' })])
    expect(matches).toEqual([{ kind: 'linked', instructionalId: 'Anything', title: 'Anything', reason: 'Added from this BJJ Fanatics instructional' }])
  })
  it('normalises words', () => {
    expect(words('Modern 50/50 Fundamentals [4] (1080p) Gi')).toEqual(['modern', '5050', 'fundamentals'])
    expect(compareTitles(STORE, 'Danny Maira Modern 5050 Fundamentals Guard').instructor).toBe('same')
  })
})

describe('downloading an instructional', () => {
  const ffmpeg = ffmpegPath!
  // Two-second test clips standing in for Bunny's play_720p.mp4 files.
  const makeClip = (path: string, seconds: number, tone: number) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=25:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=${tone}:duration=${seconds}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path])
  const setup = () => {
    const root = tempDir()
    const cdn = join(root, 'cdn'); mkdirSync(cdn)
    makeClip(join(cdn, 'aaaaaaaa-1.mp4'), 2, 300)
    makeClip(join(cdn, 'bbbbbbbb-2.mp4'), 3, 400)
    makeClip(join(cdn, 'cccccccc-3.mp4'), 2, 500)
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x320', '-frames:v', '1', join(cdn, 'cover.jpg')])
    const fetch = fetching(url => {
      const id = /\/([a-z0-9-]+)\/play_720p\.mp4$/.exec(url)?.[1]
      const file = id ? join(cdn, `${id}.mp4`) : url.endsWith('cover.jpg') ? join(cdn, 'cover.jpg') : null
      if (!file || !existsSync(file)) return new Response('', { status: 404 })
      const body = readFileSync(file)
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
    })
    const volumes = [
      { label: 'Volume 1', clips: [{ id: 'aaaaaaaa-1', title: 'Intro', host: 'cdn.test', durationMs: 2000 }, { id: 'bbbbbbbb-2', title: 'Weight Distribution', host: 'cdn.test', durationMs: 3000 }] },
      { label: 'Volume 2', clips: [{ id: 'cccccccc-3', title: 'Kick Out', host: 'cdn.test', durationMs: 2000 }] },
    ]
    const library = join(root, 'library'); mkdirSync(library)
    return { root, library, fetch, volumes }
  }

  it('joins each volume’s chapters into one video and records where each chapter starts', async () => {
    const { library, fetch, volumes } = setup()
    const progress: number[] = []
    const result = await downloadInstructional({ volumes, folder: join(library, 'Modern 5050'), staging: join(library, '.partial-1'), coverUrl: 'https://cdn.shopify.com/cover.jpg', ffmpeg, fetch, signal: new AbortController().signal, onProgress: value => progress.push(value) })

    expect(readdirSync(library)).toEqual(['Modern 5050'])
    expect(readdirSync(result.folder).sort()).toEqual(['Volume 1.mp4', 'Volume 2.mp4', 'cover.jpg'])
    expect(result.coverPath).toBe(join(library, 'Modern 5050', 'cover.jpg'))
    const [first, second] = result.volumes
    expect(first.chapters.map(chapter => chapter.title)).toEqual(['Intro', 'Weight Distribution'])
    expect(first.chapters[0].startMs).toBe(0)
    expect(first.chapters[1].startMs).toBeGreaterThan(1900)
    expect(first.chapters[1].startMs).toBeLessThan(2200)
    expect(second.chapters).toEqual([{ title: 'Kick Out', startMs: 0 }])
    const joined = durationFromFfmpeg(spawnSync(ffmpeg, ['-hide_banner', '-i', first.path]).stderr.toString()) ?? 0
    expect(joined).toBeGreaterThan(4800)
    expect(joined).toBeLessThan(5300)
    expect(progress.at(-1)).toBeGreaterThanOrEqual(0.95)
    expect([...progress].sort((a, b) => a - b)).toEqual(progress)
  }, 60_000)

  it('resumes from clips downloaded before an interruption', async () => {
    const { library, fetch, volumes } = setup()
    const staging = join(library, '.partial-1')
    const stop = new AbortController()
    // Stop as soon as the first clip is in.
    await expect(downloadInstructional({ volumes, folder: join(library, 'X'), staging, coverUrl: null, ffmpeg, fetch, signal: stop.signal, onProgress: () => { if (fetch.calls.length >= 1 && !stop.signal.aborted && existsSync(join(staging, '.clips', 'aaaaaaaa-1.mp4'))) stop.abort() } })).rejects.toThrow()
    expect(existsSync(join(staging, '.clips', 'aaaaaaaa-1.mp4'))).toBe(true)
    const before = fetch.calls.length
    await downloadInstructional({ volumes, folder: join(library, 'X'), staging, coverUrl: null, ffmpeg, fetch, signal: new AbortController().signal, onProgress: () => undefined })
    expect(fetch.calls.slice(before).map(call => call.url)).not.toContain('https://cdn.test/aaaaaaaa-1/play_720p.mp4')
    expect(readdirSync(join(library, 'X')).sort()).toEqual(['Volume 1.mp4', 'Volume 2.mp4'])
    expect(existsSync(staging)).toBe(false)
  }, 60_000)

  it('reports a changed video host as an integration problem', async () => {
    const { library, volumes } = setup()
    const broken = fetching(() => new Response('nope', { status: 500 }))
    const error = await failure(downloadInstructional({ volumes, folder: join(library, 'X'), staging: join(library, '.p'), coverUrl: null, ffmpeg, fetch: broken, signal: new AbortController().signal, onProgress: () => undefined }))
    expect(error.kind).toBe('integration')
    expect(existsSync(join(library, 'X'))).toBe(false)
  }, 60_000)

  it('names folders without clobbering existing ones', () => {
    const parent = tempDir()
    mkdirSync(join(parent, 'Guard Part 1'))
    expect(instructionalFolderName(parent, 'Guard: Part 1')).toBe(join(parent, 'Guard Part 1 (2)'))
    expect(instructionalFolderName(parent, 'a/b')).toBe(join(parent, 'a b'))
  })
})

describe('remembering products', () => {
  it('keeps links per product and forgets ones whose instructional was deleted', async () => {
    const { AppDatabase } = await import('../src/main/database')
    const db = new AppDatabase(join(tempDir(), 'library.sqlite'))
    const kept = db.createInstructional('Kept')
    const gone = db.createInstructional('Gone')
    db.saveFanaticsLink({ productId: '1', instructionalId: kept.id, title: 'Kept', status: 'imported', error: null })
    db.saveFanaticsLink({ productId: '2', instructionalId: gone.id, title: 'Gone', status: 'linked', error: null })
    db.saveFanaticsLink({ productId: '3', instructionalId: null, title: 'Failed', status: 'downloading', error: null })
    db.saveFanaticsLink({ productId: '3', instructionalId: null, title: 'Failed', status: 'failed', error: '{"kind":"download"}' })
    db.deleteInstructional(gone.id)
    expect(db.fanaticsLinks().map(row => [row.productId, row.status]).sort()).toEqual([['1', 'imported'], ['3', 'failed']])
    db.deleteFanaticsLink('3')
    expect(db.fanaticsLinks().map(row => row.productId)).toEqual(['1'])
  })
})
