import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureConsole, fileLog } from '../src/main/main-log'
import { removeTemp } from './helpers/temp'

const dirs: string[] = []
const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), 'rolla-main-log-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) removeTemp(dir) })

describe('fileLog', () => {
  it('creates the folder and appends timestamped lines', () => {
    const path = join(tempDir(), 'logs', 'main.log')
    const write = fileLog(() => path)
    write('info', 'first')
    write('error', 'second')
    const lines = readFileSync(path, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\dT.+Z INFO first$/)
    expect(lines[1]).toMatch(/ERROR second$/)
  })

  it('moves a full file to main.old.log and starts a new one', () => {
    const dir = tempDir(); const path = join(dir, 'main.log')
    const write = fileLog(() => path, 50)
    write('info', 'x'.repeat(60))
    write('info', 'after')
    expect(readFileSync(join(dir, 'main.old.log'), 'utf8')).toContain('x'.repeat(60))
    expect(readFileSync(path, 'utf8')).toMatch(/INFO after\n$/)
  })

  it('never throws when the file cannot be written', () => {
    const write = fileLog(() => { throw new Error('no path') })
    expect(() => write('info', 'lost')).not.toThrow()
  })
})

describe('captureConsole', () => {
  it('copies each console call to the log and still prints it', () => {
    const printed: unknown[][] = []
    const target = { log: (...a: unknown[]) => printed.push(a), info: (...a: unknown[]) => printed.push(a), warn: (...a: unknown[]) => printed.push(a), error: (...a: unknown[]) => printed.push(a) } as unknown as Console
    const write = vi.fn()
    captureConsole(write, target)
    target.info('[import] Imported %d', 3)
    target.log('plain')
    target.warn('careful')
    target.error('failed:', new Error('boom'))
    expect(printed).toHaveLength(4)
    expect(write.mock.calls.map(call => call[0])).toEqual(['info', 'info', 'warn', 'error'])
    expect(write.mock.calls[0][1]).toBe('[import] Imported 3')
    expect(write.mock.calls[3][1]).toContain('Error: boom')
  })
})
