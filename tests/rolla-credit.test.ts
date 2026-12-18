import { describe, expect, it } from 'vitest'
import { RollaCredit } from '../src/main/rolla-credit'
import type { CreditStatus } from '../src/shared/credit'
import { apiAvailability, usableModel } from '../src/shared/api-key'
import { creditPercent } from '../src/shared/credit'

const account = (remaining: number, extra: Partial<{ usable: boolean; low: boolean; grantedMicros: number; email: string | null }> = {}) => ({ remainingMicros: remaining, grantedMicros: 500_000, usable: remaining > 0, low: remaining <= 100_000, email: null, ...extra })
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

/** A fake Rolla server: answers each path from a list, and records what it was sent. */
function server(routes: Record<string, Array<ReturnType<typeof json>>>) {
  const sent: Array<{ method: string; path: string; auth?: string; body?: unknown }> = []
  const fetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const path = url.replace('https://credits.test', '')
    sent.push({ method: init.method ?? 'GET', path, auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : undefined })
    const answers = routes[path] ?? []
    const answer = answers.length > 1 ? answers.shift()! : answers[0]
    if (!answer) throw new TypeError('fetch failed')
    return answer
  }
  return { sent, fetch }
}

function credit(routes: Parameters<typeof server>[0], saved: string | null = null) {
  const fake = server(routes)
  const statuses: CreditStatus[] = []
  const tokens: Array<string | null> = []
  const instance = new RollaCredit({
    url: 'https://credits.test/', device: async () => 'f'.repeat(64),
    loadToken: async () => saved, saveToken: async token => { tokens.push(token) },
    onChange: status => statuses.push(status), fetch: fake.fetch
  })
  return { instance, sent: fake.sent, statuses, tokens }
}

describe('RollaCredit', () => {
  it('is off without a server, and asks nothing', async () => {
    const instance = new RollaCredit({ url: null, device: async () => '', loadToken: async () => null, saveToken: async () => undefined, onChange: () => undefined, fetch: async () => { throw new Error('no') } })
    expect(instance.enabled()).toBe(false)
    expect(await instance.refresh()).toEqual({ state: 'off' })
  })

  it('starts a session on first use, saves its token, and reports the credit', async () => {
    const { instance, sent, tokens } = credit({ '/start': [json(200, { token: 'rolla_new', freeCredit: 'granted', account: account(500_000) })], '/account': [json(200, account(500_000))] })
    expect(await instance.session()).toEqual({ baseURL: 'https://credits.test/v1', token: 'rolla_new' })
    expect(sent[0]).toEqual({ method: 'POST', path: '/start', auth: undefined, body: { device: 'f'.repeat(64) } })
    expect(tokens).toEqual(['rolla_new'])
    expect(instance.current()).toMatchObject({ state: 'ready', account: { remainingMicros: 500_000 } })
  })

  it('uses a saved token without starting again', async () => {
    const { instance, sent } = credit({ '/account': [json(200, account(300_000))] }, 'rolla_saved')
    await instance.refresh()
    expect(sent).toEqual([{ method: 'GET', path: '/account', auth: 'Bearer rolla_saved', body: undefined }])
    expect(instance.current()).toMatchObject({ state: 'ready', account: { remainingMicros: 300_000 } })
  })

  it('starts a new session when the saved token is refused', async () => {
    const { instance, sent, tokens } = credit({ '/account': [json(401, { error: { code: 'invalid_api_key' } }), json(200, account(200_000))], '/start': [json(200, { token: 'rolla_new', account: account(200_000) })] }, 'rolla_old')
    await instance.refresh()
    expect(sent.map(request => `${request.method} ${request.path} ${request.auth ?? ''}`.trim())).toEqual(['GET /account Bearer rolla_old', 'POST /start', 'GET /account Bearer rolla_new'])
    expect(tokens).toEqual(['rolla_new'])
  })

  it('reports a server it cannot reach, and one that refuses, with its reason', async () => {
    const offline = credit({})
    await offline.instance.refresh()
    expect(offline.instance.current()).toEqual({ state: 'unreachable', message: expect.stringContaining('could not reach its server') })
    const limited = credit({ '/start': [json(429, { error: { code: 'rate_limit_exceeded', message: 'Too many sessions were started from this network.' } })] })
    await limited.instance.refresh()
    expect(limited.instance.current()).toEqual({ state: 'unreachable', message: 'Too many sessions were started from this network.' })
  })

  it('shows the credit as used up at once when a request says so', async () => {
    const { instance } = credit({ '/account': [json(200, account(5000))] }, 'rolla_saved')
    await instance.refresh()
    instance.noteFailure({ status: 402, code: 'credits_exhausted' })
    expect(instance.current()).toMatchObject({ state: 'ready', account: { remainingMicros: 0, usable: false } })
  })

  it('sends a request for the paid plan with the email given', async () => {
    const { instance, sent } = credit({ '/plan/interest': [json(200, { noted: true })] }, 'rolla_saved')
    await instance.askForPlan(' ada@example.com ')
    expect(sent).toEqual([{ method: 'POST', path: '/plan/interest', auth: 'Bearer rolla_saved', body: { email: 'ada@example.com' } }])
  })

  it('sends feedback without starting a session', async () => {
    const { instance, sent } = credit({ '/feedback': [json(200, { sent: true })] })
    await instance.sendFeedback({ message: ' Love it ', email: ' ada@example.com ', appVersion: '0.1.0', platform: 'darwin arm64' })
    expect(sent).toEqual([{ method: 'POST', path: '/feedback', auth: undefined, body: { message: 'Love it', email: 'ada@example.com', appVersion: '0.1.0', platform: 'darwin arm64' } }])
  })

  it('explains why feedback was not sent', async () => {
    const refused = credit({ '/feedback': [json(429, { error: { code: 'rate_limit_exceeded', message: 'You have sent a lot of feedback today. Try again tomorrow.' } })] })
    await expect(refused.instance.sendFeedback({ message: 'Hi', email: '', appVersion: '', platform: '' })).rejects.toThrow('Try again tomorrow')
    await expect(credit({}).instance.sendFeedback({ message: 'Hi', email: '', appVersion: '', platform: '' })).rejects.toThrow('could not reach its server')
  })
})

describe('free credit in what the app offers', () => {
  const ready = (remaining: number, extra = {}): CreditStatus => ({ state: 'ready', account: account(remaining, extra), checkedAt: '2026-12-18T00:00:00Z' })
  const noKey = { state: 'missing' } as const

  it('offers everything on free credit while some is left, with Luna only', () => {
    expect(apiAvailability(noKey, ready(400_000))).toMatchObject({ usable: true, source: 'credit', message: null, models: ['gpt-5.6-luna'] })
    expect(apiAvailability(noKey, { state: 'starting' })).toMatchObject({ usable: true, source: 'credit', models: ['gpt-5.6-luna'] })
    expect(usableModel('gpt-5.6-terra', apiAvailability(noKey, ready(400_000)))).toBe('gpt-5.6-luna')
    expect(apiAvailability({ state: 'checking' }, ready(400_000)).models).toContain('gpt-5.6-terra')
  })

  it('asks how to pay when the credit is used up, or was never given', () => {
    expect(apiAvailability(noKey, ready(0))).toMatchObject({ usable: false, fix: 'set-up-access', message: expect.stringContaining('free credit is used up') })
    expect(apiAvailability(noKey, ready(0, { grantedMicros: 0 }))).toMatchObject({ usable: false, fix: 'set-up-access', message: expect.stringContaining('not available on this Mac') })
  })

  it('offers to check again when the server cannot be reached', () => {
    expect(apiAvailability(noKey, { state: 'unreachable', message: 'No server.' })).toMatchObject({ usable: false, fix: 'check-again', message: 'No server. Or use your own API key.' })
  })

  it('uses a saved key whatever the credit', () => {
    expect(apiAvailability({ state: 'checking' }, ready(0))).toMatchObject({ usable: true, source: 'own-key' })
  })

  it('asks how to pay when this build has no free credit', () => {
    expect(apiAvailability(noKey)).toMatchObject({ usable: false, source: null, fix: 'set-up-access' })
  })

  it('works out the share left for the meter', () => {
    expect(creditPercent(account(500_000))).toBe(100)
    expect(creditPercent(account(99_999))).toBe(19)
    expect(creditPercent(account(-10))).toBe(0)
    expect(creditPercent(account(0, { grantedMicros: 0 }))).toBe(0)
  })
})
