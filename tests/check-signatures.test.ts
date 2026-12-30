import { describe, expect, it } from 'vitest'
import { authenticodeProblem, folderProblems, gatekeeperProblem, unsignedNotes } from '../scripts/check-signatures.mjs'

describe('reading Gatekeeper', () => {
  it('accepts a notarized file', () => {
    expect(gatekeeperProblem(0, 'node.pkg: accepted\nsource=Notarized Developer ID\norigin=Developer ID Installer: Node.js Foundation (HX7739G8FX)\n')).toBeNull()
  })

  it('refuses an unsigned .pkg and an ad-hoc signed app', () => {
    expect(gatekeeperProblem(3, 'Rolla.pkg: rejected\nsource=no usable signature\n')).toMatch(/not signed with a Developer ID/)
    expect(gatekeeperProblem(3, 'Rolla.app: rejected\nExecutable=/x/Rolla.app/Contents/MacOS/Rolla\nSignature=adhoc\nTeamIdentifier=not set\n')).toMatch(/not signed with a Developer ID/)
  })

  it('refuses a signed file that is not notarized', () => {
    expect(gatekeeperProblem(3, 'Rolla.pkg: rejected\nsource=Unnotarized Developer ID\n')).toMatch(/not notarized/)
  })

  it('does not trust "accepted" from a computer with Gatekeeper switched off', () => {
    expect(gatekeeperProblem(0, 'Rolla.pkg: accepted\noverride=security disabled\n')).toMatch(/switched off/)
  })
})

describe('reading Authenticode', () => {
  it('accepts a valid signature and refuses the rest', () => {
    expect(authenticodeProblem('Valid', 'CN=Bedeho Mender')).toBeNull()
    expect(authenticodeProblem('NotSigned', '')).toMatch(/SmartScreen/)
    expect(authenticodeProblem('HashMismatch', 'CN=Someone')).toMatch(/HashMismatch, signed by CN=Someone/)
  })
})

describe("the programs in a folder", () => {
  const files = (...statuses: string[]) => statuses.map((status, index) => ({ status, name: `file${index}.dll` }))

  it('are fine when each has a valid signature', () => { expect(folderProblems(files('Valid', 'Valid'))).toEqual([]) })

  it('are counted, and the first few named, when some have none', () => {
    expect(folderProblems(files('Valid', 'NotSigned', 'HashMismatch'))).toEqual([expect.stringMatching(/^2 of its 3 programs .*\(file1\.dll, file2\.dll\)$/)])
    expect(folderProblems(files(...Array(7).fill('NotSigned')))[0]).toMatch(/file4\.dll, …\)$/)
  })

  it('are a problem when there are none', () => { expect(folderProblems([{ status: '', name: undefined as unknown as string }])).toHaveLength(1) })
})

describe("the notes of a release with unsigned installers", () => {
  const mac = 'Rolla-1.0.0-mac-arm64.dmg: it is not signed.'
  const windows = 'Rolla.exe: it is not signed.'

  it('say how to open each one, for the systems that have any', () => {
    expect(unsignedNotes(`${mac}\n`)).toMatch(/Open Anyway/)
    expect(unsignedNotes(mac)).not.toMatch(/Run anyway/)
    expect(unsignedNotes(windows)).toMatch(/Run anyway/)
    expect(unsignedNotes(windows)).not.toMatch(/Open Anyway/)
    const both = unsignedNotes(`${mac}\n${windows}\n`)
    expect(both).toContain(`> - ${mac}`); expect(both).toContain(`> - ${windows}`)
    expect(both.split('\n').every(line => line.startsWith('>'))).toBe(true)
  })

  it('say nothing when everything is signed', () => { expect(unsignedNotes('\n')).toBe('') })
})
