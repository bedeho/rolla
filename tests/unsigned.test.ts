import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { carriesSignature, signExts, unsignedPrograms } from '../scripts/lib/unsigned.mjs'

/** The start of a Windows program: enough of its header to say whether it carries certificates. */
function program({ signed, bits = 64 }: { signed: boolean; bits?: 32 | 64 }): Buffer {
  const bytes = Buffer.alloc(512)
  bytes.write('MZ', 0, 'latin1')
  bytes.writeUInt32LE(128, 60)
  bytes.write('PE\0\0', 128, 'latin1')
  bytes.writeUInt16LE(bits === 64 ? 0x20b : 0x10b, 128 + 24)
  if (signed) bytes.writeUInt32LE(9_000, 128 + 24 + (bits === 64 ? 112 : 96) + 4 * 8 + 4)
  return bytes
}

let folder: string
const put = (name: string, bytes: Buffer | string) => { writeFileSync(join(folder, name), bytes); return join(folder, name) }
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'rolla-unsigned-'))
  mkdirSync(join(folder, 'inside'))
  put('app.exe', program({ signed: false }))
  put('microsoft.dll', program({ signed: true }))
  put('ours.dll', program({ signed: false, bits: 32 }))
  put(join('inside', 'module.pyd'), program({ signed: false }))
  put(join('inside', 'module.node'), program({ signed: false }))
  put('notes.txt', 'MZ is how a program starts, and this is not one.')
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('which programs carry a signature', () => {
  it('reads it from the header, in 64-bit and 32-bit programs', () => {
    for (const bits of [32, 64] as const) {
      expect(carriesSignature(put('one.dll.bin', program({ signed: true, bits })))).toBe(true)
      expect(carriesSignature(put('one.dll.bin', program({ signed: false, bits })))).toBe(false)
    }
    rmSync(join(folder, 'one.dll.bin'))
  })

  it('says nothing about a file that is no program, however short', () => {
    expect(carriesSignature(join(folder, 'notes.txt'))).toBeNull()
    expect(carriesSignature(put('empty', ''))).toBeNull()
  })

  it('finds the unsigned ones, in folders too', () => {
    expect(unsignedPrograms(folder).map(path => path.slice(folder.length + 1).replace(/\\/g, '/')).sort()).toEqual(['app.exe', 'inside/module.node', 'inside/module.pyd', 'ours.dll'])
  })

  it('names those for electron-builder to sign, which signs every .exe by itself, and leaves out what its maker signed', () => {
    const modules = join(folder, 'modules')
    mkdirSync(modules)
    put(join('modules', 'win32-x64.node'), program({ signed: false }))
    put(join('modules', 'darwin-arm64.node'), Buffer.from('cffaedfe0c000001', 'hex'))
    put(join('modules', 'tool.dll'), program({ signed: false }))
    expect(signExts(modules, join(folder, 'inside'))).toEqual(['module.node', 'module.pyd', 'win32-x64.node'])
  })
})
