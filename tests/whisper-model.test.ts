import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WHISPER as SETUP_MODEL } from '../scripts/lib/common.mjs'
import { WHISPER_MODEL, WhisperModelDownload } from '../src/main/whisper-model'
import type { SpeechModelStatus } from '../src/shared/types'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
const folder = () => { const dir = mkdtempSync(join(tmpdir(), 'speech-model-')); temporary.push(dir); return dir }
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })

const content = Buffer.from('a small stand-in for the 466 MB model '.repeat(200))
const model = { url: 'https://example.test/model.bin', sha256: createHash('sha256').update(content).digest('hex'), bytes: content.length }

/** A server that sends `body`, honouring Range requests unless told not to. */
function server(body: Buffer, { ranges = true, failAfter }: { ranges?: boolean; failAfter?: number } = {}) {
  const requests: Array<string | undefined> = []
  const fetch = async (_url: string, init?: { headers?: Record<string, string> }) => {
    const range = init?.headers?.Range; requests.push(range)
    const start = ranges && range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0
    const slice = body.subarray(start)
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (failAfter === undefined) { controller.enqueue(slice); controller.close(); return }
        if (pulls++ === 0) controller.enqueue(slice.subarray(0, failAfter)); else controller.error(new Error('connection reset'))
      }
    })
    return new Response(stream, { status: start ? 206 : 200 })
  }
  return { fetch, requests }
}

describe('WhisperModelDownload', () => {
  it('pins the same model as `npm run setup`', () => {
    expect(WHISPER_MODEL).toEqual({ url: SETUP_MODEL.modelUrl, sha256: SETUP_MODEL.modelSha256, bytes: SETUP_MODEL.modelBytes })
  })

  it('downloads, verifies and moves the model into place, reporting progress', async () => {
    const dir = folder(); const statuses: SpeechModelStatus[] = []
    const download = new WhisperModelDownload({ dir, model, fetch: server(content).fetch, onStatus: status => statuses.push(status) })
    expect(download.status().state).toBe('missing')
    expect(await download.ensure()).toBe(true)
    expect(readFileSync(join(dir, 'ggml-small.bin'))).toEqual(content)
    expect(existsSync(join(dir, 'ggml-small.bin.part'))).toBe(false)
    expect(statuses[0]).toEqual({ state: 'downloading', received: 0, total: content.length })
    expect(statuses.at(-1)).toEqual({ state: 'ready', received: content.length, total: content.length })
    expect(new WhisperModelDownload({ dir, model }).status().state).toBe('ready')
  })

  it('resumes an interrupted download where it stopped', async () => {
    const dir = folder()
    const first = new WhisperModelDownload({ dir, model, fetch: server(content, { failAfter: 1000 }).fetch, retryMs: 60_000 })
    expect(await first.ensure()).toBe(false)
    first.stop()
    expect(first.status()).toMatchObject({ state: 'failed', received: 1000 })
    const { fetch, requests } = server(content)
    expect(await new WhisperModelDownload({ dir, model, fetch }).ensure()).toBe(true)
    expect(requests).toEqual(['bytes=1000-'])
    expect(readFileSync(join(dir, 'ggml-small.bin'))).toEqual(content)
  })

  it('starts over when the server ignores the range', async () => {
    const dir = folder()
    writeFileSync(join(dir, 'ggml-small.bin.part'), content.subarray(0, 500))
    const { fetch, requests } = server(content, { ranges: false })
    expect(await new WhisperModelDownload({ dir, model, fetch }).ensure()).toBe(true)
    expect(requests).toEqual(['bytes=500-', undefined])
    expect(readFileSync(join(dir, 'ggml-small.bin'))).toEqual(content)
  })

  it('discards a download that does not match the checksum', async () => {
    const dir = folder()
    const corrupt = Buffer.from(content); corrupt[10] ^= 1
    const download = new WhisperModelDownload({ dir, model, fetch: server(corrupt).fetch })
    expect(await download.ensure()).toBe(false)
    download.stop()
    expect(download.status()).toMatchObject({ state: 'failed', error: expect.stringMatching(/checksum/) })
    expect(existsSync(join(dir, 'ggml-small.bin'))).toBe(false)
    expect(existsSync(join(dir, 'ggml-small.bin.part'))).toBe(false)
  })

  it('downloads once when asked twice', async () => {
    const dir = folder(); const { fetch, requests } = server(content)
    const download = new WhisperModelDownload({ dir, model, fetch })
    expect(await Promise.all([download.ensure(), download.ensure()])).toEqual([true, true])
    expect(requests).toHaveLength(1)
  })
})
