import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handle } from '../server/src/app'
import { publishCatalog, publishTarget } from '../src/main/store-catalog-publish'
import { CatalogUpdater, downloadName, newestCatalog, readCatalogMeta, removeOtherDownloads } from '../src/main/store-catalog-update'
import { testServer } from './server/harness'
import { memoryBucket } from './server/memory-bucket'

const roots: string[] = []
afterEach(() => { roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })) })
const tempDir = () => { const root = mkdtempSync(join(tmpdir(), 'rolla-catalog-update-')); roots.push(root); return root }

/** A catalogue file with the meta table the app reads, and a product so it is not empty. */
function catalogFile(file: string, compiledAt: string, format = 1): string {
  mkdirSync(join(file, '..'), { recursive: true })
  const db = new Database(file)
  db.exec('CREATE TABLE products (key TEXT PRIMARY KEY, title TEXT); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  db.prepare('INSERT INTO products VALUES (?, ?)').run('bjjfanatics:1', `Compiled ${compiledAt}`)
  const meta = db.prepare('INSERT INTO meta VALUES (?, ?)')
  meta.run('format', String(format)); meta.run('compiled_at', compiledAt); meta.run('stores', '{"bjjfanatics":1}')
  db.pragma('journal_mode = DELETE')
  db.close()
  return file
}

/** The Rolla server with catalogue storage, reached through fetch the way the app and the script reach it. */
function server() {
  const { bucket } = memoryBucket()
  const instance = testServer({ catalog: { bucket, publishToken: 'publish-secret' } })
  const requests: string[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => { requests.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`); return handle(new Request(url, init), instance.deps) })
  return { fetch, requests, publish: (file: string, replace = false) => publishCatalog(file, { url: 'https://rolla.test/', token: 'publish-secret', replace, fetch }) }
}

function updater(dir: string, fetch: (url: string, init: RequestInit) => Promise<Response>, current: string | null = '2026-12-01T00:00:00.000Z') {
  const updates: string[] = []
  const instance = new CatalogUpdater({ url: 'https://rolla.test', dir, format: 1, current: () => current, onUpdate: file => { updates.push(file); current = readCatalogMeta(file)!.compiledAt }, fetch })
  return { instance, updates }
}

describe('choosing the catalogue to open', () => {
  it('opens whichever shipped or downloaded copy of this format was compiled last', () => {
    const root = tempDir()
    const downloads = join(root, 'downloads')
    const bundled = catalogFile(join(root, 'bundled.sqlite'), '2026-12-10T00:00:00.000Z')
    expect(newestCatalog(bundled, downloads, 1)).toBe(bundled)
    catalogFile(join(downloads, downloadName('2026-12-05T00:00:00.000Z')), '2026-12-05T00:00:00.000Z')
    expect(newestCatalog(bundled, downloads, 1)).toBe(bundled)
    const newer = catalogFile(join(downloads, downloadName('2026-12-15T00:00:00.000Z')), '2026-12-15T00:00:00.000Z')
    expect(newestCatalog(bundled, downloads, 1)).toBe(newer)
    // A newer file of another format, and a damaged one, are passed over.
    catalogFile(join(downloads, downloadName('2026-12-20T00:00:00.000Z')), '2026-12-20T00:00:00.000Z', 2)
    writeFileSync(join(downloads, downloadName('2026-12-21T00:00:00.000Z')), 'not a database')
    expect(newestCatalog(bundled, downloads, 1)).toBe(newer)
    // An app update that ships a newer catalogue than the downloads uses its own.
    rmSync(bundled)
    expect(newestCatalog(catalogFile(bundled, '2026-12-30T00:00:00.000Z'), downloads, 1)).toBe(bundled)
    removeOtherDownloads(downloads, newer)
    expect(readdirSync(downloads)).toEqual([downloadName('2026-12-15T00:00:00.000Z')])
  })
  it('returns the shipped path when nothing is usable, so the catalogue reports it missing', () => {
    const root = tempDir()
    expect(newestCatalog(join(root, 'missing.sqlite'), join(root, 'downloads'), 1)).toBe(join(root, 'missing.sqlite'))
  })
})

describe('getting a newer catalogue from the Rolla server', () => {
  it('downloads a newer catalogue the publish script uploaded, then only asks whether it changed', async () => {
    const root = tempDir()
    const rolla = server()
    const published = await rolla.publish(catalogFile(join(root, 'compiled.sqlite'), '2026-12-18T10:00:00.000Z'))
    expect(published).toMatchObject({ format: 1, compiledAt: '2026-12-18T10:00:00.000Z', stores: { bjjfanatics: 1 } })

    const dir = join(root, 'catalog')
    const { instance, updates } = updater(dir, rolla.fetch)
    expect(await instance.check()).toBe('updated')
    expect(updates).toEqual([join(dir, 'store-catalog-20261218T100000Z.sqlite')])
    expect(readCatalogMeta(updates[0])).toMatchObject({ format: 1, compiledAt: '2026-12-18T10:00:00.000Z' })
    expect(readdirSync(dir)).toEqual(['store-catalog-20261218T100000Z.sqlite'])

    expect(await instance.check()).toBe('current')
    expect(rolla.requests).toEqual(['PUT /catalog/v1/store-catalog.sqlite', 'GET /catalog/v1', 'GET /catalog/v1/store-catalog.sqlite', 'GET /catalog/v1'])
    // The second check sent the ETag and the server answered 304, with no body.
    expect((await rolla.fetch.mock.results.at(-1)!.value as Response).status).toBe(304)

    // A later catalogue replaces the first; the old file is deleted once the new one is in use.
    await rolla.publish(catalogFile(join(root, 'compiled-2.sqlite'), '2026-12-25T10:00:00.000Z'))
    expect(await instance.check()).toBe('updated')
    expect(readdirSync(dir)).toEqual(['store-catalog-20261225T100000Z.sqlite'])
  })

  it('leaves a catalogue that is as new as the one in use, or of another format', async () => {
    const root = tempDir()
    const rolla = server()
    await rolla.publish(catalogFile(join(root, 'compiled.sqlite'), '2026-12-18T10:00:00.000Z'))
    const same = updater(join(root, 'a'), rolla.fetch, '2026-12-18T10:00:00.000Z')
    expect(await same.instance.check()).toBe('current')
    await rolla.publish(catalogFile(join(root, 'v2.sqlite'), '2026-12-30T10:00:00.000Z', 2))
    expect(await same.instance.check()).toBe('current')
    expect(same.updates).toEqual([])
    expect(rolla.requests.filter(request => request.endsWith('.sqlite') && request.startsWith('GET'))).toEqual([])
  })

  it('throws away a download that is not the file the server described', async () => {
    const root = tempDir()
    const rolla = server()
    await rolla.publish(catalogFile(join(root, 'compiled.sqlite'), '2026-12-18T10:00:00.000Z'))
    const damaging = async (url: string, init: RequestInit) => {
      const response = await rolla.fetch(url, init)
      if (!url.endsWith('.sqlite')) return response
      const bytes = new Uint8Array(await response.arrayBuffer()); bytes[200] ^= 0xff
      return new Response(bytes, { status: 200 })
    }
    const dir = join(root, 'catalog')
    const { instance, updates } = updater(dir, damaging)
    await expect(instance.check()).rejects.toThrow(/not the one the server described/)
    expect(updates).toEqual([])
    expect(readdirSync(dir)).toEqual([])
  })

  it('does nothing without a server, or when it has no catalogue', async () => {
    const root = tempDir()
    expect(await new CatalogUpdater({ url: null, dir: root, format: 1, current: () => null, onUpdate: () => undefined }).check()).toBe('off')
    expect(await updater(root, server().fetch).instance.check()).toBe('none')
    expect(await updater(root, async () => handle(new Request('https://rolla.test/catalog/v1'), testServer().deps)).instance.check()).toBe('none')
  })
})

describe('publishing a catalogue', () => {
  it('passes on why the server refused it', async () => {
    const root = tempDir()
    const file = catalogFile(join(root, 'compiled.sqlite'), '2026-12-18T10:00:00.000Z')
    const rolla = server()
    await expect(publishCatalog(file, { url: 'https://rolla.test', token: 'wrong', fetch: rolla.fetch })).rejects.toThrow(/publish token/)
    await rolla.publish(file)
    await expect(rolla.publish(file)).rejects.toThrow(/already has a catalogue/)
    await expect(rolla.publish(file, true)).resolves.toMatchObject({ compiledAt: '2026-12-18T10:00:00.000Z' })
    await expect(publishCatalog(join(root, 'missing.sqlite'), { url: 'https://rolla.test', token: 'x', fetch: rolla.fetch })).rejects.toThrow(/not a compiled store catalogue/)
  })
  it('reads the server and token from the environment', () => {
    expect(() => publishTarget({})).toThrow(/ROLLA_CATALOG_TOKEN/)
    expect(publishTarget({ ROLLA_CREDITS_URL: 'https://rolla.example', ROLLA_CATALOG_TOKEN: 't' })).toEqual({ url: 'https://rolla.example', token: 't' })
  })
})
