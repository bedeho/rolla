import { describe, expect, it } from 'vitest'
import { apiAvailability, suggestsKeyProblem, usableModel, type ApiKeyCheck, type ApiKeyStatus } from '../src/shared/api-key'
import { ApiKeyMonitor } from '../src/main/api-key-monitor'
import { ANALYSIS_MODELS, DEFAULT_ANALYSIS_MODEL } from '../src/shared/models'

const checked = (check: Partial<ApiKeyCheck>): ApiKeyStatus => ({ state: 'checked', checkedAt: '2026-12-18T00:00:00.000Z', check: { ok: false, problem: null, message: 'Failed.', missingModels: [], ...check } })
const allModels = ANALYSIS_MODELS.map(model => model.id)

describe('apiAvailability', () => {
  it('turns features off without a key', () => {
    expect(apiAvailability({ state: 'missing' })).toMatchObject({ usable: false, fix: 'set-up-access' })
  })

  it('keeps features on while a saved key is checked, and when it works', () => {
    expect(apiAvailability({ state: 'checking' })).toMatchObject({ usable: true, models: allModels })
    expect(apiAvailability(checked({ ok: true }))).toMatchObject({ usable: true, models: allModels, message: null })
  })

  it('turns features off for a key that does not work, with the right fix', () => {
    expect(apiAvailability(checked({ problem: 'rejected' }))).toMatchObject({ usable: false, fix: 'replace-key' })
    expect(apiAvailability(checked({ problem: 'rate-limited' }))).toMatchObject({ usable: false, fix: 'check-again' })
    expect(apiAvailability(checked({ problem: 'no-credit' }))).toMatchObject({ usable: false, fix: 'add-credit', message: expect.stringContaining('no credit') })
    expect(apiAvailability(checked({ problem: 'unreachable' }))).toMatchObject({ usable: false, fix: 'check-again' })
    expect(apiAvailability(checked({ problem: 'error', message: 'OpenAI returned HTTP 500.' }))).toMatchObject({ usable: false, fix: 'check-again', message: expect.stringContaining('HTTP 500') })
  })

  it('offers only the models the account can use', () => {
    const [first, ...rest] = allModels
    const some = apiAvailability(checked({ problem: 'models', missingModels: [first] }))
    expect(some).toMatchObject({ usable: true, models: rest })
    expect(usableModel(first, some)).toBe(rest[0])
    expect(apiAvailability(checked({ problem: 'models', missingModels: allModels }))).toMatchObject({ usable: false, fix: 'replace-key' })
  })

  it('keeps the preferred model when it can be used', () => {
    expect(usableModel(DEFAULT_ANALYSIS_MODEL, apiAvailability(checked({ ok: true })))).toBe(DEFAULT_ANALYSIS_MODEL)
  })
})

describe('suggestsKeyProblem', () => {
  it('recognises failures a bad key or lost connection would cause', () => {
    expect(suggestsKeyProblem({ status: 401 })).toBe(true)
    expect(suggestsKeyProblem({ status: 429 })).toBe(true)
    expect(suggestsKeyProblem(new Error('Connection error.'))).toBe(true)
    expect(suggestsKeyProblem(new Error('You exceeded your current quota'))).toBe(true)
  })

  it('ignores failures that say nothing about the key', () => {
    expect(suggestsKeyProblem(new Error('Diagram validation failed'))).toBe(false)
    expect(suggestsKeyProblem({ status: 400 })).toBe(false)
  })
})

describe('ApiKeyMonitor', () => {
  const ok: ApiKeyCheck = { ok: true, problem: null, message: 'Works.', missingModels: [] }
  const rejected: ApiKeyCheck = { ok: false, problem: 'rejected', message: 'Rejected.', missingModels: [] }

  it('starts as missing without a key and checking with one', () => {
    expect(new ApiKeyMonitor(() => null, () => undefined, async () => ok).current()).toEqual({ state: 'missing' })
    expect(new ApiKeyMonitor(() => 'sk-a', () => undefined, async () => ok).current()).toEqual({ state: 'checking' })
  })

  it('records the check and reports each change', async () => {
    const seen: string[] = []
    const monitor = new ApiKeyMonitor(() => 'sk-a', status => seen.push(status.state === 'checked' ? String(status.check.problem) : status.state), async () => rejected)
    await monitor.refresh()
    expect(monitor.current()).toMatchObject({ state: 'checked', check: { problem: 'rejected' } })
    expect(seen).toEqual(['checking', 'rejected'])
  })

  it('shares a check that is already running', async () => {
    let calls = 0
    const monitor = new ApiKeyMonitor(() => 'sk-a', () => undefined, async () => { calls++; return ok })
    await Promise.all([monitor.refresh(), monitor.refresh()])
    expect(calls).toBe(1)
  })

  it('does not let a check of an old key overwrite a newly saved one', async () => {
    let finish: (check: ApiKeyCheck) => void = () => undefined
    const monitor = new ApiKeyMonitor(() => 'sk-old', () => undefined, () => new Promise(resolve => { finish = resolve }))
    const pending = monitor.refresh()
    monitor.saved(ok)
    finish(rejected); await pending
    expect(monitor.current()).toMatchObject({ state: 'checked', check: { ok: true } })
  })

  it('reports a removed key as missing, ignoring a check still running for it', async () => {
    let finish: (check: ApiKeyCheck) => void = () => undefined
    const monitor = new ApiKeyMonitor(() => 'sk-a', () => undefined, () => new Promise(resolve => { finish = resolve }))
    const pending = monitor.refresh()
    monitor.removed()
    finish(ok); await pending
    expect(monitor.current()).toEqual({ state: 'missing' })
  })

  it('checks again after a failure that points at the key, and not after others', async () => {
    let calls = 0
    const monitor = new ApiKeyMonitor(() => 'sk-a', () => undefined, async () => { calls++; return ok })
    monitor.noteFailure(new Error('Diagram validation failed')); expect(calls).toBe(0)
    monitor.noteFailure({ status: 401 }); await monitor.refresh(); expect(calls).toBe(1)
  })

  it('records a request that failed for lack of credit at once, without a check', async () => {
    let calls = 0
    const monitor = new ApiKeyMonitor(() => 'sk-a', () => undefined, async () => { calls++; return ok })
    monitor.noteFailure({ status: 429, code: 'insufficient_quota', message: 'You exceeded your current quota.' })
    expect(monitor.current()).toMatchObject({ state: 'checked', check: { ok: false, problem: 'no-credit' } })
    expect(calls).toBe(0)
  })

  it('does not let a check that was running hide a lack of credit seen meanwhile', async () => {
    let finish: (check: ApiKeyCheck) => void = () => undefined
    const monitor = new ApiKeyMonitor(() => 'sk-a', () => undefined, () => new Promise(resolve => { finish = resolve }))
    const pending = monitor.refresh()
    monitor.noteFailure({ status: 429, code: 'insufficient_quota' })
    finish(ok); await pending
    expect(monitor.current()).toMatchObject({ state: 'checked', check: { problem: 'no-credit' } })
  })

  it('sends a test request only when asked to, or when the account was last seen without credit', async () => {
    const probes: boolean[] = []
    const monitor = new ApiKeyMonitor(() => 'sk-a', () => undefined, async (_key, probe) => { probes.push(probe); return ok })
    await monitor.refresh()
    await monitor.refresh({ probe: true })
    monitor.noteFailure({ status: 429, code: 'insufficient_quota' })
    await monitor.refresh()
    await monitor.refresh()
    expect(probes).toEqual([false, true, true, false])
    expect(monitor.current()).toMatchObject({ state: 'checked', check: { ok: true } })
  })

  it('turns a failing check into an error result', async () => {
    const monitor = new ApiKeyMonitor(() => 'sk-a', () => undefined, async () => { throw new Error('boom') })
    await monitor.refresh()
    expect(monitor.current()).toMatchObject({ state: 'checked', check: { ok: false, problem: 'error' } })
  })
})
