import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { handle } from '../../server/src/app'
import { testServer } from './harness'
import { memoryBucket } from './memory-bucket'

/** Bytes that start like a SQLite file: the server checks no more than that. */
const sqliteBytes = (text: string) => new TextEncoder().encode(`SQLite format 3\0${text}`)

function catalogServer(publishToken: string | null = 'publish-secret') {
  const { bucket, objects } = memoryBucket()
  const server = testServer({ catalog: { bucket, publishToken: publishToken ?? undefined } })
  const put = (body: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}, path = '/catalog/v1/store-catalog.sqlite') => handle(new Request(`https://rolla.test${path}`, {
    method: 'PUT', body,
    headers: { Authorization: 'Bearer publish-secret', 'X-Catalog-Compiled-At': '2026-12-18T10:00:00.000Z', 'X-Catalog-Stores': '{"bjjfanatics":3200}', ...headers }
  }), server.deps)
  return { ...server, objects, put }
}

describe('the store catalogue route', () => {
  it('says there is none until one is uploaded, and none at all without storage', async () => {
    expect((await testServer().call('GET', '/catalog/v1')).status).toBe(503)
    const server = catalogServer()
    const response = await server.call('GET', '/catalog/v1')
    expect(response.status).toBe(404)
    expect((await response.json() as { error: { code: string } }).error.code).toBe('no_catalog')
    expect((await server.call('GET', '/catalog/v1/store-catalog.sqlite')).status).toBe(404)
    expect((await server.call('GET', '/catalog/latest')).status).toBe(404)
  })

  it('serves an uploaded catalogue with a manifest the app can check cheaply', async () => {
    const server = catalogServer()
    const bytes = sqliteBytes('the catalogue')
    const uploaded = await server.put(bytes)
    expect(uploaded.status).toBe(201)
    const manifest = {
      format: 1, compiledAt: '2026-12-18T10:00:00.000Z', bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'),
      stores: { bjjfanatics: 3200 }, download: '/catalog/v1/store-catalog.sqlite'
    }
    expect(await uploaded.json()).toEqual(manifest)

    const first = await server.call('GET', '/catalog/v1')
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual(manifest)
    const etag = first.headers.get('ETag')!
    expect(etag).toBeTruthy()
    const again = await server.call('GET', '/catalog/v1', { headers: { 'If-None-Match': etag } })
    expect(again.status).toBe(304)

    const file = await server.call('GET', '/catalog/v1/store-catalog.sqlite')
    expect(file.headers.get('Content-Length')).toBe(String(bytes.byteLength))
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes)
    // Each format has its own address: an app that reads format 2 is not sent this one.
    expect((await server.call('GET', '/catalog/v2')).status).toBe(404)
  })

  it('needs the publish token to upload', async () => {
    const server = catalogServer()
    expect((await server.put(sqliteBytes('x'), { Authorization: '' })).status).toBe(401)
    expect((await server.put(sqliteBytes('x'), { Authorization: 'Bearer wrong' })).status).toBe(401)
    expect((await catalogServer(null).put(sqliteBytes('x'))).status).toBe(401)
    expect(server.objects.size).toBe(0)
  })

  it('refuses what is not a catalogue, and an older one unless told to replace', async () => {
    const server = catalogServer()
    expect((await server.put(new TextEncoder().encode('not sqlite'))).status).toBe(400)
    expect((await server.put(sqliteBytes('x'), { 'X-Catalog-Compiled-At': 'yesterday' })).status).toBe(400)
    expect((await server.put(sqliteBytes('new'))).status).toBe(201)
    const older = await server.put(sqliteBytes('old'), { 'X-Catalog-Compiled-At': '2026-12-01T10:00:00.000Z' })
    expect(older.status).toBe(409)
    expect((await older.json() as { error: { code: string } }).error.code).toBe('not_newer')
    expect((await server.put(sqliteBytes('old'), { 'X-Catalog-Compiled-At': '2026-12-01T10:00:00.000Z', 'X-Catalog-Replace': 'yes' })).status).toBe(201)
    expect((await (await server.call('GET', '/catalog/v1')).json() as { compiledAt: string }).compiledAt).toBe('2026-12-01T10:00:00.000Z')
    expect((await server.call('DELETE', '/catalog/v1/store-catalog.sqlite')).status).toBe(405)
  })
})
