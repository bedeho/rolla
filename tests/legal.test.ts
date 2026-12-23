// The disclaimer people agree to before first use, and the text the installers show.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { ROOT } from '../scripts/lib/common.mjs'
import { INSTALLER_LICENSE, installerLicenseText } from '../scripts/lib/installer.mjs'
import { disclaimerVersion } from '../scripts/lib/disclaimer.cjs'
import { acceptsCurrentDisclaimer, DISCLAIMER_TEXT, DISCLAIMER_VERSION, LICENSE_TEXT } from '../src/shared/legal'

describe('agreeing to the disclaimer', () => {
  it('counts only an acceptance of the current version', () => {
    expect(acceptsCurrentDisclaimer({ version: DISCLAIMER_VERSION, acceptedAt: '2026-12-20T10:00:00.000Z' })).toBe(true)
    expect(acceptsCurrentDisclaimer({ version: DISCLAIMER_VERSION - 1, acceptedAt: '2025-01-01T00:00:00.000Z' })).toBe(false)
    for (const saved of [undefined, null, true, 'yes', {}, { version: '1' }]) expect(acceptsCurrentDisclaimer(saved)).toBe(false)
  })

  it('is recorded at the current version by the scripts that start the app with a new data folder', () => {
    expect(disclaimerVersion()).toBe(DISCLAIMER_VERSION)
  })

  it('shows the disclaimer and the licence from the repository', () => {
    expect(DISCLAIMER_TEXT).toBe(readFileSync(join(ROOT, 'DISCLAIMER.md'), 'utf8'))
    expect(LICENSE_TEXT).toBe(readFileSync(join(ROOT, 'LICENSE'), 'utf8'))
    expect(DISCLAIMER_TEXT).toMatch(/Cyber security failures/)
    expect(DISCLAIMER_TEXT).toContain('You are responsible for having the right to use any video you add.')
  })
})

describe("the installers' licence page", () => {
  it('holds the whole disclaimer and the MIT License as plain ASCII text', () => {
    const text = installerLicenseText()
    expect(text).toMatch(/^Please read this before you install Rolla\. By installing Rolla, you agree/)
    expect(text).toContain('DISCLAIMER AND LIMITATION OF LIABILITY')
    expect(text).toContain('  * Cyber security failures. Unauthorised access')
    expect(text).toContain('Discord (https://discord.gg/')
    expect(text).toContain('THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND')
    expect(text).not.toMatch(/\*\*|\]\(|^#/m)
    expect(text).toMatch(/^[\t\n\r -~]*$/)
  })

  it('is shown by the Windows installer before the speech model is downloaded', () => {
    const config = yaml.load(readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')) as { dmg: { license?: string }; nsis: { license?: string } }
    // The Mac app is dragged into Applications with no installer; people agree when it first opens.
    expect(config.dmg.license).toBeUndefined()
    // Windows: Rolla's own licence page, so agreeing to it can start the download. electron-builder's
    // would define the same macro.
    expect(config.nsis.license).toBeUndefined()
    const nsh = readFileSync(join(ROOT, 'resources', 'installer', 'whisper-model.nsh'), 'utf8')
    expect(nsh).toContain('!insertmacro MUI_PAGE_LICENSE "${BUILD_RESOURCES_DIR}\\installer\\license.txt"')
    expect(INSTALLER_LICENSE).toBe(join(ROOT, 'resources', 'installer', 'license.txt'))
    expect(nsh).toMatch(/!define MUI_PAGE_CUSTOMFUNCTION_LEAVE rollaLicenseAgreed[\s\S]*Function rollaLicenseAgreed\s+Call rollaInstallSpeechModel/)
    // Started by the installer itself only when it is silent and shows no licence page.
    expect(nsh).toMatch(/!macro customInit\s+\$\{IfNot\} \$\{isUpdated\}\s+\$\{AndIf\} \$\{Silent\}\s+Call rollaInstallSpeechModel/)
  })
})
