import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../server/src/config'
import { CHART_AGENT_EFFORT, CHART_AGENT_MODEL, CREDIT_CHAT_MODEL, CREDIT_MODEL, DEFAULT_REASONING_EFFORT } from '../../src/shared/models'
import { networkOf, type Database, type Statement } from '../../server/src/db'
import { device, shippedEnv, testServer } from './harness'

const error = async (response: Response) => (await response.json() as { error: { code: string } }).error.code
type Wait = { reason: string; at: number } | null
type Started = { token: string; freeCredit: string; account: { remainingMicros: number; grantedMicros: number; usable: boolean; low: boolean; freeCreditWait: Wait } }
type AccountReply = Started['account'] & { freeCreditGiven?: boolean }
const startAs = async (server: ReturnType<typeof testServer>, name: string, ip?: string) => (await server.call('POST', '/start', { body: { device: device(name) }, ip })).json() as Promise<Started>

describe('settings', () => {
  it('reads every number from the environment, as shipped in wrangler.toml', () => {
    const config = loadConfig(shippedEnv())
    expect(config).toMatchObject({ freeCreditMicros: 1_000_000, freeCreditDailyBudgetMicros: 10_000_000, lowCreditPercent: 20, markupPercent: 0, minBalanceMicros: 1000, requestHoldMs: 900_000 })
    expect(config.prices).toEqual([
      { model: 'gpt-5.6-luna', input_micros_per_mtok: 200_000, cached_input_micros_per_mtok: 20_000, output_micros_per_mtok: 1_200_000 },
      {
        model: 'gpt-6.1-terra', input_micros_per_mtok: 1_000_000, cached_input_micros_per_mtok: 50_000, cache_write_micros_per_mtok: 1_250_000, output_micros_per_mtok: 5_000_000,
        long_prompt: { above_tokens: 272_000, input_micros_per_mtok: 2_000_000, cached_input_micros_per_mtok: 100_000, cache_write_micros_per_mtok: 2_500_000, output_micros_per_mtok: 7_500_000 }
      },
      { model: 'gpt-6.2-sol', input_micros_per_mtok: 2_000_000, cached_input_micros_per_mtok: 100_000, cache_write_micros_per_mtok: 2_500_000, output_micros_per_mtok: 10_000_000 }
    ])
    // The app names the same models in what it asks for.
    expect(config.creditModel).toEqual({ model: CREDIT_MODEL, effort: DEFAULT_REASONING_EFFORT })
    expect(config.creditChatModel).toEqual({ model: CREDIT_CHAT_MODEL, effort: DEFAULT_REASONING_EFFORT })
    expect(config.creditChartModel).toEqual({ model: CHART_AGENT_MODEL, effort: CHART_AGENT_EFFORT })
  })

  it('refuses to start with a setting missing or malformed, naming each one', () => {
    const rest = { ...shippedEnv() }
    delete rest.FREE_CREDIT_USD
    expect(() => loadConfig(rest)).toThrow(/FREE_CREDIT_USD is missing/)
    expect(() => loadConfig({ ...shippedEnv(), MAX_CONCURRENT_REQUESTS: '0', MARKUP_PERCENT: 'lots' })).toThrow(/MARKUP_PERCENT is missing or not a number; MAX_CONCURRENT_REQUESTS must be at least 1/)
    expect(() => loadConfig({ ...shippedEnv(), MODEL_PRICES_USD_PER_MTOK: '{"gpt-x": {"input": 1}}' })).toThrow(/gpt-x.cachedInput/)
    expect(() => loadConfig({ ...shippedEnv(), MODEL_PRICES_USD_PER_MTOK: 'not json' })).toThrow(/not valid JSON/)
    expect(() => loadConfig({ ...shippedEnv(), MODEL_PRICES_USD_PER_MTOK: '{"gpt-x": {"input": 1, "cachedInput": 0.1, "output": 5, "longPrompt": {"input": 2, "cachedInput": 0.2, "output": 10}}}' })).toThrow(/gpt-x.longPrompt.aboveTokens/)
  })

  it('refuses a credit model that is unpriced, or with an effort OpenAI does not take', () => {
    const credit = (choice: unknown) => ({ ...shippedEnv(), CREDIT_MODEL: JSON.stringify(choice) })
    expect(() => loadConfig(credit({ model: 'gpt-5.6-terra', effort: 'low' }))).toThrow(/gpt-5.6-terra has no price/)
    expect(() => loadConfig(credit({ model: 'gpt-5.6-luna', effort: 'max' }))).toThrow(/effort must be one of/)
    expect(() => loadConfig(credit({ effort: 'low' }))).toThrow(/model is missing/)
    const rest = { ...shippedEnv() }
    delete rest.CREDIT_MODEL
    expect(() => loadConfig(rest)).toThrow(/CREDIT_MODEL is missing/)
    expect(() => loadConfig({ ...shippedEnv(), CREDIT_CHART_MODEL: '{"model": "gpt-x", "effort": "medium"}' })).toThrow(/CREDIT_CHART_MODEL: gpt-x has no price/)
    expect(() => loadConfig({ ...shippedEnv(), CREDIT_CHAT_MODEL: '{"model": "gpt-5.6-terra", "effort": "low"}' })).toThrow(/CREDIT_CHAT_MODEL: gpt-5.6-terra has no price/)
  })

  it('ships with credit paying only for the app\'s own requests, and takes only true or false', () => {
    expect(loadConfig(shippedEnv()).onlyAppRequests).toBe(true)
    expect(loadConfig({ ...shippedEnv(), ONLY_APP_REQUESTS: 'false' }).onlyAppRequests).toBe(false)
    expect(() => loadConfig({ ...shippedEnv(), ONLY_APP_REQUESTS: 'yes' })).toThrow(/ONLY_APP_REQUESTS must be true or false/)
  })
})

describe('starting on a device', () => {
  it('creates an account the first time, with free credit and a session', async () => {
    const server = testServer()
    const result = await startAs(server, 'ada')
    expect(result).toMatchObject({ freeCredit: 'granted', account: { remainingMicros: 1_000_000, grantedMicros: 1_000_000, usable: true, low: false } })
    expect(result.token).toMatch(/^rolla_[0-9a-f]{64}$/)
    const account = server.account('ada')
    expect(server.ledger(account.id)).toEqual([{ kind: 'signup_grant', delta: 1_000_000, ref: `signup:${account.id}` }])
    expect(JSON.stringify(server.raw.prepare('SELECT * FROM sessions').all())).not.toContain(result.token)
  })

  it('finds the same account again after a reinstall, without more credit, and ends the old session', async () => {
    const server = testServer()
    const first = await startAs(server, 'ada')
    const second = await startAs(server, 'ada')
    expect(second).toMatchObject({ freeCredit: 'already-given', account: { remainingMicros: 1_000_000 } })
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
    expect(await startAs(server, 'd')).toMatchObject({ freeCredit: 'granted', account: { remainingMicros: 1_000_000 } })
  })

  it('stops giving free credit when the day\'s budget is reached, and tells the owner once', async () => {
    const server = testServer({}, { FREE_CREDIT_DAILY_BUDGET_USD: '2', FREE_CREDIT_PER_IP_PER_DAY: '100' })
    const results: string[] = []
    for (const name of ['a', 'b', 'c', 'd']) results.push((await startAs(server, name)).freeCredit)
    await server.settle()
    expect(results).toEqual(['granted', 'granted', 'budget-reached', 'budget-reached'])
    expect(server.alerts.map(alert => alert.subject)).toEqual(["Rolla: today's free credit is used up"])
  })

  it('says when a device that missed the day\'s budget gets its credit, and gives it when the app asks then', async () => {
    const HOUR = 3_600_000
    const server = testServer({}, { FREE_CREDIT_DAILY_BUDGET_USD: '2', FREE_CREDIT_PER_IP_PER_DAY: '100' })
    const firstGrant = server.now()
    await startAs(server, 'a')
    server.advance(2 * HOUR)
    await startAs(server, 'b')
    server.advance(HOUR)
    const late = await startAs(server, 'c')
    // Room for one more grant opens when the oldest of the day's grants is 24 hours old.
    expect(late).toMatchObject({ freeCredit: 'budget-reached', account: { grantedMicros: 0, usable: false, freeCreditWait: { reason: 'daily-budget', at: firstGrant + 24 * HOUR } } })
    const account = async () => (await server.call('GET', '/account', { token: late.token })).json() as Promise<AccountReply>
    server.advance(20 * HOUR)
    expect(await account()).toMatchObject({ grantedMicros: 0, freeCreditWait: { reason: 'daily-budget', at: firstGrant + 24 * HOUR } })
    server.advance(1 * HOUR)
    expect(await account()).toMatchObject({ remainingMicros: 1_000_000, grantedMicros: 1_000_000, usable: true, freeCreditWait: null, freeCreditGiven: true })
    // Said once: the next answer is an ordinary one.
    expect(await account()).not.toHaveProperty('freeCreditGiven')
    expect(server.ledger(server.account('c').id)).toHaveLength(1)
  })

  it('says when a device that missed its network\'s daily limit gets its credit', async () => {
    const HOUR = 3_600_000
    const server = testServer({}, { FREE_CREDIT_PER_IP_PER_DAY: '2' })
    const firstGrant = server.now()
    await startAs(server, 'a')
    server.advance(HOUR)
    await startAs(server, 'b')
    server.advance(HOUR)
    const late = await startAs(server, 'c')
    expect(late).toMatchObject({ freeCredit: 'unavailable', account: { grantedMicros: 0, freeCreditWait: { reason: 'network-limit', at: firstGrant + 24 * HOUR } } })
    // Another network has room today.
    expect((await startAs(server, 'd', '198.51.100.7')).account.freeCreditWait).toBeNull()
  })

  it('names no time when free credit is turned off, or could never fit in the day\'s budget', async () => {
    expect((await startAs(testServer({}, { FREE_CREDIT_USD: '0' }), 'a')).account.freeCreditWait).toBeNull()
    expect((await startAs(testServer({}, { FREE_CREDIT_USD: '2', FREE_CREDIT_DAILY_BUDGET_USD: '1' }), 'a')).account.freeCreditWait).toBeNull()
    // And none for a device that has its credit.
    const server = testServer()
    const started = await startAs(server, 'a')
    expect(started.account.freeCreditWait).toBeNull()
    expect(await (await server.call('GET', '/account', { token: started.token })).json()).toMatchObject({ freeCreditWait: null })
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
    server.raw.prepare('UPDATE accounts SET credit_micros = 200001').run()
    expect(await view()).toMatchObject({ remainingMicros: 200_001, low: false, usable: true })
    server.raw.prepare('UPDATE accounts SET credit_micros = 200000').run()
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
    expect(server.alerts[0].text).toContain('Free credit used: $0.88 of $1.00')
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

// On Cloudflare every statement is a trip to the database, so requests that arrive together take
// turns statement by statement. This makes the test database do the same.
const takingTurns = (db: Database): Database => {
  const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  const wrap = (statement: Statement): Statement => ({
    bind: (...values) => wrap(statement.bind(...values)),
    first: async <T>() => { await turn(); return statement.first<T>() },
    all: async <T>() => { await turn(); return statement.all<T>() },
    run: async () => { await turn(); return statement.run() },
    ...({ runSync: (statement as unknown as { runSync: () => unknown }).runSync } as object)
  })
  return { prepare: sql => wrap(db.prepare(sql)), batch: async statements => { await turn(); return db.batch(statements) } }
}

describe('limits under a burst', () => {
  it('keeps to the day\'s free credit budget when many new devices start at once', async () => {
    const server = testServer()
    server.deps.db = takingTurns(server.deps.db)
    const replies = await Promise.all(Array.from({ length: 60 }, (_, index) => startAs(server, `b${index.toString(16)}`, `198.51.100.${index}`)))
    expect(replies.filter(reply => reply.freeCredit === 'granted')).toHaveLength(10)
    expect(server.raw.prepare("SELECT SUM(delta_micros) AS total FROM ledger WHERE kind = 'signup_grant'").get()).toEqual({ total: 10_000_000 })
    expect(server.raw.prepare('SELECT SUM(credit_micros) AS total FROM accounts').get()).toEqual({ total: 10_000_000 })
  })

  it('keeps to the free credit limit of one network address when its devices start at once', async () => {
    const server = testServer()
    server.deps.db = takingTurns(server.deps.db)
    const replies = await Promise.all(Array.from({ length: 15 }, (_, index) => startAs(server, `c${index.toString(16)}`)))
    expect(replies.filter(reply => reply.freeCredit === 'granted')).toHaveLength(3)
    expect(replies.filter(reply => reply.freeCredit === 'unavailable')).toHaveLength(12)
  })

  it('keeps to the limit on sessions from one network address when they start at once', async () => {
    const server = testServer({}, { STARTS_PER_IP_PER_HOUR: '4' })
    server.deps.db = takingTurns(server.deps.db)
    const replies = await Promise.all(Array.from({ length: 12 }, (_, index) => server.call('POST', '/start', { body: { device: device(`d${index.toString(16)}`) } })))
    expect(replies.filter(reply => reply.status === 200)).toHaveLength(4)
    expect(replies.filter(reply => reply.status === 429)).toHaveLength(8)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM sessions').get()).toEqual({ count: 4 })
  })
})

describe('network addresses', () => {
  it('counts every address of one IPv6 network as the same address', async () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7')
    expect(networkOf('2001:db8:12:3400:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:12:3400::/64')
    expect(networkOf('2001:0db8:0012:3400::1')).toBe('2001:db8:12:3400::/64')
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(networkOf('2001:db8:12:3401::1')).not.toBe(networkOf('2001:db8:12:3400::1'))
    const server = testServer()
    const replies: Started[] = []
    for (let index = 0; index < 5; index++) replies.push(await startAs(server, `e${index}`, `2001:db8:12:3400::${index + 1}`))
    expect(replies.map(reply => reply.freeCredit)).toEqual(['granted', 'granted', 'granted', 'unavailable', 'unavailable'])
  })
})

describe('sessions and small requests', () => {
  it('ends a session that has not been used for a long time', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.advance(89 * 86_400_000)
    expect((await server.call('GET', '/account', { token })).status).toBe(200)
    server.advance(91 * 86_400_000)
    expect((await server.call('GET', '/account', { token })).status).toBe(401)
    // The app starts a new one by itself.
    const again = await server.startDevice('ada')
    expect((await server.call('GET', '/account', { token: again })).status).toBe(200)
  })

  it('refuses a body larger than the small requests may send, whatever its declared length', async () => {
    const server = testServer({}, { MAX_FORM_BYTES: '200' })
    const large = JSON.stringify({ device: device('ada'), padding: 'x'.repeat(500) })
    expect((await server.call('POST', '/start', { raw: large })).status).toBe(413)
    expect((await server.call('POST', '/start', { raw: large, headers: { 'Content-Length': '10' } })).status).toBe(413)
    expect((await server.call('POST', '/feedback', { raw: large })).status).toBe(413)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM accounts').get()).toEqual({ count: 0 })
  })
})

describe('telling the owner about new accounts', () => {
  it('emails the owner once when a new computer is given free credit', async () => {
    const server = testServer()
    await server.startDevice('ada')
    await server.settle()
    expect(server.newAccountAlerts).toHaveLength(1)
    expect(server.newAccountAlerts[0].subject).toBe('Rolla: a new computer started on free credit')
    expect(server.newAccountAlerts[0].text).toContain(`Account: ${server.account('ada').id}`)
    expect(server.newAccountAlerts[0].text).toContain('Credit given: $1.00')
    expect(server.newAccountAlerts[0].text).toContain('In the last 24 hours: 1 new, $1.00 of the $10.00 budget')
    expect(server.newAccountAlerts[0].text).toContain('Computers given free credit so far: 1')
    // Starting again, as after a reinstall, gives no new credit and sends nothing.
    await server.startDevice('ada')
    await server.settle()
    expect(server.newAccountAlerts).toHaveLength(1)
  })

  it('sends nothing for a computer that got no free credit', async () => {
    const server = testServer({}, { FREE_CREDIT_PER_IP_PER_DAY: '1' })
    await server.startDevice('ada')
    await server.startDevice('bob')
    await server.settle()
    expect(server.newAccountAlerts).toHaveLength(1)
  })
})
