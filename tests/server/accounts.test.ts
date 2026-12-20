import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../server/src/config'
import { device, shippedEnv, testServer } from './harness'

const error = async (response: Response) => (await response.json() as { error: { code: string } }).error.code
type Started = { token: string; freeCredit: string; account: { remainingMicros: number; grantedMicros: number; usable: boolean; low: boolean } }
const startAs = async (server: ReturnType<typeof testServer>, name: string, ip?: string) => (await server.call('POST', '/start', { body: { device: device(name) }, ip })).json() as Promise<Started>

describe('settings', () => {
  it('reads every number from the environment, as shipped in wrangler.toml', () => {
    const config = loadConfig(shippedEnv())
    expect(config).toMatchObject({ freeCreditMicros: 500_000, freeCreditDailyBudgetMicros: 10_000_000, lowCreditPercent: 20, markupPercent: 0, minBalanceMicros: 1000, requestHoldMs: 900_000 })
    expect(config.prices).toEqual([
      {
        model: 'claude-haiku-5-5', input_micros_per_mtok: 100_000, cached_input_micros_per_mtok: 10_000, cache_write_micros_per_mtok: 125_000, output_micros_per_mtok: 500_000,
        long_prompt: { above_tokens: 100_000, input_micros_per_mtok: 500_000, cached_input_micros_per_mtok: 50_000, cache_write_micros_per_mtok: 625_000, output_micros_per_mtok: 2_500_000 }
      },
      // Without a cacheWrite price, writing the cache costs what input does.
      { model: 'gpt-5.6-luna', input_micros_per_mtok: 200_000, cached_input_micros_per_mtok: 20_000, cache_write_micros_per_mtok: 200_000, output_micros_per_mtok: 1_200_000 }
    ])
    expect(config.creditModels).toEqual({ openai: { model: 'gpt-5.6-luna', effort: 'medium' }, anthropic: { model: 'claude-haiku-5-5', effort: 'medium' } })
  })

  it('refuses to start with a setting missing or malformed, naming each one', () => {
    const rest = { ...shippedEnv() }
    delete rest.FREE_CREDIT_USD
    expect(() => loadConfig(rest)).toThrow(/FREE_CREDIT_USD is missing/)
    expect(() => loadConfig({ ...shippedEnv(), MAX_CONCURRENT_REQUESTS: '0', MARKUP_PERCENT: 'lots' })).toThrow(/MARKUP_PERCENT is missing or not a number; MAX_CONCURRENT_REQUESTS must be at least 1/)
    expect(() => loadConfig({ ...shippedEnv(), MODEL_PRICES_USD_PER_MTOK: '{"gpt-x": {"input": 1}}' })).toThrow(/gpt-x.cachedInput/)
    expect(() => loadConfig({ ...shippedEnv(), MODEL_PRICES_USD_PER_MTOK: 'not json' })).toThrow(/not valid JSON/)
    expect(() => loadConfig({ ...shippedEnv(), MODEL_PRICES_USD_PER_MTOK: '{"claude-x": {"input": 1, "cachedInput": 0.1, "output": 5, "longPrompt": {"input": 2, "cachedInput": 0.2, "output": 10}}}' })).toThrow(/claude-x.longPrompt.aboveTokens/)
  })

  it('refuses credit models that are unpriced, from the wrong provider, or with an effort the provider does not take', () => {
    const credit = (table: unknown) => ({ ...shippedEnv(), CREDIT_MODELS: JSON.stringify(table) })
    const haiku = { model: 'claude-haiku-5-5', effort: 'medium' }
    expect(() => loadConfig(credit({ openai: { model: 'gpt-5.6-terra', effort: 'low' }, anthropic: haiku }))).toThrow(/openai.model gpt-5.6-terra has no price/)
    expect(() => loadConfig(credit({ openai: { model: 'claude-haiku-5-5', effort: 'low' }, anthropic: haiku }))).toThrow(/openai.model claude-haiku-5-5 is not a openai model/)
    expect(() => loadConfig(credit({ openai: { model: 'gpt-5.6-luna', effort: 'max' }, anthropic: haiku }))).toThrow(/openai.effort must be one of/)
    expect(() => loadConfig(credit({ openai: { model: 'gpt-5.6-luna', effort: 'low' } }))).toThrow(/anthropic.model is missing/)
    expect(() => loadConfig(credit({ openai: { model: 'gpt-5.6-luna', effort: 'low' }, anthropic: haiku, gemini: haiku }))).toThrow(/gemini is not a provider/)
    const rest = { ...shippedEnv() }
    delete rest.CREDIT_MODELS
    expect(() => loadConfig(rest)).toThrow(/CREDIT_MODELS is missing/)
  })
})

describe('starting on a device', () => {
  it('creates an account the first time, with free credit and a session', async () => {
    const server = testServer()
    const result = await startAs(server, 'ada')
    expect(result).toMatchObject({ freeCredit: 'granted', account: { remainingMicros: 500_000, grantedMicros: 500_000, usable: true, low: false } })
    expect(result.token).toMatch(/^rolla_[0-9a-f]{64}$/)
    const account = server.account('ada')
    expect(server.ledger(account.id)).toEqual([{ kind: 'signup_grant', delta: 500_000, ref: `signup:${account.id}` }])
    expect(JSON.stringify(server.raw.prepare('SELECT * FROM sessions').all())).not.toContain(result.token)
  })

  it('finds the same account again after a reinstall, without more credit, and ends the old session', async () => {
    const server = testServer()
    const first = await startAs(server, 'ada')
    const second = await startAs(server, 'ada')
    expect(second).toMatchObject({ freeCredit: 'already-given', account: { remainingMicros: 500_000 } })
    expect(server.ledger(server.account('ada').id)).toHaveLength(1)
    expect((await server.call('GET', '/account', { token: first.token })).status).toBe(401)
    expect((await server.call('GET', '/account', { token: second.token })).status).toBe(200)
  })

  it('uses the amount of free credit set in the environment', async () => {
    const server = testServer({}, { FREE_CREDIT_USD: '1.25' })
    expect((await startAs(server, 'ada')).account.remainingMicros).toBe(1_250_000)
  })

  it('gives free credit to only a few new devices from one network address a day', async () => {
    const server = testServer()
    const results: string[] = []
    for (const name of ['a', 'b', 'c', 'd']) results.push((await startAs(server, name)).freeCredit)
    expect(results).toEqual(['granted', 'granted', 'granted', 'unavailable'])
    expect((await startAs(server, 'e', '198.51.100.7')).freeCredit).toBe('granted')
    // The fourth device gets its credit when it starts again the next day.
    server.advance(25 * 3_600_000)
    expect(await startAs(server, 'd')).toMatchObject({ freeCredit: 'granted', account: { remainingMicros: 500_000 } })
  })

  it('stops giving free credit when the day\'s budget is reached, and tells the owner once', async () => {
    const server = testServer({}, { FREE_CREDIT_DAILY_BUDGET_USD: '1', FREE_CREDIT_PER_IP_PER_DAY: '100' })
    const results: string[] = []
    for (const name of ['a', 'b', 'c', 'd']) results.push((await startAs(server, name)).freeCredit)
    await server.settle()
    expect(results).toEqual(['granted', 'granted', 'budget-reached', 'budget-reached'])
    expect(server.alerts.map(alert => alert.subject)).toEqual(["Rolla: today's free credit is used up"])
  })

  it('limits how often one network address starts sessions', async () => {
    const server = testServer({}, { STARTS_PER_IP_PER_HOUR: '2' })
    await startAs(server, 'a'); await startAs(server, 'b')
    const third = await server.call('POST', '/start', { body: { device: device('c') } })
    expect([third.status, await error(third)]).toEqual([429, 'rate_limit_exceeded'])
  })

  it('refuses a device id that is not a hash', async () => {
    const response = await testServer().call('POST', '/start', { body: { device: 'my-mac' } })
    expect([response.status, await error(response)]).toEqual([400, 'invalid_device'])
  })
})

describe('the account', () => {
  it('refuses requests without a valid token, with the code the app knows from OpenAI', async () => {
    const server = testServer()
    for (const token of [undefined, 'sk-openai-key', `rolla_${'0'.repeat(64)}`]) {
      const response = await server.call('GET', '/account', { token })
      expect([response.status, await error(response)]).toEqual([401, 'invalid_api_key'])
    }
  })

  it('says when the credit is running low, and when it is used up', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const view = async () => (await server.call('GET', '/account', { token })).json()
    server.raw.prepare('UPDATE accounts SET credit_micros = 100001').run()
    expect(await view()).toMatchObject({ remainingMicros: 100_001, low: false, usable: true })
    server.raw.prepare('UPDATE accounts SET credit_micros = 100000').run()
    expect(await view()).toMatchObject({ low: true, usable: true })
    server.raw.prepare('UPDATE accounts SET credit_micros = -50').run()
    expect(await view()).toMatchObject({ remainingMicros: 0, low: true, usable: false })
  })

  it('answers 404 for an address that does not exist', async () => {
    expect((await testServer().call('GET', '/nothing')).status).toBe(404)
  })
})

describe('asking for the paid plan', () => {
  it('records the interest and emails the owner once, with what helps decide', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 120000').run()
    expect(await (await server.call('POST', '/plan/interest', { token, body: {} })).json()).toEqual({ noted: true })
    expect((await server.call('POST', '/plan/interest', { token, body: {} })).status).toBe(200)
    expect(server.alerts).toHaveLength(1)
    expect(server.alerts[0].subject).toBe('Someone asked for the Rolla plan')
    expect(server.alerts[0].text).toContain('Email: not given')
    expect(server.alerts[0].text).toContain('Free credit used: $0.38 of $0.50')
  })

  it('sends one more alert when the person adds an email address later', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    await server.call('POST', '/plan/interest', { token, body: {} })
    await server.call('POST', '/plan/interest', { token, body: { email: ' Ada@Example.com ' } })
    await server.call('POST', '/plan/interest', { token, body: { email: 'other@example.com' } })
    expect(server.alerts.map(alert => alert.text.split('\n')[2])).toEqual(['Email: not given', 'Email: ada@example.com'])
    expect(server.raw.prepare('SELECT email FROM plan_interest').all()).toEqual([{ email: 'ada@example.com' }])
  })

  it('refuses an address that cannot be an email', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const response = await server.call('POST', '/plan/interest', { token, body: { email: 'not an email' } })
    expect([response.status, await error(response)]).toEqual([400, 'invalid_email'])
    expect(server.alerts).toHaveLength(0)
  })

  it('stops alerting about many accounts from one network address', async () => {
    const server = testServer({}, { PLAN_INTEREST_PER_IP_PER_DAY: '1', FREE_CREDIT_PER_IP_PER_DAY: '10' })
    for (const name of ['a', 'b']) {
      const token = await server.startDevice(name)
      expect((await server.call('POST', '/plan/interest', { token, body: {} })).status).toBe(200)
    }
    expect(server.alerts).toHaveLength(1)
  })

  it('tries the alert again next time when the email could not be sent', async () => {
    let fail = true
    const sent: string[] = []
    const server = testServer({ sendAlert: async subject => { if (fail) throw new Error('mail down'); sent.push(subject) } })
    const token = await server.startDevice('ada')
    await server.call('POST', '/plan/interest', { token, body: {} })
    fail = false
    server.raw.prepare('DELETE FROM plan_interest').run()
    await server.call('POST', '/plan/interest', { token, body: {} })
    expect(sent).toEqual(['Someone asked for the Rolla plan'])
  })
})
