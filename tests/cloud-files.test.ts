import { describe, expect, it } from 'vitest'
import { fileStateFrom } from '../src/main/cloud-files'
import { cloudService, GENERIC_CLOUD } from '../src/shared/cloud-storage'

const DATALESS = 0x40000000

describe('cloud file state', () => {
  it('treats a file macOS marks as dataless as still in the cloud, wherever it is', () => {
    // Real sizes from the library: a dataless volume, and a downloaded one.
    expect(fileStateFrom({ size: 467_482_819, blocks: 0, flags: DATALESS, inCloudFolder: false }, 'darwin')).toBe('cloud')
    expect(fileStateFrom({ size: 467_482_819, blocks: 0, flags: DATALESS | 0x20, inCloudFolder: false }, 'darwin')).toBe('cloud')
    expect(fileStateFrom({ size: 722_063_589, blocks: 1_410_288, flags: 0, inCloudFolder: true }, 'darwin')).toBe('local')
  })

  it('treats a file with no blocks in a cloud folder as in the cloud', () => {
    expect(fileStateFrom({ size: 467_482_819, blocks: 0, flags: null, inCloudFolder: true }, 'darwin')).toBe('cloud')
  })

  it('plays a drive that reports no blocks for every file, rather than waiting forever', () => {
    // FUSE and some network drives: no blocks, no dataless mark, not a cloud folder.
    expect(fileStateFrom({ size: 467_482_819, blocks: 0, flags: 0, inCloudFolder: false }, 'darwin')).toBe('local')
    expect(fileStateFrom({ size: 467_482_819, blocks: 0, flags: null, inCloudFolder: false }, 'darwin')).toBe('local')
  })

  it('counts an empty file as local and a missing one as missing', () => {
    expect(fileStateFrom({ size: 0, blocks: 0, flags: 0, inCloudFolder: true }, 'darwin')).toBe('local')
    expect(fileStateFrom(null, 'darwin')).toBe('missing')
  })

  it('never reports cloud files on other systems', () => {
    expect(fileStateFrom({ size: 467_482_819, blocks: 0, flags: DATALESS, inCloudFolder: true }, 'win32')).toBe('local')
  })
})

describe('cloud service of a path', () => {
  it('names the service whose folder holds the file', () => {
    expect(cloudService('/Users/a/Library/Mobile Documents/com~apple~CloudDocs/BJJ/Vol 1.mp4')).toBe('iCloud Drive')
    expect(cloudService('/Users/a/Library/CloudStorage/Dropbox/BJJ/Vol 1.mp4')).toBe('Dropbox')
    expect(cloudService('/Users/a/Library/CloudStorage/Dropbox-Personal/BJJ/Vol 1.mp4')).toBe('Dropbox')
    expect(cloudService('/Users/a/Library/CloudStorage/GoogleDrive-a@example.com/My Drive/Vol 1.mp4')).toBe('Google Drive')
    expect(cloudService('/Users/a/Library/CloudStorage/OneDrive-Personal/Vol 1.mp4')).toBe('OneDrive')
  })

  it('says cloud storage for a synced folder it does not recognise', () => {
    expect(cloudService('/Users/a/Library/CloudStorage/pCloudDrive/Vol 1.mp4')).toBe(GENERIC_CLOUD)
  })

  it('finds no service for local, external and network drives', () => {
    expect(cloudService('/Users/a/Movies/BJJ/Vol 1.mp4')).toBeNull()
    expect(cloudService('/Volumes/DevSSD/BJJ/Vol 1.mp4')).toBeNull()
    expect(cloudService('/Volumes/NAS/BJJ/Vol 1.mp4')).toBeNull()
  })
})
