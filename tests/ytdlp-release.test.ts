// The scripts that pin, unpack and update the yt-dlp inside Rolla.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { YTDLP_FILES, parsePin, readPin, releaseUrl, restoreFrameworkLinks } from '../scripts/lib/ytdlp.mjs'
import { SIGNING_KEY, isNewer, pinFrom, signedByKey } from '../scripts/update-ytdlp.mjs'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })
const hash = (letter: string) => letter.repeat(64)

describe('the pin', () => {
  it('in the repository is complete', () => {
    const pin = readPin()
    expect(Object.keys(pin.sha256).sort()).toEqual([...YTDLP_FILES].sort())
    expect(releaseUrl(pin.version, YTDLP_FILES[0])).toBe(`https://github.com/yt-dlp/yt-dlp/releases/download/${pin.version}/${YTDLP_FILES[0]}`)
  })

  it('is refused with an odd version or a missing checksum', () => {
    const sha256 = Object.fromEntries(YTDLP_FILES.map(file => [file, hash('a')]))
    expect(parsePin(JSON.stringify({ version: '2026.12.12', sha256 })).version).toBe('2026.12.12')
    for (const version of ['', 'latest', '2026.12.12/../../evil', '2026.12.12\nchanged=true']) expect(() => parsePin(JSON.stringify({ version, sha256 }))).toThrow('valid version')
    expect(() => parsePin(JSON.stringify({ version: '2026.12.12', sha256: { ...sha256, [YTDLP_FILES[1]]: 'abc' } }))).toThrow(YTDLP_FILES[1])
  })

  it('is made from the release’s list of checksums', () => {
    const sums = [...YTDLP_FILES.map(file => `${hash('b')}  ${file}`), `${hash('c')}  yt-dlp_macos_legacy`].join('\n')
    expect(pinFrom('2027.01.02', sums)).toEqual({ version: '2027.01.02', sha256: Object.fromEntries(YTDLP_FILES.map(file => [file, hash('b')])) })
    expect(() => pinFrom('2027.01.02', `${hash('b')}  ${YTDLP_FILES[0]}`)).toThrow(YTDLP_FILES[1])
  })
})

it('compares versions as dates, with an optional fourth number', () => {
  expect(isNewer('2027.01.01', '2026.12.12')).toBe(true)
  expect(isNewer('2026.12.12.1', '2026.12.12')).toBe(true)
  expect(isNewer('2026.12.12', '2026.12.12')).toBe(false)
  expect(isNewer('2026.09.30', '2026.12.12')).toBe(false)
})

it('accepts only a good signature by yt-dlp’s own key', () => {
  const valid = `[GNUPG:] VALIDSIG 1111 2026-12-12 1 0 4 0 1 10 00 ${SIGNING_KEY}`
  expect(signedByKey(`[GNUPG:] GOODSIG 57CF65933B5A7581 yt-dlp\n${valid}`)).toBe(true)
  expect(signedByKey(`[GNUPG:] BADSIG 57CF65933B5A7581 yt-dlp`)).toBe(false)
  expect(signedByKey(`[GNUPG:] EXPKEYSIG 57CF65933B5A7581 yt-dlp\n${valid}`)).toBe(false)
  expect(signedByKey(`[GNUPG:] GOODSIG 0000 someone else\n[GNUPG:] VALIDSIG ${'0'.repeat(40)}`)).toBe(false)
})

// Making links needs extra rights on Windows, and only the Mac build has a framework.
describe.skipIf(process.platform === 'win32')('a Mac framework unpacked as copies', () => {
  function framework(change: (internal: string) => void = () => undefined) {
    const internal = mkdtempSync(join(tmpdir(), 'rolla-framework-')); temporary.push(internal)
    const root = join(internal, 'Python.framework')
    for (const folder of [join(root, 'Versions', '3.13'), join(root, 'Versions', 'Current'), root]) {
      mkdirSync(join(folder, 'Resources'), { recursive: true })
      writeFileSync(join(folder, 'Python'), 'program'); writeFileSync(join(folder, 'Resources', 'Info.plist'), 'plist')
    }
    writeFileSync(join(internal, 'Python'), 'program')
    change(internal)
    return internal
  }
  const links = (internal: string) => ['Python', 'Python.framework/Python', 'Python.framework/Resources', 'Python.framework/Versions/Current'].map(path => lstatSync(join(internal, path)).isSymbolicLink())

  it('gets its links back, and is left alone the next time', () => {
    const internal = framework()
    expect(restoreFrameworkLinks(internal)).toBe(true)
    expect(links(internal)).toEqual([true, true, true, true])
    expect(readFileSync(join(internal, 'Python'), 'utf8')).toBe('program')
    expect(readFileSync(join(internal, 'Python.framework', 'Resources', 'Info.plist'), 'utf8')).toBe('plist')
    expect(restoreFrameworkLinks(internal)).toBe(true)
    expect(links(internal)).toEqual([true, true, true, true])
  })

  it('stops the build when something is not a copy, and deletes nothing', () => {
    const internal = framework(path => writeFileSync(join(path, 'Python'), 'something else'))
    expect(() => restoreFrameworkLinks(internal)).toThrow('differs')
    expect(existsSync(join(internal, 'Python'))).toBe(true)
  })

  it('is not expected on the other platforms', () => {
    const internal = mkdtempSync(join(tmpdir(), 'rolla-framework-')); temporary.push(internal)
    expect(restoreFrameworkLinks(internal)).toBe(false)
  })
})
