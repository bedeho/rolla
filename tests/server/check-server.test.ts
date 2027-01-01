// The check that runs against the live server after each deploy (scripts/check-server.mjs), run here
// against the server's code: it passes one that works, and says what is wrong with one that doesn't.
import { describe, expect, it } from 'vitest'
import { checkHandle, checkServer, deployedVersion } from '../../scripts/check-server.mjs'
import { handle, type Deps } from '../../server/src/app'
import type { ConfigEnv } from '../../server/src/config'
import { CREDIT_CHART_OPENING, CREDIT_CHAT_OPENING, CREDIT_TITLE_OPENING } from '../../src/shared/credit-requests'
import { shippedEnv, testServer } from './harness'

const VERSION = 'cb79d092-226e-4615-9858-314ff876cfd4'
const EMAIL = String(shippedEnv().CHECK_EMAIL)
const PROMPTS = { chat: CREDIT_CHAT_OPENING, 'flow charts': CREDIT_CHART_OPENING, 'everything else': CREDIT_TITLE_OPENING }

/** What OpenAI streams for a question cut off at 16 tokens. */
const cutOff = (model: string) => new Response([
  { type: 'response.created', response: { id: 'resp_1', model } },
  { type: 'response.incomplete', response: { id: 'resp_1', model, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [], usage: { input_tokens: 40, input_tokens_details: { cached_tokens: 0 }, output_tokens: 16, total_tokens: 56 } } },
].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })

function deployed(overrides: Partial<Deps> = {}, env: ConfigEnv = {}) {
  const server = testServer({ version: VERSION, ...overrides }, env)
  server.respond((_url, init) => cutOff((JSON.parse(String(init.body)) as { model: string }).model))
  const passed: string[] = []
  const check = (version = VERSION) => checkServer({
    url: 'https://rolla.test', version, email: EMAIL, secret: 'pepper', prompts: PROMPTS, pause: async () => undefined, passed: (text: string) => passed.push(text),
    fetch: (url: string, init: RequestInit) => handle(new Request(url, init), server.deps),
  }) as Promise<{ problems: string[]; warnings: string[] }>
  return { server, passed, check }
}
const accounts = (server: ReturnType<typeof testServer>) => server.raw.prepare('SELECT credit_micros, email, handle FROM accounts').all() as Array<{ credit_micros: number; email: string; handle: string }>

describe('checking the server after a deploy', () => {
  it('passes a server that works, having used each model, the email and next to no credit', async () => {
    const { server, passed, check } = deployed()
    expect(await check()).toEqual({ problems: [], warnings: [] })
    expect(passed).toHaveLength(7)
    expect(server.sent.map(({ init }) => (JSON.parse(String(init.body)) as { model: string }).model)).toEqual(['gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-5.6-luna'])
    // An address that Resend has for tests, which nobody reads.
    expect(EMAIL).toMatch(/^delivered\+[\w-]+@resend\.dev$/)
    expect(server.emails.map(({ to }) => to)).toEqual([EMAIL])
    // Later deploys go on with the same account, and are given nothing more.
    await check()
    await server.settle()
    const [account, ...others] = accounts(server)
    expect(others).toEqual([])
    expect(account).toMatchObject({ email: EMAIL, handle: checkHandle('pepper') })
    expect(1_000_000 - account.credit_micros).toBeGreaterThan(0)
    expect(1_000_000 - account.credit_micros).toBeLessThan(2 * 1000)
    // It signs out, so no session is left lying about.
    expect(server.raw.prepare('SELECT COUNT(*) AS open FROM sessions WHERE revoked_at IS NULL').get()).toEqual({ open: 0 })
  })

  it('does not take the version before for the new one', async () => {
    const { check } = deployed()
    const { problems } = await check('11111111-aaaa')
    expect(problems).toEqual([`Version 11111111-aaaa was deployed, but does not answer at https://rolla.test. Version ${VERSION} does.`])
  })

  it('waits for the new version to answer', async () => {
    const { server, check } = deployed({ version: 'before' })
    let asked = 0
    const deps = server.deps as { version?: string }
    Object.defineProperty(deps, 'version', { get: () => ++asked > 3 ? VERSION : 'before' })
    expect(await check()).toEqual({ problems: [], warnings: [] })
  })

  it('has codes that only someone with the server\'s secret and its version can work out', async () => {
    const { server, check } = deployed()
    await check()
    const code = server.codeFor(EMAIL)
    for (const other of [deployed({ ipHashSecret: 'salt' }), deployed({ version: 'another' })]) {
      await other.server.call('POST', '/sign-in/code', { body: { email: EMAIL } })
      expect(other.server.codeFor(EMAIL)).not.toBe(code)
    }
  })

  it('says when nobody can sign in', async () => {
    const { server, check } = deployed()
    server.raw.exec('DROP TABLE sessions')
    expect((await check()).problems).toEqual([expect.stringContaining('Nobody can sign in. HTTP 500')])
  })

  it('says when OpenAI refuses the server\'s key, or one of the models', async () => {
    const { server, check } = deployed()
    server.respond(() => new Response('{"error":{"message":"Incorrect API key provided."}}', { status: 401 }))
    expect((await check()).problems).toEqual(['chat', 'flow charts', 'everything else'].map(purpose => expect.stringContaining(`The model for ${purpose} does not answer. HTTP 503`)))
    server.respond((_url, init) => {
      const { model } = JSON.parse(String(init.body)) as { model: string }
      return model === 'gpt-6.2-sol' ? new Response('{"error":{"message":"The model gpt-6.2-sol does not exist."}}', { status: 404 }) : cutOff(model)
    })
    expect((await check()).problems).toEqual(['The model for flow charts does not answer. HTTP 404: The model gpt-6.2-sol does not exist.'])
  })

  it('says when a reply breaks off, or answers are not charged for', async () => {
    const { server, check } = deployed()
    server.respond(() => new Response('data: {"type":"response.created","response":{"id":"resp_1"}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
    expect((await check()).problems).toEqual(expect.arrayContaining(['The model for chat does not answer. Its reply was cut off.']))
    const free = deployed()
    free.server.raw.exec('CREATE TRIGGER nothing_charged AFTER UPDATE OF credit_micros ON accounts WHEN NEW.credit_micros < OLD.credit_micros BEGIN UPDATE accounts SET credit_micros = OLD.credit_micros WHERE id = NEW.id; END')
    expect((await free.check()).problems).toEqual([expect.stringContaining('The answers were not charged to the account.')])
  })

  it('says when sign-in codes cannot be emailed', async () => {
    const { check } = deployed({ sendEmail: async () => { throw new Error('Resend refused the email (HTTP 403)') } })
    expect((await check()).problems).toEqual(['Sign-in codes cannot be emailed, so nobody can sign up or in. HTTP 503: Rolla could not send the email just now. Try again in a few minutes.'])
  })

  it('only warns where a limit of the day is in the way', async () => {
    const credit = deployed({}, { FREE_CREDIT_DAILY_BUDGET_USD: '1' })
    await credit.server.signUp('ada')
    expect(await credit.check()).toEqual({ problems: [], warnings: [expect.stringContaining('a limit for the day (daily-budget)')] })
    const codes = deployed({}, { EMAIL_CODES_PER_DAY: '1' })
    await codes.server.signIn('ada')
    expect(await codes.check()).toEqual({ problems: [], warnings: [expect.stringContaining('A sign-in code was not emailed')] })
  })

  it('reads the version from what Wrangler wrote', () => {
    const session = JSON.stringify({ type: 'wrangler-session', version: 1, wrangler_version: '4.176.0' })
    expect(deployedVersion(`${session}\n${JSON.stringify({ type: 'deploy', version: 1, worker_name: 'rolla-credits', version_id: VERSION })}\n`)).toBe(VERSION)
    expect(deployedVersion(`${session}\n`)).toBeNull()
  })
})
