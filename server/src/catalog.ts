// The store catalogue, for the app to download between releases. We compile it on our own machine
// (`npm run catalog -- --publish` in the app's repository) and upload it here; the server only
// stores and serves the file, and never reads a store itself.
//
//   GET /catalog/v<format>                         what the latest catalogue of that format is: cheap
//   GET /catalog/v<format>/store-catalog.sqlite    the file
//   PUT /catalog/v<format>/store-catalog.sqlite    upload a newer one (needs CATALOG_PUBLISH_TOKEN)
//
// Each file format has its own address, so an older app keeps getting the last file it can read.
// Nothing here needs a session: the catalogue is public store data.
import { HttpError, sha256 } from './db'

/** What the server keeps about a stored file. R2 gives this for an object. */
export interface CatalogObjectInfo { size: number; httpEtag: string; customMetadata?: Record<string, string> }
export interface CatalogObject extends CatalogObjectInfo { body: ReadableStream }

/** The part of Cloudflare R2's bucket interface the server uses. Tests keep files in memory. */
export interface CatalogBucket {
  head(key: string): Promise<CatalogObjectInfo | null>
  get(key: string): Promise<CatalogObject | null>
  put(key: string, value: ArrayBuffer, options: { httpMetadata: { contentType: string }; customMetadata: Record<string, string> }): Promise<unknown>
}

export interface CatalogDeps {
  bucket: CatalogBucket
  /** Lets `npm run catalog -- --publish` upload. Without it, uploads are refused. */
  publishToken?: string
}

/** What GET /catalog/v<format> answers. */
export interface CatalogManifest {
  format: number
  compiledAt: string
  bytes: number
  sha256: string
  /** Products per store. */
  stores: Record<string, number>
  /** Where the file is, on this server. */
  download: string
}

/** Workers take request bodies up to 100 MB; the catalogue is about a tenth of that. */
const MAX_BYTES = 95 * 1024 * 1024
const SQLITE_HEADER = 'SQLite format 3\0'
const FILE = 'store-catalog.sqlite'

const objectKey = (format: number) => `catalog/v${format}/${FILE}`
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

function manifestOf(format: number, object: CatalogObjectInfo): CatalogManifest | null {
  const meta = object.customMetadata ?? {}
  if (!meta.compiledAt || !meta.sha256) return null
  let stores: Record<string, number> = {}
  try { stores = JSON.parse(meta.stores ?? '{}') as Record<string, number> } catch { /* Left empty. */ }
  return { format, compiledAt: meta.compiledAt, bytes: object.size, sha256: meta.sha256, stores, download: `/catalog/v${format}/${FILE}` }
}

/** Compares two secrets without leaking, through timing, how much of them matches. */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)])
  let difference = 0
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

/** Answers anything under /catalog/. */
export async function catalogRoute(request: Request, catalog: CatalogDeps | undefined): Promise<Response> {
  const match = /^\/catalog\/v(\d{1,4})(\/store-catalog\.sqlite)?$/.exec(new URL(request.url).pathname)
  if (!match) throw new HttpError(404, 'not_found', 'There is nothing at this address.')
  if (!catalog) throw new HttpError(503, 'catalog_off', 'This server does not offer the store catalogue.')
  const format = Number(match[1])
  const file = Boolean(match[2])

  if (request.method === 'PUT' && file) return publish(request, catalog, format)
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed', 'That method is not used here.')

  if (!file) {
    const object = await catalog.bucket.head(objectKey(format))
    const manifest = object && manifestOf(format, object)
    if (!object || !manifest) throw new HttpError(404, 'no_catalog', `There is no store catalogue of format ${format}.`)
    const headers = { ETag: object.httpEtag, 'Cache-Control': 'no-cache' }
    if (request.headers.get('If-None-Match') === object.httpEtag) return new Response(null, { status: 304, headers })
    return json(manifest, 200, headers)
  }

  const object = await catalog.bucket.get(objectKey(format))
  if (!object) throw new HttpError(404, 'no_catalog', `There is no store catalogue of format ${format}.`)
  return new Response(request.method === 'HEAD' ? null : object.body, {
    headers: { 'Content-Type': 'application/vnd.sqlite3', 'Content-Length': String(object.size), ETag: object.httpEtag, 'Cache-Control': 'no-cache' }
  })
}

async function publish(request: Request, catalog: CatalogDeps, format: number): Promise<Response> {
  const token = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!catalog.publishToken || !token || !(await sameSecret(token, catalog.publishToken))) throw new HttpError(401, 'unauthorized', 'Publishing the catalogue needs the publish token.')

  const compiledAt = request.headers.get('X-Catalog-Compiled-At') ?? ''
  if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(compiledAt) || Number.isNaN(Date.parse(compiledAt))) throw new HttpError(400, 'invalid_request_error', 'X-Catalog-Compiled-At must be the time the catalogue was compiled, in ISO 8601 UTC.')
  let stores = '{}'
  try { stores = JSON.stringify(JSON.parse(request.headers.get('X-Catalog-Stores') ?? '{}')) } catch { throw new HttpError(400, 'invalid_request_error', 'X-Catalog-Stores must be JSON.') }

  const declared = Number(request.headers.get('Content-Length'))
  if (declared > MAX_BYTES) throw new HttpError(413, 'too_large', 'The catalogue is larger than the server accepts.')
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > MAX_BYTES) throw new HttpError(413, 'too_large', 'The catalogue is larger than the server accepts.')
  if (new TextDecoder().decode(bytes.slice(0, SQLITE_HEADER.length)) !== SQLITE_HEADER) throw new HttpError(400, 'invalid_request_error', 'That is not a SQLite file.')

  // An older catalogue would replace a newer one by mistake, for example from a stale checkout.
  const current = await catalog.bucket.head(objectKey(format))
  const currentAt = current?.customMetadata?.compiledAt
  if (currentAt && Date.parse(currentAt) >= Date.parse(compiledAt) && request.headers.get('X-Catalog-Replace') !== 'yes') {
    throw new HttpError(409, 'not_newer', `The server already has a catalogue compiled at ${currentAt}. Send X-Catalog-Replace: yes to replace it anyway.`)
  }

  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('')
  await catalog.bucket.put(objectKey(format), bytes, { httpMetadata: { contentType: 'application/vnd.sqlite3' }, customMetadata: { compiledAt, sha256: digest, stores } })
  const stored = await catalog.bucket.head(objectKey(format))
  return json(stored && manifestOf(format, stored), 201)
}
