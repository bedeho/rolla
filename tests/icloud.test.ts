import { describe, expect, it } from 'vitest'
import { fileStateFromStat } from '../src/main/icloud'

describe('iCloud file state', () => {
  it('treats a Mac file with a size but no disk blocks as still in iCloud', () => {
    // Real values from the library: a dataless volume, and a downloaded one.
    expect(fileStateFromStat({ size: 467_482_819, blocks: 0 }, 'darwin')).toBe('cloud')
    expect(fileStateFromStat({ size: 722_063_589, blocks: 1_410_288 }, 'darwin')).toBe('local')
  })

  it('counts an empty file as local and a missing one as missing', () => {
    expect(fileStateFromStat({ size: 0, blocks: 0 }, 'darwin')).toBe('local')
    expect(fileStateFromStat(null, 'darwin')).toBe('missing')
  })

  it('never reports iCloud files on other systems', () => {
    expect(fileStateFromStat({ size: 467_482_819, blocks: 0 }, 'win32')).toBe('local')
  })
})
