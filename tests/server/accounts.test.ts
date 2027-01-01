import { readdirSync, readFileSync } from 'node:fs'
import { join as joinPath } from 'node:path'
import BetterSqlite from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../server/src/config'
import { CHART_AGENT_EFFORT, CHART_AGENT_MODEL, CREDIT_CHAT_MODEL, CREDIT_MODEL, DEFAULT_REASONING_EFFORT } from '../../src/shared/models'
import { networkOf, type Database, type Statement } from '../../server/src/db'
import { runDaily } from '../../server/src/report'
import { emailOf, handleOf, openaiReply, shippedEnv, testServer } from './harness'

type Server = ReturnType<typeof testServer>
const HOUR = 3_600_000
const error = async (response: Response) => (await response.json() as { error: { code: string } }).error.code
type Wait = { reason: string; at: number } | null
type View = { remainingMicros: number; grantedMicros: number; usable: boolean; low: boolean; email: string; handle: string | null; freeCreditWait: Wait; freeCreditGiven?: boolean }
const view = async (server: Server, token: string) => (await server.call('GET', '/account', { token })).json() as Promise<View>
/** Signs someone up and returns their account as the app is given it when they have chosen their handle. */
const join = async (server: Server, name: string, ip?: string) => {
  const token = await server.signIn(name, ip)
  const account = await (await server.call('POST', '/account/handle', { token, body: { handle: handleOf(name) }, ip })).json() as View
  return { token, account }
}
const granted = async (server: Server, name: string, ip?: string) => (await join(server, name, ip)).account.grantedMicros > 0

const MIGRATIONS = joinPath(__dirname, '..', '..', 'server', 'migrations')
const migrationFiles = () => readdirSync(MIGRATIONS).sort()
const readMigration = (file: string) => readFileSync(joinPath(MIGRATIONS, file), 'utf8')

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

describe('free credit', () => {
  it('comes with the handle that finishes signing up, and not before', async () => {
    const server = testServer()
    const token = await server.signIn('ada')
    expect(await view(server, token)).toEqual({ remainingMicros: 0, grantedMicros: 0, usable: false, low: false, email: 'ada@example.com', handle: null, freeCreditWait: null })
    const response = await server.call('POST', '/account/handle', { token, body: { handle: 'Ada' } })
    expect(await response.json()).toMatchObject({ remainingMicros: 1_000_000, grantedMicros: 1_000_000, usable: true, low: false, handle: 'Ada', freeCreditWait: null })
    const account = server.account('ada')
    expect(server.ledger(account.id)).toEqual([{ kind: 'signup_grant', delta: 1_000_000, ref: `signup:${account.id}` }])
    expect(JSON.stringify(server.raw.prepare('SELECT * FROM sessions').all())).not.toContain(token)
  })

  it('is the amount set in the environment', async () => {
    expect((await join(testServer({}, { FREE_CREDIT_USD: '1.25' }), 'ada')).account.remainingMicros).toBe(1_250_000)
  })

  it('goes to only a few new accounts from one network address a day', async () => {
    const server = testServer()
    const results: boolean[] = []
    for (const name of ['a', 'b', 'c', 'd']) results.push(await granted(server, name))
    expect(results).toEqual([true, true, true, false])
    expect(await granted(server, 'e', '198.51.100.7')).toBe(true)
    // The fourth gets theirs when they sign in again the next day.
    server.advance(25 * HOUR)
    expect(await view(server, await server.signIn('d'))).toMatchObject({ remainingMicros: 1_000_000, freeCreditGiven: true })
  })

  it('stops when the day\'s budget is reached, and the owner is told once', async () => {
    const server = testServer({}, { FREE_CREDIT_DAILY_BUDGET_USD: '2', FREE_CREDIT_PER_IP_PER_DAY: '100' })
    const results: boolean[] = []
    for (const name of ['a', 'b', 'c', 'd']) results.push(await granted(server, name))
    await server.settle()
    expect(results).toEqual([true, true, false, false])
    expect(server.alerts.map(alert => alert.subject)).toEqual(["Rolla: today's free credit is used up"])
  })

  it('says when someone who missed the day\'s budget gets theirs, and gives it when the app asks then', async () => {
    const server = testServer({}, { FREE_CREDIT_DAILY_BUDGET_USD: '2', FREE_CREDIT_PER_IP_PER_DAY: '100' })
    const firstGrant = server.now()
    await join(server, 'a')
    server.advance(2 * HOUR)
    await join(server, 'b')
    server.advance(HOUR)
    const late = await join(server, 'c')
    // Room for one more grant opens when the oldest of the day's grants is 24 hours old.
    expect(late.account).toMatchObject({ grantedMicros: 0, usable: false, freeCreditWait: { reason: 'daily-budget', at: firstGrant + 24 * HOUR } })
    server.advance(20 * HOUR)
    expect(await view(server, late.token)).toMatchObject({ grantedMicros: 0, freeCreditWait: { reason: 'daily-budget', at: firstGrant + 24 * HOUR } })
    server.advance(1 * HOUR)
    expect(await view(server, late.token)).toMatchObject({ remainingMicros: 1_000_000, grantedMicros: 1_000_000, usable: true, freeCreditWait: null, freeCreditGiven: true })
    // Said once: the next answer is an ordinary one.
    expect(await view(server, late.token)).not.toHaveProperty('freeCreditGiven')
    expect(server.ledger(server.account('c').id)).toHaveLength(1)
  })

  it('says when someone who missed their network\'s daily limit gets theirs', async () => {
    const server = testServer({}, { FREE_CREDIT_PER_IP_PER_DAY: '2' })
    const firstGrant = server.now()
    await join(server, 'a')
    server.advance(HOUR)
    await join(server, 'b')
    server.advance(HOUR)
    expect((await join(server, 'c')).account).toMatchObject({ grantedMicros: 0, freeCreditWait: { reason: 'network-limit', at: firstGrant + 24 * HOUR } })
    // Another network has room today.
    expect((await join(server, 'd', '198.51.100.7')).account.freeCreditWait).toBeNull()
  })

  it('names no time when it is turned off, or could never fit in the day\'s budget', async () => {
    expect((await join(testServer({}, { FREE_CREDIT_USD: '0' }), 'a')).account.freeCreditWait).toBeNull()
    expect((await join(testServer({}, { FREE_CREDIT_USD: '2', FREE_CREDIT_DAILY_BUDGET_USD: '1' }), 'a')).account.freeCreditWait).toBeNull()
  })

  it('is given once to an inbox, however its address is spelled', async () => {
    const server = testServer({}, { FREE_CREDIT_PER_IP_PER_DAY: '100' })
    const claim = async (email: string, handle: string) => {
      await server.call('POST', '/sign-in/code', { body: { email } })
      const { token } = await (await server.call('POST', '/sign-in/verify', { body: { email, code: server.codeFor(email) } })).json() as { token: string }
      return (await (await server.call('POST', '/account/handle', { token, body: { handle } })).json() as View).grantedMicros
    }
    expect(await claim('ada.byron@gmail.com', 'ada')).toBe(1_000_000)
    expect(await claim('adabyron+rolla@gmail.com', 'ada2')).toBe(0)
    expect(await claim('a.d.a.byron@googlemail.com', 'ada3')).toBe(0)
    // Elsewhere a dot makes another inbox.
    expect(await claim('ada.byron@example.com', 'ada4')).toBe(1_000_000)
    expect(await claim('adabyron@example.com', 'ada5')).toBe(1_000_000)
    expect(await claim('adabyron+2@example.com', 'ada6')).toBe(0)
  })
})

describe('handles', () => {
  const choose = (server: Server, token: string, handle: unknown) => server.call('POST', '/account/handle', { token, body: { handle } })
  const free = async (server: Server, token: string, name: string) => (await (await server.call('GET', `/handle?name=${encodeURIComponent(name)}`, { token })).json() as { free: boolean }).free

  it('are unique whatever their case, and can be changed', async () => {
    const server = testServer()
    const ada = await server.signUp('ada')
    const bo = await server.signIn('bo')
    expect(await free(server, bo, 'ADA')).toBe(false)
    const taken = await choose(server, bo, 'Ada')
    expect([taken.status, await error(taken)]).toEqual([409, 'handle_taken'])
    expect(await free(server, bo, 'bo_jj')).toBe(true)
    expect((await choose(server, bo, ' @bo_jj ')).status).toBe(200)
    expect(server.account('bo').handle).toBe('bo_jj')
    // Their own is free to them, so its case can be changed, and the one they give up is free again.
    expect(await free(server, ada, 'ADA')).toBe(true)
    expect(await (await choose(server, ada, 'openguard')).json()).toMatchObject({ handle: 'openguard', grantedMicros: 1_000_000 })
    expect(await free(server, bo, 'ada')).toBe(true)
    expect(server.ledger(server.account('ada').id)).toHaveLength(1)
  })

  it('go to one of two people who take the same one at once', async () => {
    const server = testServer()
    server.deps.db = takingTurns(server.deps.db)
    const tokens = [await server.signIn('ada'), await server.signIn('bo')]
    const replies = await Promise.all(tokens.map(token => choose(server, token, 'openguard')))
    expect(replies.map(reply => reply.status).sort()).toEqual([200, 409])
  })

  it('are refused when they are the wrong shape, or would pass for Rolla', async () => {
    const server = testServer()
    const token = await server.signIn('ada')
    for (const handle of ['ab', 'a'.repeat(21), 'ada byron', 'ada-b', 'ædå', '', null, 7]) expect(await error(await choose(server, token, handle))).toBe('invalid_handle')
    for (const handle of ['rolla', 'Support', 'ROLLA_team']) {
      expect(await free(server, token, handle)).toBe(false)
      expect(await error(await choose(server, token, handle))).toBe('handle_taken')
    }
    expect(server.account('ada').handle).toBeNull()
  })

  it('are needed before anything else works', async () => {
    const server = testServer()
    const token = await server.signIn('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 500000, granted_micros = 1000000').run()
    expect((await view(server, token)).usable).toBe(false)
    for (const [method, path] of [['GET', '/session'], ['GET', '/v1/models'], ['POST', '/v1/responses'], ['POST', '/plan/interest']]) {
      const response = await server.call(method, path, { token, ...(method === 'POST' ? { body: {} } : {}) })
      expect([path, response.status, await error(response)]).toEqual([path, 403, 'handle_required'])
    }
    await choose(server, token, 'ada')
    expect(await (await server.call('GET', '/session', { token })).json()).toMatchObject({ ok: true })
  })
})

describe('bringing an account\'s phones and computers together', () => {
  const who = async (server: Server, path: string, token: string) => await (await server.call('GET', path, { token })).json() as { account: string; session: string }

  it('names the account the same for each of its sessions, without saying whose it is', async () => {
    const server = testServer()
    const [computer, phone, other] = [await server.signUp('ada'), await server.signIn('ada'), await server.signUp('bo')]
    const [a, b, c] = [await who(server, '/session', computer), await who(server, '/phone-session', phone), await who(server, '/phone-session', other)]
    expect(a.account).toBe(b.account)
    expect(a.session).not.toBe(b.session)
    expect(c.account).not.toBe(a.account)
    expect(JSON.stringify([a, b])).not.toContain(server.account('ada').id)
    for (const token of [computer, phone]) expect(JSON.stringify([a, b])).not.toContain(token)
  })

  it('knows a phone before its account has a handle, and a computer only after', async () => {
    const server = testServer()
    const token = await server.signIn('ada')
    expect((await server.call('GET', '/phone-session', { token })).status).toBe(200)
    expect((await server.call('GET', '/session', { token })).status).toBe(403)
    expect((await server.call('GET', '/phone-session', { token: 'rolla_wrong' })).status).toBe(401)
  })

  it('ends a phone\'s session from the computer, and nobody else\'s', async () => {
    const server = testServer()
    const [computer, phone, other] = [await server.signUp('ada'), await server.signIn('ada'), await server.signUp('bo')]
    const end = (token: string, session: unknown) => server.call('POST', '/session/end', { token, body: { session } })
    const { session } = await who(server, '/phone-session', phone)
    expect((await end(other, session)).status).toBe(200)
    expect((await server.call('GET', '/phone-session', { token: phone })).status).toBe(200)
    expect((await end(computer, session)).status).toBe(200)
    expect((await server.call('GET', '/phone-session', { token: phone })).status).toBe(401)
    expect((await server.call('GET', '/session', { token: computer })).status).toBe(200)
    expect((await end(computer, 'all of them')).status).toBe(400)
  })

  it('tells a computer which of its phones\' sessions are no longer good for the account', async () => {
    const server = testServer()
    const [computer, phone, gone, other] = [await server.signUp('ada'), await server.signIn('ada'), await server.signIn('ada'), await server.signUp('bo')]
    const names = await Promise.all([phone, gone, other].map(async token => (await who(server, '/phone-session', token)).session))
    const ask = (sessions: unknown) => server.call('POST', '/session/ended', { token: computer, body: { sessions } })
    await server.call('POST', '/sign-out', { token: gone })
    // One of another account counts as ended: it gives no right to anything here.
    expect(await (await ask(names)).json()).toEqual({ ended: [names[1], names[2]] })
    expect(await (await ask([])).json()).toEqual({ ended: [] })
    for (const bad of [undefined, 'all', ['x'], Array(101).fill(names[0])]) expect((await ask(bad)).status).toBe(400)
    expect((await server.call('POST', '/session/ended', { token: 'rolla_wrong', body: { sessions: names } })).status).toBe(401)
  })
})

describe('deleting an account', () => {
  const gone = async (server: Server, token: string) => (await server.call('POST', '/account/delete', { token })).status

  it('takes the address, the handle, the credit, the sessions and what was asked with it', async () => {
    const server = testServer()
    const token = await server.signUp('olga')
    const other = await server.signIn('olga')
    server.respond(() => openaiReply({ input: 1000, output: 500 }))
    await server.call('POST', '/v1/responses', { token, body: { instructions: 'You are the BJJ Quiz Architect.', input: 'How do I finish the kimura?' } })
    await server.call('POST', '/plan/interest', { token })
    await server.settle()
    const { id } = server.account('olga')
    expect(await gone(server, token)).toBe(200)
    for (const old of [token, other]) expect((await server.call('GET', '/account', { token: old })).status).toBe(401)
    expect(server.raw.prepare('SELECT email, email_verified_at, handle, credit_micros, deleted_at FROM accounts WHERE id = ?').get(id))
      .toEqual({ email: null, email_verified_at: null, handle: null, credit_micros: 0, deleted_at: server.now() })
    // The books still balance, and what the request cost is still known.
    expect(server.ledger(id).reduce((sum, entry) => sum + entry.delta, 0)).toBe(0)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM usage WHERE account_id = ?').get(id)).toEqual({ count: 1 })
    const everything = ['accounts', 'sessions', 'email_codes', 'plan_interest', 'requests', 'ledger', 'free_credit_emails'].map(table => JSON.stringify(server.raw.prepare(`SELECT * FROM ${table}`).all())).join()
    // Random ids are made of digits and a to f, which spell some names by chance, but not this one.
    for (const trace of ['olga', 'kimura']) expect(everything).not.toContain(trace)
  })

  it('takes the prompts that were only theirs, which can name an instructional, and leaves the shared ones', async () => {
    const server = testServer()
    const [ada, bo] = [await server.signUp('ada'), await server.signUp('bo')]
    server.respond(() => openaiReply({ input: 1000, output: 500 }))
    const quiz = 'You are the BJJ Quiz Architect.'
    const question = (token: string, instructions: string) => server.call('POST', '/v1/responses', { token, body: { instructions, input: 'Mount escapes' } })
    for (const [token, instructions] of [[ada, quiz], [bo, quiz], [ada, `${quiz} The instructional is Leg Locks, by Ada.`]]) expect((await question(token, instructions)).status).toBe(200)
    await server.settle()
    const prompts = () => (server.raw.prepare('SELECT text FROM prompts ORDER BY text').all() as Array<{ text: string }>).map(prompt => prompt.text)
    expect(prompts()).toHaveLength(2)
    await gone(server, ada)
    expect(prompts()).toEqual([quiz])
  })

  it('keeps no answer that was still on its way', async () => {
    const server = testServer()
    const token = await server.signUp('ada')
    const { asked, reply } = server.holdReply()
    const answer = server.call('POST', '/v1/responses', { token, body: { instructions: 'You are the BJJ Quiz Architect.', input: 'Mount escapes' } })
    await asked
    await gone(server, token)
    reply(new Response(JSON.stringify({ id: 'resp_1', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Frame first.' }] }], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }), { headers: { 'Content-Type': 'application/json' } }))
    await answer
    await server.settle()
    expect(server.raw.prepare('SELECT outcome, request_text, response_text FROM requests').all()).toEqual([{ outcome: 'completed', request_text: null, response_text: null }])
  })

  it('takes an address the same person left before accounts were by email', async () => {
    const server = testServer()
    server.raw.prepare("INSERT INTO accounts (id, created_at) VALUES ('acct_mac', 1)").run()
    server.raw.prepare("INSERT INTO plan_interest (account_id, created_at, email) VALUES ('acct_mac', 1, 'Ada@example.com')").run()
    await gone(server, await server.signUp('ada'))
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM plan_interest').get()).toEqual({ count: 0 })
  })

  it('leaves the address and the handle free to sign up with again, without more credit', async () => {
    const server = testServer()
    const before = server.account
    await gone(server, await server.signUp('ada'))
    expect(before('ada')).toBeUndefined()
    const again = await join(server, 'ada')
    expect(again.account).toMatchObject({ handle: 'ada', grantedMicros: 0, usable: false, freeCreditWait: null })
  })

  it('is no way around the limits of the day', async () => {
    const server = testServer({}, { FREE_CREDIT_PER_IP_PER_DAY: '1', EMAIL_CODES_PER_IP_PER_HOUR: '3' })
    await gone(server, await server.signUp('ada'))
    expect(await granted(server, 'bo')).toBe(false)
    await server.signIn('cy')
    expect((await server.call('POST', '/sign-in/code', { body: { email: emailOf('di') } })).status).toBe(429)
    // A day later nothing tells which network the account came from, or which codes were sent.
    const networks = () => server.raw.prepare('SELECT COUNT(ip_hash) AS count FROM accounts').get()
    expect(networks()).toEqual({ count: 1 })
    server.advance(25 * HOUR)
    await runDaily(server.deps.db, server.deps.config, server.deps.sendAlert, server.now())
    expect(networks()).toEqual({ count: 0 })
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM email_codes').get()).toEqual({ count: 0 })
  })
})

describe('signing up and not finishing', () => {
  it('leaves nothing behind after a day, and nobody who finished loses anything', async () => {
    const server = testServer()
    const [done, unfinished] = [await server.signUp('ada'), await server.signIn('bo')]
    const daily = () => runDaily(server.deps.db, server.deps.config, server.deps.sendAlert, server.now())
    server.advance(23 * HOUR)
    await daily()
    expect((await server.call('GET', '/account', { token: unfinished })).status).toBe(200)
    server.advance(2 * HOUR)
    await daily()
    expect((await server.call('GET', '/account', { token: unfinished })).status).toBe(401)
    expect(server.account('bo')).toBeUndefined()
    expect((await server.call('GET', '/account', { token: done })).status).toBe(200)
  })
})

describe('from before accounts were by email', () => {
  it('moves the live database over: emails keep their account, and computers\' accounts close', () => {
    const raw = new BetterSqlite(':memory:')
    raw.pragma('foreign_keys = ON')
    const migrations = migrationFiles()
    const last = migrations.findIndex(file => file.startsWith('0007'))
    for (const file of migrations.slice(0, last)) raw.exec(readMigration(file))
    const insert = raw.prepare('INSERT INTO accounts (id, device_hash, created_at, credit_micros, granted_micros, granted_at, ip_hash, email, email_verified_at, ours) VALUES (?, ?, 1, 400, 1000, 2, ?, ?, ?, ?)')
    insert.run('acct_mail', 'aa', 'net', 'ada@example.com', 3, 1)
    insert.run('acct_mac', 'bb', 'net', null, null, 0)
    for (const id of ['acct_mail', 'acct_mac']) {
      raw.prepare("INSERT INTO sessions (token_hash, account_id, created_at, last_used_at, ip_hash) VALUES (?, ?, 1, 1, 'net')").run(`token-${id}`, id)
      raw.prepare("INSERT INTO ledger (id, account_id, created_at, kind, delta_micros) VALUES (?, ?, 1, 'signup_grant', 1000)").run(`led-${id}`, id)
      raw.prepare("INSERT INTO requests (id, account_id, created_at, outcome) VALUES (?, ?, 1, 'completed')").run(`req-${id}`, id)
    }
    // As Cloudflare applies a migration: in one transaction, with the foreign keys enforced.
    raw.transaction(() => raw.exec(readMigration(migrations[last])))()
    expect(raw.pragma('foreign_key_check')).toEqual([])
    expect(raw.prepare('SELECT * FROM accounts ORDER BY id').all()).toEqual([
      { id: 'acct_mac', created_at: 1, email: null, email_verified_at: null, handle: null, credit_micros: 400, granted_micros: 1000, granted_at: 2, ip_hash: null, ours: 0, deleted_at: null },
      { id: 'acct_mail', created_at: 1, email: 'ada@example.com', email_verified_at: 3, handle: null, credit_micros: 400, granted_micros: 1000, granted_at: 2, ip_hash: 'net', ours: 1, deleted_at: null }
    ])
    expect(raw.prepare('SELECT token_hash FROM sessions WHERE revoked_at IS NULL').all()).toEqual([{ token_hash: 'token-acct_mail' }])
    expect(raw.prepare('SELECT * FROM free_credit_emails').all()).toEqual([{ email_hash: 'email:ada@example.com', given_at: 2 }])
    expect(raw.prepare('SELECT COUNT(ip_hash) AS count FROM sessions').get()).toEqual({ count: 0 })
    expect(() => raw.prepare("INSERT INTO ledger (id, account_id, created_at, kind, delta_micros) VALUES ('x', 'nobody', 1, 'usage', 1)").run()).toThrow(/FOREIGN KEY/)
  })

  it('gives an address that had its credit then no more of it, however it is spelled, and keeps it scrambled', async () => {
    const server = testServer()
    server.raw.prepare("INSERT INTO accounts (id, created_at, email, granted_micros, granted_at) VALUES ('acct_old', 1, 'ada@gmail.com', 1000000, 2)").run()
    // As the migration leaves it.
    server.raw.prepare("INSERT INTO free_credit_emails (email_hash, given_at) VALUES ('email:ada@gmail.com', 2)").run()
    const email = 'a.da+1@gmail.com'
    await server.call('POST', '/sign-in/code', { body: { email } })
    const { token } = await (await server.call('POST', '/sign-in/verify', { body: { email, code: server.codeFor(email) } })).json() as { token: string }
    expect(await (await server.call('POST', '/account/handle', { token, body: { handle: 'ada' } })).json()).toMatchObject({ handle: 'ada', grantedMicros: 0, freeCreditWait: null })
    expect(server.raw.prepare('SELECT * FROM free_credit_emails').all()).toEqual([{ email_hash: expect.stringMatching(/^[0-9a-f]{64}$/), given_at: 2 }])
  })

  it('asks someone with an account from then only for a handle, and leaves their credit as it is', async () => {
    const server = testServer()
    server.raw.prepare("INSERT INTO accounts (id, created_at, email, credit_micros, granted_micros, granted_at) VALUES ('acct_old', 1, 'ada@example.com', 400000, 1000000, 2)").run()
    const { account } = await join(server, 'ada')
    expect(account).toMatchObject({ handle: 'ada', remainingMicros: 400_000, grantedMicros: 1_000_000, usable: true })
  })

  it('tells an old Rolla, which starts without an account, what to do', async () => {
    const response = await testServer().call('POST', '/start', { body: { device: 'a'.repeat(64) } })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: 'sign_in_required', message: expect.stringContaining('Update Rolla') } })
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
    const token = await server.signUp('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 200001').run()
    expect(await view(server, token)).toMatchObject({ remainingMicros: 200_001, low: false, usable: true })
    server.raw.prepare('UPDATE accounts SET credit_micros = 200000').run()
    expect(await view(server, token)).toMatchObject({ low: true, usable: true })
    server.raw.prepare('UPDATE accounts SET credit_micros = -50').run()
    expect(await view(server, token)).toMatchObject({ remainingMicros: 0, low: true, usable: false })
  })

  it('answers 404 for an address that does not exist', async () => {
    expect((await testServer().call('GET', '/nothing')).status).toBe(404)
  })
})

describe('asking for the paid plan', () => {
  it('records the interest and emails the owner once, with what helps decide', async () => {
    const server = testServer()
    const token = await server.signUp('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 120000').run()
    for (let time = 0; time < 2; time++) expect(await (await server.call('POST', '/plan/interest', { token })).json()).toEqual({ noted: true })
    expect(server.alerts).toHaveLength(1)
    expect(server.alerts[0].subject).toBe('Someone asked for the Rolla plan')
    expect(server.alerts[0].text).toContain('Email: ada@example.com\nHandle: @ada')
    expect(server.alerts[0].text).toContain('Free credit used: $0.88 of $1.00')
    expect(server.raw.prepare('SELECT email FROM plan_interest').all()).toEqual([{ email: 'ada@example.com' }])
  })

  it('stops alerting about many accounts from one network address', async () => {
    const server = testServer({}, { PLAN_INTEREST_PER_IP_PER_DAY: '1', FREE_CREDIT_PER_IP_PER_DAY: '10' })
    for (const name of ['a', 'b']) {
      const token = await server.signUp(name)
      expect((await server.call('POST', '/plan/interest', { token, body: {} })).status).toBe(200)
    }
    expect(server.alerts).toHaveLength(1)
  })

  it('tries the alert again next time when the email could not be sent', async () => {
    let fail = true
    const sent: string[] = []
    const server = testServer({ sendAlert: async subject => { if (fail) throw new Error('mail down'); sent.push(subject) } })
    const token = await server.signUp('ada')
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
  /** People who have proved their address and are about to choose a handle, all at once. */
  const atOnce = async (server: Server, count: number, ip: (index: number) => string) => {
    const tokens = await Promise.all(Array.from({ length: count }, (_, index) => server.signIn(`b${index}`, ip(index))))
    server.deps.db = takingTurns(server.deps.db)
    return Promise.all(tokens.map(async (token, index) => (await (await server.call('POST', '/account/handle', { token, body: { handle: handleOf(`b${index}`) }, ip: ip(index) })).json() as View)))
  }

  it('keeps to the day\'s free credit budget when many people sign up at once', async () => {
    const server = testServer()
    const views = await atOnce(server, 60, index => `198.51.100.${index}`)
    expect(views.filter(view => view.grantedMicros > 0)).toHaveLength(10)
    expect(server.raw.prepare("SELECT SUM(delta_micros) AS total FROM ledger WHERE kind = 'signup_grant'").get()).toEqual({ total: 10_000_000 })
    expect(server.raw.prepare('SELECT SUM(credit_micros) AS total FROM accounts').get()).toEqual({ total: 10_000_000 })
  })

  it('keeps to the free credit limit of one network address when its accounts are made at once', async () => {
    const views = await atOnce(testServer({}, { EMAIL_CODES_PER_IP_PER_HOUR: '20' }), 15, () => '203.0.113.9')
    expect(views.filter(view => view.grantedMicros > 0)).toHaveLength(3)
    expect(views.filter(view => view.freeCreditWait?.reason === 'network-limit')).toHaveLength(12)
  })

  it('gives one account its free credit once, when two of its computers ask at once', async () => {
    const server = testServer()
    const token = await server.signIn('ada')
    server.deps.db = takingTurns(server.deps.db)
    await Promise.all([1, 2, 3].map(() => server.call('POST', '/account/handle', { token, body: { handle: 'ada' } })))
    expect(server.account('ada').credit_micros).toBe(1_000_000)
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
    const replies: boolean[] = []
    for (let index = 0; index < 5; index++) replies.push(await granted(server, `e${index}`, `2001:db8:12:3400::${index + 1}`))
    expect(replies).toEqual([true, true, true, false, false])
  })
})

describe('sessions and small requests', () => {
  it('ends a session that has not been used for a long time', async () => {
    const server = testServer()
    const token = await server.signUp('ada')
    server.advance(89 * 86_400_000)
    expect((await server.call('GET', '/account', { token })).status).toBe(200)
    server.advance(91 * 86_400_000)
    expect((await server.call('GET', '/account', { token })).status).toBe(401)
    // Signing in again opens the same account.
    expect(await view(server, await server.signIn('ada'))).toMatchObject({ handle: 'ada', remainingMicros: 1_000_000 })
  })

  it('refuses a body larger than the small requests may send, whatever its declared length', async () => {
    const server = testServer({}, { MAX_FORM_BYTES: '200' })
    const large = JSON.stringify({ email: 'ada@example.com', padding: 'x'.repeat(500) })
    expect((await server.call('POST', '/sign-in/code', { raw: large })).status).toBe(413)
    expect((await server.call('POST', '/sign-in/code', { raw: large, headers: { 'Content-Length': '10' } })).status).toBe(413)
    expect((await server.call('POST', '/feedback', { raw: large })).status).toBe(413)
    expect(server.emails).toEqual([])
  })
})

describe('telling the owner about new accounts', () => {
  it('emails the owner once when someone signs up', async () => {
    const server = testServer()
    await server.signUp('ada')
    await server.settle()
    expect(server.newAccountAlerts).toHaveLength(1)
    const [{ subject, text }] = server.newAccountAlerts
    expect(subject).toBe('Rolla: @ada signed up')
    expect(text).toContain(`Handle: @ada\nAccount: ${server.account('ada').id}`)
    expect(text).toContain('Credit given: $1.00')
    expect(text).toContain('In the last 24 hours: 1 new, $1.00 of the $10.00 budget')
    expect(text).toContain('Accounts given free credit so far: 1')
    // An address stays on the server, where its owner can have it deleted.
    expect(text).not.toContain('ada@example.com')
    // Signing in on another computer gives no new credit and sends nothing.
    await view(server, await server.signIn('ada'))
    await server.settle()
    expect(server.newAccountAlerts).toHaveLength(1)
  })

  it('sends nothing for an account that got no free credit', async () => {
    const server = testServer({}, { FREE_CREDIT_PER_IP_PER_DAY: '1' })
    await server.signUp('ada')
    await server.signUp('bob')
    await server.settle()
    expect(server.newAccountAlerts).toHaveLength(1)
  })
})
