import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const open: FakeWindow[] = []

class FakeWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { openDevTools: vi.fn() })
  loadURL = vi.fn(async () => undefined)
  constructor(public options: unknown) { super(); open.push(this) }
  close() { open.splice(open.indexOf(this), 1); this.emit('closed') }
}

vi.mock('electron', () => ({ BrowserWindow: Object.assign(FakeWindow, { getAllWindows: () => [...open] }) }))

const { createMainWindow, reopenMainWindow } = await import('../src/main/main-window')

describe('main window', () => {
  let current: FakeWindow | null
  const fullScreen = vi.fn()
  const create = () => {
    current = createMainWindow({
      constructorOptions: { width: 1440 },
      url: 'file:///renderer/index.html',
      devTools: false,
      onFullScreen: fullScreen,
      onClosed: closed => { if (current === (closed as unknown)) current = null }
    }) as unknown as FakeWindow
  }

  beforeEach(() => { open.length = 0; current = null; fullScreen.mockReset() })

  it('opens a new, wired window from the Dock after the last one was closed', () => {
    create()
    const first = current!
    first.close()
    expect(current).toBeNull()

    reopenMainWindow(create)
    expect(open).toHaveLength(1)
    expect(current).not.toBe(first)
    expect(current!.options).toEqual({ width: 1440 })
    expect(current!.loadURL).toHaveBeenCalledWith('file:///renderer/index.html')
    current!.emit('enter-full-screen')
    current!.emit('leave-full-screen')
    expect(fullScreen.mock.calls).toEqual([[true], [false]])
  })

  it('leaves an open window alone', () => {
    create()
    const first = current
    reopenMainWindow(create)
    expect(open).toHaveLength(1)
    expect(current).toBe(first)
  })

  it('opens dev tools only when asked', () => {
    const window = createMainWindow({ constructorOptions: {}, url: 'http://localhost:5173', devTools: true, onFullScreen: vi.fn(), onClosed: vi.fn() }) as unknown as FakeWindow
    expect(window.webContents.openDevTools).toHaveBeenCalledWith({ mode: 'detach' })
    create()
    expect(current!.webContents.openDevTools).not.toHaveBeenCalled()
  })
})
