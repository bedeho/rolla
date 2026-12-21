import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const open: FakeWindow[] = []

class FakeWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { openDevTools: vi.fn(), setWindowOpenHandler: vi.fn() })
  loadURL = vi.fn(async () => undefined)
  loadFile = vi.fn(async () => undefined)
  constructor(public options: unknown) { super(); open.push(this) }
  close() { open.splice(open.indexOf(this), 1); this.emit('closed') }
}

vi.mock('electron', () => ({ BrowserWindow: Object.assign(FakeWindow, { getAllWindows: () => [...open] }) }))

const { createMainWindow, isOwnPage, reopenMainWindow, windowOpenAction } = await import('../src/main/main-window')

describe('main window', () => {
  let current: FakeWindow | null
  const fullScreen = vi.fn()
  const create = () => {
    current = createMainWindow({
      constructorOptions: { width: 1440 },
      page: { file: '/app/out/renderer/index.html' },
      devTools: false,
      openExternal,
      setUp,
      onFullScreen: fullScreen,
      onClosed: closed => { if (current === (closed as unknown)) current = null }
    }) as unknown as FakeWindow
  }

  const setUp = vi.fn()
  const openExternal = vi.fn()
  beforeEach(() => { open.length = 0; current = null; fullScreen.mockReset(); setUp.mockReset(); openExternal.mockReset() })

  it('opens a new, wired window from the Dock after the last one was closed', () => {
    create()
    const first = current!
    first.close()
    expect(current).toBeNull()

    reopenMainWindow(create)
    expect(open).toHaveLength(1)
    expect(current).not.toBe(first)
    expect(current!.options).toEqual({ width: 1440 })
    expect(current!.loadFile).toHaveBeenCalledWith('/app/out/renderer/index.html')
    expect(current!.loadURL).not.toHaveBeenCalled()
    expect(setUp.mock.calls.map(([window]) => window)).toEqual([first, current])
    current!.emit('enter-full-screen')
    current!.emit('leave-full-screen')
    expect(fullScreen.mock.calls).toEqual([[true], [false]])
  })

  it('opens a window from the Dock when only background windows are left', () => {
    create()
    const first = current!
    const background = new FakeWindow({ show: false })
    first.close()
    reopenMainWindow(create, window => (window as unknown) === background)
    expect(open).toHaveLength(2)
    expect(current).not.toBe(first)
  })

  it('leaves an open window alone', () => {
    create()
    const first = current
    reopenMainWindow(create)
    expect(open).toHaveLength(1)
    expect(current).toBe(first)
  })

  it('opens dev tools only when asked', () => {
    const window = createMainWindow({ constructorOptions: {}, page: { url: 'http://localhost:5173' }, devTools: true, openExternal: vi.fn(), onFullScreen: vi.fn(), onClosed: vi.fn() }) as unknown as FakeWindow
    expect(window.webContents.openDevTools).toHaveBeenCalledWith({ mode: 'detach' })
    expect(window.loadURL).toHaveBeenCalledWith('http://localhost:5173')
    create()
    expect(current!.webContents.openDevTools).not.toHaveBeenCalled()
  })

  it('sends a link in an answer to the browser instead of showing its page inside Rolla', () => {
    create()
    const handler = current!.webContents.setWindowOpenHandler.mock.calls[0][0] as (details: { url: string }) => { action: string }
    expect(handler({ url: 'https://example.com/page' })).toEqual({ action: 'deny' })
    expect(handler({ url: 'mailto:someone@example.com' })).toEqual({ action: 'deny' })
    expect(openExternal.mock.calls).toEqual([['https://example.com/page'], ['mailto:someone@example.com']])
  })

  it('opens nothing for addresses that are neither the web, mail nor a clip of the library', () => {
    const opened = vi.fn()
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://server/share', 'not an address', 'data:text/html,<p>hi']) expect(windowOpenAction(url, opened)).toEqual({ action: 'deny' })
    expect(opened).not.toHaveBeenCalled()
  })

  it('opens a clip of the library in a plain window, without Rolla\'s access', () => {
    const action = windowOpenAction('rolla-media://local/%2Fdata%2Fclip.mp4', vi.fn())
    expect(action).toMatchObject({ action: 'allow', overrideBrowserWindowOptions: { webPreferences: { preload: undefined, sandbox: true, contextIsolation: true, nodeIntegration: false } } })
  })

  it('keeps the window on Rolla\'s own page', () => {
    create()
    const navigate = (url: string) => { const event = { preventDefault: vi.fn() }; current!.webContents.emit('will-navigate', event, url); return event.preventDefault.mock.calls.length > 0 }
    // Built the way the app builds it: on Windows a path with no drive gets the current one.
    expect(navigate(pathToFileURL('/app/out/renderer/index.html').href)).toBe(false)
    expect(navigate('file:///Users/me/Downloads/page.html')).toBe(true)
    expect(navigate('rolla-media://local/%2Fetc%2Fpasswd')).toBe(true)
    expect(openExternal).not.toHaveBeenCalled()
    expect(navigate('https://example.com/')).toBe(true)
    expect(openExternal.mock.calls).toEqual([['https://example.com/']])
  })

  it('lets the development page reload and move within its own address', () => {
    const page = { url: 'http://localhost:5173' }
    expect(isOwnPage('http://localhost:5173/?reload', page)).toBe(true)
    expect(isOwnPage('http://localhost:9999/', page)).toBe(false)
    expect(isOwnPage('https://localhost:5173/', page)).toBe(false)
  })
})
