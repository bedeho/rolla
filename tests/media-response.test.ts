import { execFileSync } from 'node:child_process'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { mediaResponse } from '../src/main/media-response'

it('streams a large original, supports seeking to its tail and rejects invalid ranges', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rolla-source-'))
  try {
    const path = join(dir, 'lesson.mp4')
    const size = 3 * 1024 ** 3
    // NTFS fills a file with zeros up to the first byte written, which for 3 GB takes longer than
    // the test may, unless the file is marked sparse first.
    if (process.platform === 'win32') { await writeFile(path, ''); try { execFileSync('fsutil', ['sparse', 'setflag', path]) } catch { /* the file is filled with zeros instead, slowly */ } }
    const file = await open(path, process.platform === 'win32' ? 'r+' : 'w')
    try { await file.write(Buffer.from('tail'), 0, 4, size - 4) } finally { await file.close() }

    for (const range of [null, 'bytes=0-']) {
      const response = await mediaResponse(path, range)
      expect(response.status).toBe(range ? 206 : 200)
      expect(response.headers.get('Content-Length')).toBe(String(size))
      const reader = response.body!.getReader()
      const chunk = await reader.read()
      expect(chunk.value!.byteLength).toBeLessThanOrEqual(64 * 1024)
      await reader.cancel()
    }
    const tail = await mediaResponse(path, 'bytes=-4')
    expect(tail.headers.get('Content-Range')).toBe(`bytes ${size - 4}-${size - 1}/${size}`)
    expect(await tail.text()).toBe('tail')
    expect((await mediaResponse(path, `bytes=${size}-`)).status).toBe(416)
  } finally { await rm(dir, { recursive: true, force: true }) }
}, process.platform === 'win32' ? 120_000 : undefined)
