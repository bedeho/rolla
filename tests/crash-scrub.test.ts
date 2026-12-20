import { describe, expect, it } from 'vitest'
import { scrubDeep, scrubText } from '../src/main/crash-scrub'

const scrub = (text: string) => scrubText(text, '/Users/jane', 'jane')

describe('scrubText', () => {
  it('replaces the home folder, plain and URL-encoded', () => {
    expect(scrub("ENOENT: no such file, open '/Users/jane/Movies/Back Attacks/01.mp4'")).toBe("ENOENT: no such file, open '~/Movies/Back Attacks/01.mp4'")
    expect(scrub('rolla-media://media/%2FUsers%2Fjane%2FMovies%2F01.mp4')).toBe('rolla-media://media/~%2FMovies%2F01.mp4')
  })

  it('hides drive names, which are often their owner’s name', () => {
    expect(scrub('/Volumes/Jane Passport/BJJ/01.mp4 and %2FVolumes%2FJaneSSD%2Fx.mp4')).toBe('/Volumes/<drive>/BJJ/01.mp4 and %2FVolumes%2F<drive>%2Fx.mp4')
  })

  it('hides email addresses, API keys and bearer tokens', () => {
    expect(scrub('sign-in for jane.doe@example.com failed')).toBe('sign-in for <email> failed')
    expect(scrub('key sk-proj-abcdefghijklmnop1234 and sk-ant-api03-abcdefghijklmnopqrst')).toBe('key <key> and <key>')
    expect(scrub('Authorization: Bearer eyJhbGciOi.payload.sig')).toBe('Authorization: Bearer <token>')
  })

  it('hides the user name elsewhere, but not a short one inside ordinary words', () => {
    expect(scrub('owner jane, user Jane')).toBe('owner <user>, user <user>')
    expect(scrubText('edited by ed', '/Users/ed', 'ed')).toBe('edited by ed')
  })

  it('keeps release names and versions', () => {
    expect(scrub('Rolla@0.1.0 in app:///out/main/index.js')).toBe('Rolla@0.1.0 in app:///out/main/index.js')
  })
})

describe('scrubDeep', () => {
  it('scrubs every string in a report, keys included, and leaves other values alone', () => {
    const event = { message: '/Users/jane/a.mp4', count: 2, ok: true, none: null, breadcrumbs: [{ data: { '/Users/jane/b': 'jane@example.com' } }] }
    expect(scrubDeep(event, scrub)).toEqual({ message: '~/a.mp4', count: 2, ok: true, none: null, breadcrumbs: [{ data: { '~/b': '<email>' } }] })
  })

  it('leaves binary data as it is', () => {
    const bytes = new Uint8Array([1, 2, 3])
    expect(scrubDeep({ bytes }, scrub).bytes).toBe(bytes)
  })
})
