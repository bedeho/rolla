import { describe, expect, it, vi } from 'vitest'
import { ChapterStills, STILL_MAX_SIDE } from '../src/main/chapter-stills'
import type { FileState } from '../src/main/cloud-files'

function setUp(state: FileState = 'local') {
  const extract = vi.fn(async (path: string, atMs: number): Promise<Buffer | null> => Buffer.from(`${path}@${atMs}`))
  const stills = new ChapterStills({ video: id => (id === 'gone' ? undefined : { sourcePath: `/tmp/${id}.mp4`, durationMs: 60_000 }), fileState: async () => state, extract })
  return { stills, extract }
}

describe('a picture from inside a chapter', () => {
  it('is taken once, however many ask for it', async () => {
    const { stills, extract } = setUp()
    const [one, two] = await Promise.all([stills.picture('a', 5000), stills.picture('a', 5000)])
    expect(one?.toString()).toBe('/tmp/a.mp4@5000')
    expect(two).toBe(one)
    await stills.picture('a', 5000)
    expect(extract).toHaveBeenCalledTimes(1)
    expect(extract).toHaveBeenCalledWith('/tmp/a.mp4', 5000, STILL_MAX_SIDE)
  })
  it('never downloads a video from the cloud, and is not asked for outside one', async () => {
    const cloud = setUp('cloud')
    expect(await cloud.stills.picture('a', 5000)).toBeNull()
    expect(cloud.extract).not.toHaveBeenCalled()
    const { stills, extract } = setUp()
    for (const [id, at] of [['gone', 0], ['a', -1], ['a', 60_000], ['a', 0.5], ['a', NaN]] as const) expect(await stills.picture(id, at)).toBeNull()
    expect(extract).not.toHaveBeenCalled()
  })
  it('is tried again after one could not be taken, and the next is not held up', async () => {
    const { stills, extract } = setUp()
    extract.mockRejectedValueOnce(new Error('ffmpeg'))
    await expect(stills.picture('a', 1)).rejects.toThrow('ffmpeg')
    expect(await stills.picture('a', 1)).not.toBeNull()
    extract.mockResolvedValueOnce(null)
    expect(await stills.picture('b', 1)).toBeNull()
    expect(await stills.picture('b', 1)).not.toBeNull()
  })
  it('keeps only the latest', async () => {
    const { stills, extract } = setUp()
    for (let at = 0; at < 45; at++) await stills.picture('a', at)
    await stills.picture('a', 44)
    expect(extract).toHaveBeenCalledTimes(45)
    await stills.picture('a', 0)
    expect(extract).toHaveBeenCalledTimes(46)
  })
})
