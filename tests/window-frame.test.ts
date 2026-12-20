import { describe, expect, it, vi } from 'vitest'
import { appMenuTemplate, windowButtonSide, windowFrameOptions, windowShortcut } from '../src/main/window-frame'

describe('window frame', () => {
  it('hides the title bar on macOS and Windows, and keeps it on Linux', () => {
    expect(windowFrameOptions('darwin')).toMatchObject({ titleBarStyle: 'hidden', trafficLightPosition: { x: 24, y: 32 } })
    expect(windowFrameOptions('win32')).toMatchObject({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#101410', height: 40 } })
    expect(windowFrameOptions('linux')).toEqual({ autoHideMenuBar: true, backgroundColor: '#101410' })
    expect([windowButtonSide('darwin'), windowButtonSide('win32'), windowButtonSide('linux')]).toEqual(['left', 'right', null])
  })

  it("has Rolla's own menu, with the developer items only from source", () => {
    const actions = { openReleaseNotes: vi.fn(), showAbout: vi.fn(), showLegal: vi.fn() }
    const roles = (fromSource: boolean) => appMenuTemplate(actions, fromSource).flatMap(menu => (menu.submenu as { role?: string }[]).map(item => item.role).filter(Boolean))
    expect(roles(false)).not.toContain('toggleDevTools')
    expect(roles(true)).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']))
    const help = appMenuTemplate(actions, false).at(-1)!.submenu as { label?: string; click?: () => void }[]
    help.find(item => item.label === 'Release Notes')!.click!()
    help.find(item => item.label === 'About Rolla')!.click!()
    help.find(item => item.label === 'Licence and Disclaimer')!.click!()
    expect(actions.openReleaseNotes).toHaveBeenCalledOnce()
    expect(actions.showAbout).toHaveBeenCalledOnce()
    expect(actions.showLegal).toHaveBeenCalledOnce()
  })

  it("handles the View menu's shortcuts itself", () => {
    const key = (key: string, control = false) => windowShortcut({ type: 'keyDown', key, control, alt: false, meta: false })
    expect([key('=', true), key('+', true), key('-', true), key('0', true), key('F11')]).toEqual(['zoom-in', 'zoom-in', 'zoom-out', 'zoom-reset', 'full-screen'])
    expect([key('='), key('0'), key('a', true)]).toEqual([null, null, null])
    expect(windowShortcut({ type: 'keyUp', key: 'F11', control: false, alt: false, meta: false })).toBeNull()
    expect(windowShortcut({ type: 'keyDown', key: '0', control: true, alt: true, meta: false })).toBeNull()
  })
})
