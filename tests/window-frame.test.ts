import { describe, expect, it, vi } from 'vitest'
import { appMenuTemplate, textFieldMenuTemplate, windowButtonSide, windowFrameOptions, windowShortcut } from '../src/main/window-frame'
import { APP_NAME } from '../src/shared/app-config'

describe('window frame', () => {
  it('hides the title bar on macOS and Windows, and keeps it on Linux', () => {
    expect(windowFrameOptions('darwin')).toMatchObject({ titleBarStyle: 'hidden', trafficLightPosition: { x: 24, y: 32 } })
    expect(windowFrameOptions('win32')).toMatchObject({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#101410', height: 40 } })
    expect(windowFrameOptions('linux')).toEqual({ autoHideMenuBar: true, backgroundColor: '#101410' })
    expect([windowButtonSide('darwin'), windowButtonSide('win32'), windowButtonSide('linux')]).toEqual(['left', 'right', null])
  })

  it("has Rolla's own menu, with the developer items only from source", () => {
    const actions = { openReleaseNotes: vi.fn(), showAbout: vi.fn(), showLegal: vi.fn(), checkForUpdates: vi.fn() }
    const roles = (fromSource: boolean, platform: NodeJS.Platform) => appMenuTemplate(actions, fromSource, platform).flatMap(menu => ((menu.submenu ?? []) as { role?: string }[]).map(item => item.role).filter(Boolean))
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      for (const role of ['reload', 'forceReload', 'toggleDevTools']) expect(roles(false, platform)).not.toContain(role)
      expect(roles(true, platform)).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']))
      // The whole View menu Electron offers brings the reload items back.
      expect(appMenuTemplate(actions, false, platform).map(menu => menu.role)).not.toContain('viewMenu')
    }
    expect(appMenuTemplate(actions, false, 'darwin').map(menu => menu.role ?? menu.label)).toEqual([APP_NAME, 'fileMenu', 'editMenu', 'View', 'windowMenu', 'help'])
    const help = appMenuTemplate(actions, false, 'win32').at(-1)!.submenu as { label?: string; click?: () => void }[]
    help.find(item => item.label === 'Release Notes')!.click!()
    help.find(item => item.label === `About ${APP_NAME}`)!.click!()
    help.find(item => item.label === 'Licence and Disclaimer')!.click!()
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      const items = appMenuTemplate(actions, false, platform).flatMap(menu => (menu.submenu ?? []) as { label?: string; click?: () => void }[])
      items.find(item => item.label === 'Check for Updates…')!.click!()
    }
    expect(actions.checkForUpdates).toHaveBeenCalledTimes(3)
    expect(actions.openReleaseNotes).toHaveBeenCalledOnce()
    expect(actions.showAbout).toHaveBeenCalledOnce()
    expect(actions.showLegal).toHaveBeenCalledOnce()
  })

  it('has a right-click menu in text fields only, with spelling suggestions', () => {
    const editFlags = { canUndo: false, canRedo: false, canCut: false, canCopy: false, canPaste: true, canDelete: false, canSelectAll: true, canEditRichly: false }
    const replace = vi.fn()
    expect(textFieldMenuTemplate({ isEditable: false, editFlags, misspelledWord: '', dictionarySuggestions: [] }, replace)).toBeNull()
    const plain = textFieldMenuTemplate({ isEditable: true, editFlags, misspelledWord: '', dictionarySuggestions: [] }, replace)!
    expect(plain[0]).toEqual({ role: 'undo', enabled: false })
    expect(plain.find(item => item.role === 'paste')).toEqual({ role: 'paste', enabled: true })
    const [first] = textFieldMenuTemplate({ isEditable: true, editFlags, misspelledWord: 'gaurd', dictionarySuggestions: ['guard'] }, replace)! as { label?: string; click?: () => void }[]
    expect(first.label).toBe('guard')
    first.click!()
    expect(replace).toHaveBeenCalledWith('guard')
  })

  it("handles the View menu's shortcuts itself", () => {
    const key = (key: string, control = false) => windowShortcut({ type: 'keyDown', key, control, alt: false, meta: false })
    expect([key('=', true), key('+', true), key('-', true), key('0', true), key('F11')]).toEqual(['zoom-in', 'zoom-in', 'zoom-out', 'zoom-reset', 'full-screen'])
    expect([key('='), key('0'), key('a', true)]).toEqual([null, null, null])
    expect(windowShortcut({ type: 'keyUp', key: 'F11', control: false, alt: false, meta: false })).toBeNull()
    expect(windowShortcut({ type: 'keyDown', key: '0', control: true, alt: true, meta: false })).toBeNull()
  })
})
