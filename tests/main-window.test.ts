import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const open: FakeWindow[] = []

class FakeWindow extends EventEmitter {
  crashed = false
  visible = true
  minimized = false
  fullScreen = false
  children: FakeWindow[] = []
  webContents = Object.assign(new EventEmitter(), { openDevTools: vi.fn(), setAudioMuted: vi.fn(), setWindowOpenHandler: vi.fn(), isCrashed: () => this.crashed, reload: vi.fn() })
  loadURL = vi.fn(async () => undefined)
  loadFile = vi.fn(async () => undefined)
  constructor(public options: unknown) { super(); open.push(this) }
  isMinimized() { return this.minimized }
  isFullScreen() { return this.fullScreen }
  getChildWindows() { return this.children }
  hide = vi.fn(() => { this.visible = false })
  show = vi.fn(() => { this.visible = true })
  restore = vi.fn(() => { this.minimized = false })
  focus = vi.fn()
  setFullScreen = vi.fn()
  /** As Electron does it: a close nobody prevents destroys the window. */
  close() {
    let prevented = false
    this.emit('close', { preventDefault: () => { prevented = true } })
    if (prevented) return
    open.splice(open.indexOf(this), 1)
    this.emit('closed')
  }
}

vi.mock('electron', () => ({ BrowserWindow: FakeWindow }))

const { createMainWindow, isOwnPage, showMainWindow, windowOpenAction } = await import('../src/main/main-window')

describe('main window', () => {
  let current: FakeWindow | null
  let quitting = false
  const fullScreen = vi.fn()
  const hidden = vi.fn()
  const reopen = () => showMainWindow(current as never)
  const create = () => {
    current = createMainWindow({
      constructorOptions: { width: 1440 },
      page: { file: '/app/out/renderer/index.html' },
      devTools: false,
      openExternal,
      setUp,
      onFullScreen: fullScreen,
      quitting: () => quitting,
      onHidden: hidden,
      onClosed: () => { current = null }
    }) as unknown as FakeWindow
  }

  const setUp = vi.fn()
  const openExternal = vi.fn()
  beforeEach(() => { open.length = 0; current = null; quitting = false; fullScreen.mockReset(); hidden.mockReset(); setUp.mockReset(); openExternal.mockReset() })

  const onPlatform = (platform: NodeJS.Platform) => vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
  afterEach(() => { vi.restoreAllMocks() })

  it.each(['darwin', 'win32', 'linux'] as const)('hides when it is closed, and comes back as it was (%s)', platform => {
    onPlatform(platform)
    create()
    const first = current!
    first.close()
    expect(first.visible).toBe(false)
    expect(hidden).toHaveBeenCalledOnce()
    expect(open).toEqual([first])

    reopen()
    expect(current).toBe(first)
    expect(open).toEqual([first])
    expect(first.visible).toBe(true)
    expect(first.focus).toHaveBeenCalledOnce()
    expect(first.loadFile).toHaveBeenCalledOnce()
    expect(first.webContents.reload).not.toHaveBeenCalled()
  })

  it('really closes when Rolla quits', () => {
    create()
    const first = current!
    first.close()
    quitting = true
    first.close()
    expect(open).toHaveLength(0)
    expect(current).toBeNull()
  })

  it('loads the page again when it crashed', () => {
    create()
    current!.close()
    current!.crashed = true
    reopen()
    expect(current!.webContents.reload).toHaveBeenCalledOnce()
  })

  it('wires the window it opens', () => {
    create()
    expect(current!.options).toEqual({ width: 1440 })
    expect(current!.webContents.setAudioMuted).not.toHaveBeenCalled()
    expect(current!.loadFile).toHaveBeenCalledWith('/app/out/renderer/index.html')
    expect(current!.loadURL).not.toHaveBeenCalled()
    expect(setUp).toHaveBeenCalledWith(current)
    current!.emit('enter-full-screen')
    current!.emit('leave-full-screen')
    expect(fullScreen.mock.calls).toEqual([[true], [false]])
  })

  it('restores a minimised window', () => {
    create()
    current!.minimized = true
    reopen()
    expect(current!.minimized).toBe(false)
    expect(current!.show).toHaveBeenCalledOnce()
  })

  it('leaves full screen before it hides on a Mac, so no black screen stays behind', () => {
    onPlatform('darwin')
    create()
    current!.fullScreen = true
    current!.close()
    expect(current!.setFullScreen).toHaveBeenCalledWith(false)
    expect(current!.hide).not.toHaveBeenCalled()
    current!.emit('leave-full-screen')
    expect(current!.hide).toHaveBeenCalledOnce()
    // Leaving full screen another time does not hide it.
    current!.emit('leave-full-screen')
    expect(current!.hide).toHaveBeenCalledOnce()
  })

  it('closes a sign-in window that belongs to it', () => {
    create()
    const signIn = new FakeWindow({ parent: current })
    current!.children = [signIn]
    current!.close()
    expect(open).toEqual([current])
  })

  it('opens dev tools only when asked', () => {
    const window = createMainWindow({ constructorOptions: {}, page: { url: 'http://localhost:5173' }, devTools: true, openExternal: vi.fn(), onFullScreen: vi.fn(), quitting: () => false, onHidden: vi.fn(), onClosed: vi.fn() }) as unknown as FakeWindow
    expect(window.webContents.openDevTools).toHaveBeenCalledWith({ mode: 'detach' })
    expect(window.loadURL).toHaveBeenCalledWith('http://localhost:5173')
    create()
    expect(current!.webContents.openDevTools).not.toHaveBeenCalled()
  })

  it('keeps a scripted test copy off the screen and silent, with its page running at full speed', () => {
    const window = createMainWindow({ constructorOptions: { width: 1440, webPreferences: { sandbox: true } }, page: { url: 'http://localhost:5173' }, devTools: true, hidden: true, openExternal: vi.fn(), onFullScreen: vi.fn(), quitting: () => false, onHidden: vi.fn(), onClosed: vi.fn() }) as unknown as FakeWindow
    expect(window.options).toEqual({ width: 1440, show: false, webPreferences: { sandbox: true, backgroundThrottling: false } })
    expect(window.webContents.setAudioMuted).toHaveBeenCalledWith(true)
    expect(window.webContents.openDevTools).not.toHaveBeenCalled()
  })

  it('sends a link in an answer to the browser instead of showing its page inside Rolla', () => {
    create()
    const handler = current!.webContents.setWindowOpenHandler.mock.calls[0][0] as (details: { url: string }) => { action: string }
    expect(handler({ url: 'https://example.com/page' })).toEqual({ action: 'deny' })
    expect(handler({ url: 'mailto:someone@example.com' })).toEqual({ action: 'deny' })
    expect(openExternal.mock.calls).toEqual([['https://example.com/page'], ['mailto:someone@example.com']])
  })

  it('opens nothing for addresses that are neither the web nor mail', () => {
    const opened = vi.fn()
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://server/share', 'not an address', 'data:text/html,<p>hi', 'rolla-media://local/%2Fdata%2Fclip.mp4']) expect(windowOpenAction(url, opened)).toEqual({ action: 'deny' })
    expect(opened).not.toHaveBeenCalled()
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
