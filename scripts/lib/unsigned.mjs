// Which Windows programs carry no signature. electron-builder signs only .exe files unless it is told
// otherwise, but Windows' Smart App Control judges every file a program loads, so a signed build signs
// each of them (scripts/dist.mjs). Files their makers signed, Microsoft's and Python's, keep that signature.
import { closeSync, openSync, readSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'

/** Whether a Windows program or library carries a signature; null for any other file. Reads its header, so it says nothing of who signed it. */
export function carriesSignature(path) {
  const file = openSync(path, 'r')
  try {
    const read = (position, length) => { const bytes = Buffer.alloc(length); return readSync(file, bytes, 0, length, position) === length ? bytes : null }
    const dos = read(0, 64)
    if (dos?.toString('latin1', 0, 2) !== 'MZ') return null
    const header = dos.readUInt32LE(60)
    const pe = read(header, 26)
    if (pe?.toString('latin1', 0, 4) !== 'PE\0\0') return null
    // The fifth entry of the data directories, which follow fields that are longer in a 64-bit program.
    const certificates = read(header + 24 + (pe.readUInt16LE(24) === 0x20b ? 112 : 96) + 4 * 8, 8)
    return certificates ? certificates.readUInt32LE(4) > 0 : null
  } finally { closeSync(file) }
}

/** The programs and libraries in a folder and those below it that carry no signature, of the files whose names pass. */
export function unsignedPrograms(folder, passes = () => true) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && passes(entry.name)).map(entry => join(entry.parentPath, entry.name))
    .filter(path => carriesSignature(path) === false)
}

/**
 * electron-builder's `win.signExts`: what the names of the files to sign end in, besides .exe. It can't be
 * told to leave signed files alone, so the unsigned ones are named one by one. Of the packages in
 * `modules`, only their .node files are programs the app loads, and those for other systems are left out:
 * they come along in the app, and Windows' signing tool stops at them.
 */
export function signExts(modules, ...folders) {
  const paths = [...unsignedPrograms(modules, name => name.endsWith('.node')), ...folders.flatMap(folder => unsignedPrograms(folder))]
  return [...new Set(paths.map(path => basename(path)).filter(name => !name.endsWith('.exe')))].sort()
}
