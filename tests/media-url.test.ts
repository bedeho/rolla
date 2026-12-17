import { describe, expect, it } from 'vitest'
import { mediaPathFromUrl, mediaUrl } from '../src/shared/media-url'

describe('media URLs', () => {
  it('round-trips absolute paths through the custom protocol pathname', () => {
    const path = '/tmp/BJJ Covers/cover #1.png'
    const url = mediaUrl(path)

    expect(url).toBe('rolla-media://local/%2Ftmp%2FBJJ%20Covers%2Fcover%20%231.png')
    expect(mediaPathFromUrl(url)).toBe(path)
  })

  it('rejects URLs not addressed to the local media host', () => {
    expect(mediaPathFromUrl('rolla-media://remote/%2Ftmp%2Fcover.png')).toBeNull()
  })
})
