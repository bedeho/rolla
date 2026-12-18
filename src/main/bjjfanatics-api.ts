// Reads a signed-in BJJ Fanatics account: its purchased instructionals, and for one of them the
// volumes, chapters and video files. None of this is a public API. It is what the members area
// at bjjfanatics.com/account uses (bjjfanatics-app-react…vercel.app/members-area.umd.js):
//
// - The account page, when signed in, renders `<bjjfanatics-members-area uid="…">`. The uid is a
//   signed token ("<number>*<email>*<hash>"). Signed out, /account redirects to /account/login.
// - https://vapi.bjjfanatics.com/api/v1 takes that token as the Authorization header (with no
//   "Bearer " prefix when it contains "@") plus `X-Auth-Source: shopify-account`:
//     GET  library/products        → { products: [{ id, title, image, … }] }
//     POST library/purchase-sync   → picks up recent purchases (the "Sync Purchases" button)
//     GET  library/products/<id>   → { product: { bunnyNetVideos, videoList, … } }, 403 if not owned
//   Errors look like { error: { code, message, requestId } }.
// - Each chapter is its own video on Bunny Stream, served without sign-in from
//   https://<pullZoneId>/<videoId>/play_720p.mp4 (and playlist.m3u8).
//
// Because BJJ Fanatics can change any of this without notice, every response is validated, and
// anything unexpected becomes an 'integration' failure that asks the user to report it.
// This module has no Electron imports: requests go through the `Fetch` it is given.
import { z } from 'zod'
import type { FanaticsFailure, FanaticsFailureKind } from '../shared/bjjfanatics'
import { decodeHtml } from './chapters'

export const STORE_ORIGIN = 'https://bjjfanatics.com'
export const ACCOUNT_URL = `${STORE_ORIGIN}/account`
export const LOGIN_URL = `${STORE_ORIGIN}/account/login?return_url=%2Faccount`
const API = 'https://vapi.bjjfanatics.com/api/v1'
const AUTH_SOURCE = 'shopify-account'
const REQUEST_TIMEOUT_MS = 30_000
export const ISSUES_URL = 'https://github.com/bedeho/rolla/issues/new'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** A failure with what a bug report needs. `detail` must never hold the token or email. */
export class FanaticsError extends Error {
  constructor(public kind: FanaticsFailureKind, message: string, public detail: Record<string, string | number | null> = {}) {
    super(message)
  }
}

const INTEGRATION_MESSAGE = 'The BJJ Fanatics integration is having temporary problems. It will be fixed soon. If this keeps happening, please send a bug report.'
const MESSAGES: Record<FanaticsFailureKind, string> = {
  'signed-out': 'Sign in to BJJ Fanatics to see your instructionals.',
  offline: 'Rolla can’t reach BJJ Fanatics. Check your internet connection and try again.',
  integration: INTEGRATION_MESSAGE,
  'not-owned': 'This instructional isn’t in your BJJ Fanatics library. If you just bought it, press Refresh.',
  'bad-link': 'That doesn’t look like a link to a BJJ Fanatics instructional. Copy the link of its product page, like bjjfanatics.com/products/…',
  unsupported: 'Rolla can’t download this instructional yet: BJJ Fanatics plays it with a video player Rolla doesn’t support. Please send a bug report so it can be added.',
  download: 'The download stopped.',
}

/** Hides emails and anything token-shaped, in case a server message echoes one back. */
export function scrub(text: string): string {
  return text.replace(/[^\s"'<>*]+@[^\s"'<>*]+\.[a-z]{2,}/gi, '<email>').replace(/\b\d{6,}\*[^\s"']*/g, '<token>')
}

/** Turns any error into what the panel shows, with a bug report that names no account. */
export function toFailure(error: unknown, context: { operation: string; appVersion: string; platform: string; now?: Date }): FanaticsFailure {
  const known = error instanceof FanaticsError ? error : null
  const kind: FanaticsFailureKind = known?.kind ?? 'integration'
  const message = known && (kind === 'download' || kind === 'bad-link') && known.message ? known.message : MESSAGES[kind]
  const detail = known ? known.detail : { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
  const lines = [
    `Operation: ${context.operation}`,
    `Problem: ${kind}${known?.message && known.message !== message ? ` (${known.message})` : ''}`,
    ...Object.entries(detail).filter(([, value]) => value !== null && value !== '').map(([key, value]) => `${key}: ${value}`),
    `Rolla ${context.appVersion} on ${context.platform}, ${(context.now ?? new Date()).toISOString()}`,
  ]
  return { kind, message, report: scrub(lines.join('\n')).slice(0, 3000) }
}

/** A GitHub "new issue" link pre-filled with a failure's report. */
export function bugReportUrl(report: string): string {
  const firstProblem = /^Problem: (.*)$/m.exec(report)?.[1] ?? 'problem'
  const body = [
    'What were you doing when this happened?',
    '',
    '',
    '---',
    'Details from Rolla (no account information is included):',
    '```',
    scrub(report).slice(0, 3000),
    '```',
  ].join('\n')
  return `${ISSUES_URL}?${new URLSearchParams({ title: `BJJ Fanatics integration: ${firstProblem.slice(0, 80)}`, body, labels: 'bjjfanatics' })}`
}

const NETWORK_DOWN = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_IO_SUSPENDED/
/** What a failed request (no HTTP answer at all) means. */
export function requestError(error: unknown, what: string): FanaticsError {
  const text = error instanceof Error ? `${error.name} ${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error)
  if (NETWORK_DOWN.test(text)) return new FanaticsError('offline', 'No connection', { request: what, error: text.slice(0, 200) })
  const timedOut = /TimeoutError|timed? ?out|ETIMEDOUT|ERR_TIMED_OUT/i.test(text)
  return new FanaticsError('integration', timedOut ? 'BJJ Fanatics did not answer in time' : 'Request failed', { request: what, error: text.slice(0, 200) })
}

/**
 * The sign-in token on the account page, or a 'signed-out' error when the page is the login form.
 * `finalUrl` is where the request ended up after redirects.
 */
export function tokenFromAccountPage(html: string, finalUrl: string): string {
  const path = new URL(finalUrl).pathname
  if (/^\/account\/login\b/.test(path) || /customer_login/.test(html) && !/<bjjfanatics-members-area\b/.test(html)) throw new FanaticsError('signed-out', 'Signed out')
  const element = /<bjjfanatics-members-area\b[^>]*>/i.exec(html)?.[0]
  if (!element) throw new FanaticsError('integration', 'The account page has no members area', { page: path })
  const uid = /\suid\s*=\s*"([^"]*)"/i.exec(element)?.[1] ?? /\suid\s*=\s*'([^']*)'/i.exec(element)?.[1]
  // An empty uid means the page rendered for a signed-out visitor.
  if (!uid?.trim()) throw new FanaticsError('signed-out', 'The account page has no sign-in token')
  return decodeHtml(uid.trim())
}

export const authorizationHeader = (token: string) => (token.includes('@') ? '' : 'Bearer ') + token

const ErrorBody = z.object({ error: z.object({ code: z.string().optional(), message: z.string().optional(), requestId: z.string().optional() }) })

/** One request to the library API, checked against `schema`. */
export async function apiRequest<T>(fetch: Fetch, token: string, method: 'GET' | 'POST', path: string, schema: z.ZodType<T>): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API}/${path}`, {
      method,
      headers: { Authorization: authorizationHeader(token), 'X-Auth-Source': AUTH_SOURCE, Accept: 'application/json', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
      ...(method === 'POST' ? { body: '{}' } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw requestError(error, `${method} ${path}`)
  }
  const text = await response.text().catch(() => '')
  let body: unknown = null
  try { body = text ? JSON.parse(text) : null } catch { /* reported below */ }
  if (!response.ok) {
    const error = ErrorBody.safeParse(body).data?.error
    const detail = { request: `${method} ${path}`, status: response.status, code: error?.code ?? null, serverMessage: error?.message ?? null, requestId: error?.requestId ?? response.headers.get('x-request-id') }
    if (response.status === 401) throw new FanaticsError('signed-out', 'Sign-in rejected', detail)
    if (response.status === 403 && /forbidden|access/i.test(`${error?.code} ${error?.message}`)) throw new FanaticsError('not-owned', 'Not in library', detail)
    throw new FanaticsError('integration', `HTTP ${response.status}`, detail)
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')
    throw new FanaticsError('integration', body === null ? 'Answer was not JSON' : 'Unexpected answer', { request: `${method} ${path}`, status: response.status, issues: body === null ? text.slice(0, 120) : issues })
  }
  return parsed.data
}

const Id = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform(String)
const LibraryProduct = z.object({ id: Id, title: z.string().min(1), image: z.string().nullish(), vendor: z.string().nullish() })
export const LibraryResponse = z.object({ products: z.array(LibraryProduct) })
export type LibraryProduct = z.infer<typeof LibraryProduct>
export const SyncResponse = z.object({}).passthrough()

// Hosts and ids end up in URLs and file names: accept only plain ones.
const Host = z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i)
const VideoId = z.string().regex(/^[a-z0-9-]{8,64}$/i)
const LibraryRef = z.union([z.string(), z.number()]).transform(String)
const BunnyVideo = z.object({ id: VideoId, title: z.string(), chapter: z.number().nullish(), collectionId: z.string().nullish(), time: z.string().nullish(), pullZoneId: Host.nullish() })
const BunnyVideos = z.object({
  pullZoneId: Host.nullish(),
  bundlePullZonesIds: z.array(Host).nullish(),
  bundleLibrariesIds: z.array(LibraryRef).nullish(),
  collections: z.array(z.object({ id: z.string(), name: z.string().nullish(), libraryId: LibraryRef.nullish() })).nullish(),
  videos: z.array(BunnyVideo).nullish(),
})
const VideoList = z.object({ volumes: z.array(z.object({ title: z.string().nullish(), vendorData: z.object({ bunnyLibraryId: z.string().nullish() }).nullish(), videos: z.array(z.object({ id: z.string(), title: z.string(), duration: z.number().nullish() })) })) })
export const ProductResponse = z.object({
  product: z.object({
    id: Id,
    title: z.string(),
    image: z.string().nullish(),
    bunnyNetVideos: BunnyVideos.nullish(),
    cincopaVideos: z.unknown().optional(),
    videoList: VideoList.nullish(),
  }),
})
export type ProductDetail = z.infer<typeof ProductResponse>['product']

export interface PlannedClip { id: string; title: string; host: string; durationMs: number | null }
export interface PlannedVolume { label: string; clips: PlannedClip[] }

/** "00:09:45" or "9:45" → milliseconds. */
export function clockMs(text: string | null | undefined): number | null {
  if (!text || !/^\d{1,3}(:\d{1,2}){1,2}$/.test(text.trim())) return null
  return text.trim().split(':').map(Number).reduce((total, part) => total * 60 + part, 0) * 1000
}

/**
 * The product's volumes in the order the members area plays them, each a list of chapter
 * clips with the host that serves them. Throws 'unsupported' for products on another video
 * host, and 'integration' when the answer does not add up.
 */
export function planVolumes(product: ProductDetail): PlannedVolume[] {
  const bunny = product.bunnyNetVideos
  const videos = bunny?.videos ?? []
  if (!videos.length) {
    if (product.cincopaVideos) throw new FanaticsError('unsupported', 'Cincopa product', { productId: product.id })
    throw new FanaticsError('integration', 'The product lists no videos', { productId: product.id })
  }
  const collections = bunny?.collections ?? []
  // The members area's own rule for which host serves a video.
  const hostFor = (video: z.infer<typeof BunnyVideo>): string | null => {
    if (video.pullZoneId) return video.pullZoneId
    const libraryId = collections.find(collection => collection.id === video.collectionId)?.libraryId
    const index = libraryId != null && bunny?.bundleLibrariesIds ? bunny.bundleLibrariesIds.indexOf(libraryId) : -1
    if (index >= 0 && bunny?.bundlePullZonesIds?.[index]) return bunny.bundlePullZonesIds[index]
    return bunny?.pullZoneId ?? bunny?.bundlePullZonesIds?.[0] ?? null
  }
  const byId = new Map(videos.map(video => [video.id, video]))
  const clip = (id: string, title: string, durationSeconds: number | null | undefined): PlannedClip => {
    const video = byId.get(id)
    if (!video) throw new FanaticsError('integration', 'A volume lists a video the product does not have', { productId: product.id })
    const host = hostFor(video)
    if (!host) throw new FanaticsError('integration', 'No video host for a chapter', { productId: product.id })
    return { id, title: (title || video.title).trim() || 'Untitled chapter', host, durationMs: durationSeconds ? Math.round(durationSeconds * 1000) : clockMs(video.time) }
  }
  const listed = product.videoList?.volumes.filter(volume => volume.videos.length) ?? []
  const volumes: PlannedVolume[] = listed.length
    ? listed.map((volume, index) => ({ label: `Volume ${index + 1}`, clips: volume.videos.map(video => clip(video.id, video.title, video.duration)) }))
    : // No volume list: group the clips by collection, in chapter order.
      [...new Set([...collections.map(collection => collection.id), ...videos.map(video => video.collectionId ?? '')])]
        .map(collectionId => videos.filter(video => (video.collectionId ?? '') === collectionId).sort((a, b) => (a.chapter ?? 0) - (b.chapter ?? 0)))
        .filter(group => group.length)
        .map((group, index) => ({ label: `Volume ${index + 1}`, clips: group.map(video => clip(video.id, video.title, null)) }))
  if (!volumes.length) throw new FanaticsError('integration', 'The product has no volumes', { productId: product.id })
  return volumes
}

export const clipMp4Url = (clip: PlannedClip) => `https://${clip.host}/${clip.id}/play_720p.mp4`
export const clipPlaylistUrl = (clip: PlannedClip) => `https://${clip.host}/${clip.id}/playlist.m3u8`

/** Shopify's handle for a title: "Modern 50/50 Fundamentals: Guard" → "modern-50-50-fundamentals-guard". */
export function handleize(title: string): string {
  return title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** What a pasted link names: a product handle or id, or null if it is not a BJJ Fanatics product link. */
export function parseProductLink(text: string): { handle: string } | { id: string } | null {
  const value = text.trim()
  if (/^\d{6,}$/.test(value)) return { id: value }
  let url: URL
  try { url = new URL(/^[a-z]+:\/\//i.test(value) ? value : `https://${value}`) } catch { return null }
  if (!/^(www\.)?bjjfanatics\.com$/i.test(url.hostname)) return null
  const handle = /\/products\/([a-z0-9][a-z0-9-]*)/i.exec(url.pathname)?.[1]
  return handle ? { handle: handle.toLowerCase() } : null
}

export const ProductJs = z.object({ id: Id, handle: z.string(), title: z.string() })
