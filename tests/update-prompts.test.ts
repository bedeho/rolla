import { describe, expect, it } from 'vitest'
import { checkResult, restartWarnings } from '../src/main/update-prompts'

describe('restartWarnings', () => {
  const idle = { aiRequests: 0, transcribing: 0, fanaticsDownloads: 0, unsentText: false }
  it('asks nothing when a restart interrupts nothing', () => { expect(restartWarnings(idle)).toEqual([]) })
  it('names everything a restart would interrupt', () => {
    expect(restartWarnings({ aiRequests: 1, transcribing: 2, fanaticsDownloads: 1, unsentText: true })).toHaveLength(4)
    expect(restartWarnings({ ...idle, transcribing: 2 })[0]).toMatch(/^2 videos are/)
  })
})

describe('checkResult', () => {
  it('always has an answer', () => {
    expect(checkResult(null, '0.1.0', true)).toMatchObject({ message: expect.stringMatching(/doesn’t update itself/), detail: expect.stringContaining('built without updates') })
    expect(checkResult(null, '0.1.0', false).detail).toContain('Only the installed app does')
    expect(checkResult(null, '0.1.0', true, true)).toMatchObject({ message: 'The Microsoft Store updates Rolla', detail: expect.stringContaining('0.1.0') })
    expect(checkResult({ state: 'idle', mode: 'install' }, '0.1.0', true)).toMatchObject({ message: 'Rolla is up to date', detail: expect.stringContaining('0.1.0') })
    expect(checkResult({ state: 'downloading', mode: 'install', version: '0.2.0' }, '0.1.0', true).message).toBe('Downloading Rolla 0.2.0')
    expect(checkResult({ state: 'ready', mode: 'install', version: '0.2.0' }, '0.1.0', true).action).toBe('restart')
    expect(checkResult({ state: 'available', mode: 'notify', version: '0.2.0' }, '0.1.0', true).action).toBe('open-page')
  })
  it('keeps the updater’s long errors short', () => {
    const { message, detail } = checkResult({ state: 'error', mode: 'install', error: `net::ERR_INTERNET_DISCONNECTED\nHeaders: ${'x'.repeat(5000)}` }, '0.1.0', true)
    expect(message).toBe('Couldn’t check for updates'); expect(detail).toContain('ERR_INTERNET_DISCONNECTED'); expect(detail).not.toContain('Headers')
  })
})
