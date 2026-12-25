import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
// The pieces of electron-builder and electron-updater that make and apply a partial update.
import { buildBlockMap } from 'app-builder-lib/out/targets/blockmap/blockmap'
import { NodeHttpExecutor } from 'builder-util/out/nodeHttpExecutor'
import { CancellationToken } from 'builder-util-runtime'
import { GenericDifferentialDownloader } from 'electron-updater/out/differentialDownloader/GenericDifferentialDownloader'
import { serveUpdates } from '../scripts/lib/update-feed.mjs'
import { removeTemp } from './helpers/temp'

const temps: string[] = []
const servers: { close(): void }[] = []
afterEach(() => { for (const server of servers.splice(0)) server.close(); for (const dir of temps.splice(0)) removeTemp(dir) })

async function blockMap(file: string) {
  await buildBlockMap(file, 'gzip', `${file}.blockmap`)
  return JSON.parse(gunzipSync(readFileSync(`${file}.blockmap`)).toString())
}

describe('the update test server', () => {
  let release: string
  let changed: Buffer
  let oldMap: Awaited<ReturnType<typeof blockMap>>
  let newMap: typeof oldMap
  // Mapping the blocks takes nearly all the time, by the size of the files, and seconds on a busy
  // Intel Mac. So they are small, and mapped once.
  beforeAll(async () => {
    release = mkdtempSync(join(tmpdir(), 'rolla-update-feed-'))
    // A new version that differs from the old one in two places, one of them a length change.
    const old = randomBytes(2 << 20)
    changed = Buffer.concat([old.subarray(0, 512 << 10), randomBytes(50_000), old.subarray((512 << 10) + 50_000, 1536 << 10), randomBytes(20_000), old.subarray(1536 << 10)])
    writeFileSync(join(release, 'old.bin'), old); writeFileSync(join(release, 'new.bin'), changed)
    oldMap = await blockMap(join(release, 'old.bin'))
    newMap = await blockMap(join(release, 'new.bin'))
  })
  afterAll(() => removeTemp(release))

  for (const multipleRanges of [true, false]) {
    it(`lets electron-updater download only what changed (${multipleRanges ? 'several ranges a request' : 'one range a request'})`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'rolla-update-feed-')); temps.push(dir)
      const { server, served } = serveUpdates(release); servers.push(server)
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
      const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/new.bin`)
      const silent = { info() {}, warn() {}, error() {}, debug() {} }
      const downloader = new GenericDifferentialDownloader({ url: 'new.bin', size: changed.length, sha512: createHash('sha512').update(changed).digest('base64') } as never, new NodeHttpExecutor(), {
        newUrl: url, oldFile: join(release, 'old.bin'), newFile: join(dir, 'downloaded.bin'), logger: silent, isUseMultipleRangeRequest: multipleRanges, requestHeaders: {}, cancellationToken: new CancellationToken(),
      } as never)
      await downloader.download(oldMap, newMap)

      expect(readFileSync(join(dir, 'downloaded.bin')).equals(changed)).toBe(true)
      expect(served.get('new.bin')).toBeLessThan(changed.length / 4)
    })
  }

  it("serves the installed version's block map from a folder of its own, as the Windows updater asks for it", async () => {
    const [feed, previous] = ['feed', 'previous'].map(name => { const dir = mkdtempSync(join(tmpdir(), `rolla-update-${name}-`)); temps.push(dir); return dir })
    writeFileSync(join(feed, 'latest.yml'), 'new'); writeFileSync(join(previous, 'latest.yml'), 'old'); writeFileSync(join(previous, 'Rolla-1.0.0.exe.blockmap'), 'map')
    const { server } = serveUpdates(feed, previous); servers.push(server)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const text = (name: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${name}`).then(response => response.text())
    expect(await text('latest.yml')).toBe('new')
    expect(await text('Rolla-1.0.0.exe.blockmap')).toBe('map')
  })

  it('serves whole files and refuses paths outside its folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rolla-update-feed-')); temps.push(dir)
    writeFileSync(join(dir, 'latest.yml'), 'version: 9.9.9\n')
    const { server, served } = serveUpdates(dir); servers.push(server)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    expect(await fetch(`${base}/latest.yml?noCache=1`).then(response => response.text())).toBe('version: 9.9.9\n')
    expect(served.get('latest.yml')).toBe(15)
    expect((await fetch(`${base}/..%2Fsecret`)).status).toBe(404)
    expect((await fetch(`${base}/missing.yml`)).status).toBe(404)
  })
})
