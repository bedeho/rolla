import { describe, expect, it } from 'vitest'
import { apiAvailability, type ApiKeyCheck, type ApiKeyStatus } from '../src/shared/api-key'
import type { CreditAccount, CreditStatus } from '../src/shared/credit'
import { ANALYSIS_MODELS } from '../src/shared/models'
import { payStep } from '../src/shared/setup-pay'

const now = new Date(2026, 11, 29, 15, 0).getTime()
const noKey: ApiKeyStatus = { state: 'missing' }
const key = (check: Partial<ApiKeyCheck>): ApiKeyStatus => ({ state: 'checked', check: { ok: false, problem: null, message: 'x', missingModels: [], ...check }, checkedAt: '' })
const ready = (account: Partial<CreditAccount>): CreditStatus => ({ state: 'ready', checkedAt: '', account: { remainingMicros: 0, grantedMicros: 500_000, usable: false, low: false, email: 'ada@example.com', handle: 'ada', freeCreditWait: null, ...account } })
const step = (keyStatus: ApiKeyStatus, credit: CreditStatus) => payStep(apiAvailability(keyStatus, credit), keyStatus, credit, now)

describe('the step where answers get paid for', () => {
  it('asks someone with neither an account nor a key to sign up', () => {
    expect(step(noKey, { state: 'signed-out' })).toEqual({ state: 'sign-up' })
    expect(step(noKey, { state: 'needs-handle', email: 'ada@example.com' })).toEqual({ state: 'sign-up' })
  })

  it('looks the credit up first, and says when it is waiting for a connection', () => {
    expect(step(noKey, { state: 'starting' })).toEqual({ state: 'getting', waiting: false })
    expect(step(noKey, { state: 'unreachable', message: 'No server.', retrying: true })).toEqual({ state: 'getting', waiting: true })
  })

  it('is done once credit has come, or a key is saved', () => {
    expect(step(noKey, ready({ usable: true, remainingMicros: 415_000 }))).toEqual({ state: 'paid', by: 'credit', detail: '@ada · 83% left' })
    expect(step(key({ ok: true }), { state: 'unreachable', message: 'No server.' })).toEqual({ state: 'paid', by: 'own-key', detail: 'Saved and working' })
    expect(step(key({ ok: true }), { state: 'signed-out' })).toMatchObject({ state: 'paid', by: 'own-key' })
    expect(step({ state: 'checking' }, { state: 'starting' })).toMatchObject({ state: 'paid', by: 'own-key' })
  })

  it('offers both ways to pay once credit could not be had', () => {
    const addKey = { name: 'Your OpenAI key', state: 'OpenAI bills you', action: 'add-key' }
    expect(step(noKey, { state: 'unreachable', message: 'No server.' })).toEqual({ state: 'choose', credit: { name: 'Free credit', state: 'No connection', action: 'try-again' }, key: addKey, main: 'credit' })
    expect(step(noKey, { state: 'unreachable', message: 'Down.', refused: true })).toMatchObject({ credit: { state: 'Not available right now', action: 'try-again' }, main: 'credit' })
    expect(step(noKey, ready({}))).toMatchObject({ credit: { state: 'Used up', action: null }, key: addKey, main: 'key' })
    expect(step(noKey, ready({ grantedMicros: 0 }))).toMatchObject({ credit: { state: 'Already used with this email', action: null }, main: 'key' })
  })

  it('presses nobody to add a key while credit is on its way', () => {
    const at = Date.now() + 24 * 3_600_000
    expect(step(noKey, ready({ grantedMicros: 0, freeCreditWait: { reason: 'daily-budget', at } }))).toMatchObject({ credit: { state: expect.stringMatching(/^Arrives /), action: null }, key: { action: 'add-key' }, main: null })
  })

  it('says what is wrong with a saved key, and leaves credit out, which it takes the place of', () => {
    const offline: CreditStatus = { state: 'unreachable', message: 'No server.' }
    expect(step(key({ problem: 'rejected' }), offline)).toEqual({ state: 'choose', credit: null, key: { name: 'Your OpenAI key', state: 'Rejected by OpenAI', action: 'replace-key' }, main: 'key' })
    expect(step(key({ problem: 'no-credit' }), offline)).toMatchObject({ key: { state: 'No credit left', action: 'add-credit' } })
    expect(step(key({ problem: 'unreachable' }), offline)).toMatchObject({ key: { state: 'Can’t reach OpenAI', action: 'try-again' } })
    expect(step(key({ problem: 'models', missingModels: [...ANALYSIS_MODELS] }), offline)).toMatchObject({ key: { state: 'Can’t use the models Rolla needs', action: 'replace-key' } })
  })

  it('offers only a key where the build has no free credit', () => {
    expect(step(noKey, { state: 'off' })).toMatchObject({ state: 'choose', credit: null, key: { action: 'add-key' }, main: 'key' })
  })
})
