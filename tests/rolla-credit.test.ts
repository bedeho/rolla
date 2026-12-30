import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { creditsServerUrl, isTestCopy, RollaCredit } from '../src/main/rolla-credit'
import type { CreditStatus } from '../src/shared/credit'
import { apiAvailability, usableModel } from '../src/shared/api-key'
import { DEFAULT_ANALYSIS_MODEL, QUIZ_MODEL, WATCH_QUIZ_MODEL } from '../src/shared/models'
import { creditPercent, creditReturn, creditSummary, creditWaitText, type FreeCreditWait } from '../src/shared/credit'

const account = (remaining: number, extra: Partial<{ usable: boolean; low: boolean; grantedMicros: number; email: string | null; freeCreditWait: FreeCreditWait | null }> = {}) => ({ remainingMicros: remaining, grantedMicros: 500_000, usable: remaining > 0, low: remaining <= 100_000, email: null, ...extra })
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
    expect(offline.instance.current()).toEqual({ state: 'unreachable', message: expect.stringContaining('could not reach its server'), retrying: true })
    const limited = credit({ '/start': [json(429, { error: { code: 'rate_limit_exceeded', message: 'Too many sessions were started from this network.' } })] })
    await limited.instance.refresh()
    expect(limited.instance.current()).toEqual({ state: 'unreachable', message: 'Too many sessions were started from this network.', refused: true })
  })

  it('shows the credit as used up at once when a request says so', async () => {
    const { instance } = credit({ '/account': [json(200, account(5000))] }, 'rolla_saved')
    await instance.refresh()
    instance.noteFailure({ status: 402, code: 'credits_exhausted' })
    expect(instance.current()).toMatchObject({ state: 'ready', account: { remainingMicros: 0, usable: false } })
  })

  describe('when it cannot get through', () => {
    afterEach(() => { vi.useRealTimers() })
    /** A server that answers nothing until `up`, and a RollaCredit asking it. */
    function flaky(wanted?: () => boolean, failure: () => Error = () => new TypeError('fetch failed')) {
      vi.useFakeTimers({ now: Date.parse('2026-12-29T15:00:00Z') })
      const world = { up: false, tries: 0 }
      const statuses: CreditStatus[] = []
      const instance = new RollaCredit({
        url: 'https://credits.test', device: async () => 'd', loadToken: async () => null, saveToken: async () => undefined, wanted,
        onChange: status => statuses.push(status),
        fetch: async url => {
          if (!world.up) { world.tries++; throw failure() }
          return json(200, url.endsWith('/start') ? { token: 'rolla_new', account: account(500_000) } : account(500_000))
        }
      })
      return { instance, statuses, world }
    }

    it('tries again a few times before it counts as failed, and gets the credit once it can', async () => {
      const { instance, statuses, world } = flaky()
      await instance.refresh()
      expect(instance.current()).toMatchObject({ state: 'unreachable', retrying: true })
      await vi.advanceTimersByTimeAsync(3_000)
      expect(world.tries).toBe(2)
      expect(instance.current()).toMatchObject({ state: 'unreachable', retrying: true })
      await vi.advanceTimersByTimeAsync(6_000)
      expect(world.tries).toBe(3)
      expect(instance.current()).toMatchObject({ state: 'unreachable' })
      expect(instance.current()).not.toHaveProperty('retrying')
      // It goes on quietly: never back to "starting", which the app takes for credit it can use.
      expect(statuses.filter(status => status.state === 'starting')).toHaveLength(1)
      world.up = true
      await vi.advanceTimersByTimeAsync(30_000)
      expect(instance.current()).toMatchObject({ state: 'ready', account: { remainingMicros: 500_000 } })
      expect(vi.getTimerCount()).toBe(0)
    })

    it('slows down to a try every five minutes', async () => {
      const { instance, world } = flaky()
      await instance.refresh()
      await vi.advanceTimersByTimeAsync(3_000 + 6_000 + 30_000 + 60_000)
      expect(world.tries).toBe(5)
      await vi.advanceTimersByTimeAsync(299_000)
      expect(world.tries).toBe(5)
      await vi.advanceTimersByTimeAsync(1_000 + 300_000)
      expect(world.tries).toBe(7)
    })

    it('counts a try that timed out as failed at once', async () => {
      const { instance } = flaky(undefined, () => new DOMException('Timed out', 'TimeoutError'))
      await instance.refresh()
      expect(instance.current()).toMatchObject({ state: 'unreachable' })
      expect(instance.current()).not.toHaveProperty('retrying')
    })

    it('leaves the server alone once a key pays', async () => {
      let hasKey = false
      const { instance, world } = flaky(() => !hasKey)
      await instance.refresh()
      hasKey = true
      await vi.advanceTimersByTimeAsync(3_600_000)
      expect(world.tries).toBe(1)
    })
  })

  describe('while free credit is on its way', () => {
    afterEach(() => { vi.useRealTimers() })
    const NOW = Date.parse('2026-12-21T15:00:00Z')
    const HOUR = 3_600_000
    const waiting = (at: number) => account(0, { grantedMicros: 0, usable: false, freeCreditWait: { reason: 'daily-budget', at } })

    it('asks again when the wait is over, and says the credit has arrived', async () => {
      vi.useFakeTimers({ now: NOW })
      const { instance, sent } = credit({ '/account': [json(200, waiting(NOW + 30 * 60_000)), json(200, { ...account(500_000), freeCreditWait: null, freeCreditGiven: true }), json(200, account(480_000))] }, 'rolla_saved')
      await instance.refresh()
      expect(instance.current()).toMatchObject({ state: 'ready', account: { grantedMicros: 0 } })
      await vi.advanceTimersByTimeAsync(29 * 60_000)
      expect(sent).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(2 * 60_000)
      expect(sent).toHaveLength(2)
      expect(instance.current()).toMatchObject({ state: 'ready', arrived: true, account: { remainingMicros: 500_000 } })
      expect(instance.current()).not.toHaveProperty('account.freeCreditGiven')
      // Said once: after the next answer, and with nothing left to wait for, it stops asking.
      await instance.refresh()
      expect(instance.current()).not.toHaveProperty('arrived')
      await vi.advanceTimersByTimeAsync(5 * HOUR)
      expect(sent).toHaveLength(3)
    })

    it('asks at least hourly during a long wait, and again a while after a check that failed', async () => {
      vi.useFakeTimers({ now: NOW })
      const { instance, sent } = credit({ '/account': [json(200, waiting(NOW + 20 * HOUR)), json(500, { error: { message: 'Down.' } }), json(200, waiting(NOW + 20 * HOUR))] }, 'rolla_saved')
      await instance.refresh()
      await vi.advanceTimersByTimeAsync(HOUR)
      expect(sent).toHaveLength(2)
      expect(instance.current()).toMatchObject({ state: 'unreachable' })
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(sent).toHaveLength(3)
      expect(instance.current()).toMatchObject({ state: 'ready', account: { freeCreditWait: { at: NOW + 20 * HOUR } } })
    })

    it('counts credit found on an account seen waiting as arrived, though the server did not say', async () => {
      vi.useFakeTimers({ now: NOW })
      const { instance } = credit({ '/account': [json(200, waiting(NOW + HOUR)), json(200, account(500_000))] }, 'rolla_saved')
      await instance.refresh()
      await instance.refresh()
      expect(instance.current()).toMatchObject({ arrived: true })
    })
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
  const ready = (remaining: number, extra = {}): Extract<CreditStatus, { state: 'ready' }> => ({ state: 'ready', account: account(remaining, extra), checkedAt: '2026-12-18T00:00:00Z' })
  const noKey = { state: 'missing' } as const

  it('offers everything on free credit while some is left: chat on Terra 6.1, the rest on Luna', () => {
    expect(apiAvailability(noKey, ready(400_000))).toMatchObject({ usable: true, source: 'credit', message: null, models: ['gpt-5.6-luna', 'gpt-6.1-terra'] })
    expect(apiAvailability(noKey, { state: 'starting' })).toMatchObject({ usable: true, source: 'credit', models: ['gpt-5.6-luna', 'gpt-6.1-terra'] })
    expect(usableModel(DEFAULT_ANALYSIS_MODEL, apiAvailability(noKey, ready(400_000)))).toBe('gpt-6.1-terra')
    for (const model of [QUIZ_MODEL, WATCH_QUIZ_MODEL]) expect(usableModel(model, apiAvailability(noKey, ready(400_000)))).toBe('gpt-5.6-luna')
    expect(apiAvailability({ state: 'checking' }, ready(400_000)).models).toContain('gpt-5.6-terra')
  })

  it('asks how to pay when the credit is used up, or was never given', () => {
    expect(apiAvailability(noKey, ready(0))).toMatchObject({ usable: false, fix: 'set-up-access', message: expect.stringContaining('free credit is used up') })
    expect(apiAvailability(noKey, ready(0, { grantedMicros: 0 }))).toMatchObject({ usable: false, fix: 'set-up-access', message: expect.stringContaining('not available on this Mac') })
  })

  it('says when free credit that is on its way arrives, and offers the own key meanwhile', () => {
    const now = new Date(2026, 11, 21, 15, 0).getTime()
    // apiAvailability reads the clock itself, so it has to stand at `now` too.
    vi.useFakeTimers({ now, toFake: ['Date'] })
    onTestFinished(() => { vi.useRealTimers() })
    const wait = (reason: FreeCreditWait['reason'], at: number) => ready(0, { grantedMicros: 0, usable: false, freeCreditWait: { reason, at } })
    const tomorrow = new Date(2026, 11, 22, 14, 17).getTime()
    expect(apiAvailability(noKey, wait('daily-budget', tomorrow))).toMatchObject({ usable: false, source: 'credit', fix: 'wait-for-credit', message: expect.stringContaining('Today’s free credit has all been given out. Yours arrives by itself after') })
    expect(creditWaitText({ reason: 'network-limit', at: tomorrow }, now)).toMatch(/^Free credit has already gone to several new computers on your network today\. Yours arrives by itself after .+ tomorrow\.$/)
    // Rounded up to five minutes, and named by day.
    expect(creditReturn(new Date(2026, 11, 21, 18, 1).getTime(), now).short).toBe('later today')
    expect(creditReturn(tomorrow, now)).toEqual({ short: 'tomorrow', long: `after ${new Date(2026, 11, 22, 14, 20).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} tomorrow` })
    expect(creditReturn(new Date(2026, 11, 23, 9, 0).getTime(), now)).toMatchObject({ short: 'Wednesday' })
    expect(creditReturn(now + 60_000, now)).toEqual({ short: 'soon', long: 'in a few minutes' })
    // A server older than the wait, or credit that is off, still reads as before.
    expect(apiAvailability(noKey, ready(0, { grantedMicros: 0, freeCreditWait: null })).fix).toBe('set-up-access')
  })

  it('sums the credit up for the top bar, whatever state it is in', () => {
    const now = new Date(2026, 11, 21, 15, 0).getTime()
    expect(creditSummary(ready(312_400), now)).toMatchObject({ tone: 'plain', short: '62%', long: '62% left', text: expect.stringContaining('does not refill'), fix: null })
    expect(creditSummary(ready(60_000), now)).toMatchObject({ tone: 'low', short: '12%', long: '12% left', text: expect.stringContaining('Running low') })
    // What is left can be too little for another request: that is used up, not "1% left".
    expect(creditSummary(ready(6_000, { usable: false }), now)).toMatchObject({ tone: 'empty', short: 'Used up', long: 'Used up', text: expect.stringContaining('Add your own OpenAI key') })
    // Never given is not the same as used up.
    expect(creditSummary(ready(0, { grantedMicros: 0 }), now)).toMatchObject({ tone: 'empty', short: 'Not available' })
    const wait = { reason: 'daily-budget' as const, at: new Date(2026, 11, 22, 14, 17).getTime() }
    expect(creditSummary(ready(0, { grantedMicros: 0, freeCreditWait: wait }), now)).toEqual({ tone: 'wait', short: 'Arrives tomorrow', long: 'Arrives tomorrow', text: creditWaitText(wait, now), fix: null })
    // No amount is known in these, so none is shown.
    expect(creditSummary({ state: 'starting' }, now)).toMatchObject({ tone: 'plain', short: '', long: '', fix: null })
    expect(creditSummary({ state: 'unreachable', message: 'No server.' }, now)).toMatchObject({ short: 'Offline', text: 'No server.', fix: 'check-again' })
    expect(creditSummary({ state: 'sign-in-required', message: 'Linked to an email.' }, now)).toMatchObject({ short: 'Sign in', text: 'Linked to an email.', fix: 'sign-in' })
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

describe('creditsServerUrl', () => {
  it('uses ROLLA_CREDITS_URL over the built-in address, and the built-in one otherwise', () => {
    expect(creditsServerUrl('http://127.0.0.1:8787', 'https://credits.example', false)).toBe('http://127.0.0.1:8787')
    expect(creditsServerUrl(undefined, 'https://credits.example', false)).toBe('https://credits.example')
    expect(creditsServerUrl('', 'https://credits.example', false)).toBe('https://credits.example')
    expect(creditsServerUrl(undefined, undefined, false)).toBeNull()
  })

  it('keeps a test copy off the built-in address, the live server, unless it is given one', () => {
    expect(creditsServerUrl(undefined, 'https://credits.example', true)).toBeNull()
    expect(creditsServerUrl('http://127.0.0.1:8787', 'https://credits.example', true)).toBe('http://127.0.0.1:8787')
  })

  it('knows a test copy by how it was started', () => {
    expect(isTestCopy(true, {})).toBe(false)
    expect(isTestCopy(true, { CI: 'false' })).toBe(false)
    expect(isTestCopy(false, {})).toBe(true)
    expect(isTestCopy(true, { CI: 'true' })).toBe(true)
    expect(isTestCopy(true, { ROLLA_USER_DATA_DIR: '/tmp/x' })).toBe(true)
    // Every script that launches the app gives it a data folder of its own.
    expect(readFileSync(join(__dirname, '..', 'scripts', 'smoke.cjs'), 'utf8')).toContain('process.env.ROLLA_USER_DATA_DIR = userData')
    for (const script of ['smoke-app.mjs', 'update-test.mjs']) expect(readFileSync(join(__dirname, '..', 'scripts', script), 'utf8')).toMatch(/env = \{ \.\.\.process\.env, ROLLA_USER_DATA_DIR: /)
  })

  it('turns credit off with "off", even when an address is built in', () => {
    expect(creditsServerUrl('off', 'https://credits.example', false)).toBeNull()
    expect(creditsServerUrl(' OFF ', 'https://credits.example', false)).toBeNull()
    expect(new RollaCredit({ url: creditsServerUrl('off', 'https://credits.example', false), device: async () => 'd', loadToken: async () => null, saveToken: async () => {}, onChange: () => {} }).enabled()).toBe(false)
  })
})
