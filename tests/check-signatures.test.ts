import { describe, expect, it } from 'vitest'
import { authenticodeProblem, gatekeeperProblem } from '../scripts/check-signatures.mjs'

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
