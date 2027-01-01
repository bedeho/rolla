import { describe, expect, it } from 'vitest'
import { testServer } from './harness'

type Body = { token?: string; account?: { email: string; handle: string | null; remainingMicros: number }; error?: { code: string; message: string } }
const read = async (response: Response) => ({ status: response.status, ...(await response.json() as Body) })
type Server = ReturnType<typeof testServer>
const ADA = 'ada@example.com'
const ask = (server: Server, email: string = ADA, ip?: string) => server.call('POST', '/sign-in/code', { body: { email }, ip })
const verify = async (server: Server, code: string, email = ADA, token?: string) => read(await server.call('POST', '/sign-in/verify', { body: { email, code }, token }))

describe('signing up and in with an email code', () => {
  it('makes an account for an address that has none', async () => {
    const server = testServer()
    expect(await (await ask(server, ' Ada@Example.com ')).json()).toEqual({ email: ADA })
    expect(server.emails).toHaveLength(1)
    expect(server.emails[0]).toMatchObject({ to: ADA, subject: expect.stringMatching(/^Your Rolla code: \d{6}$/) })
    expect(server.emails[0].text).toContain('15 minutes')
    expect(JSON.stringify(server.raw.prepare('SELECT * FROM email_codes').all())).not.toContain(server.codeFor(ADA))
    // Nothing is made for an address until it is proved.
    expect(server.account('ada')).toBeUndefined()
    const result = await verify(server, server.codeFor(ADA))
    expect(result).toMatchObject({ status: 200, account: { email: ADA, handle: null, remainingMicros: 0 } })
    expect(result.token).toMatch(/^rolla_[0-9a-f]{64}$/)
    expect(await read(await server.call('GET', '/account', { token: result.token }))).toMatchObject({ status: 200, email: ADA })
  })

  it('opens the same account from another computer, and the first stays signed in', async () => {
    const server = testServer()
    const laptop = await server.signUp('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 123').run()
    await ask(server)
    const desktop = await verify(server, server.codeFor(ADA))
    expect(desktop.account).toMatchObject({ email: ADA, handle: 'ada', remainingMicros: 123 })
    for (const token of [laptop, desktop.token]) expect((await server.call('GET', '/account', { token })).status).toBe(200)
  })

  it('answers the same whether or not an address has an account', async () => {
    const server = testServer()
    await server.signUp('ada')
    const replies = await Promise.all(['ada@example.com', 'bob@example.com'].map(async email => { const reply = await ask(server, email); return [reply.status, Object.keys(await reply.json() as object)] }))
    expect(replies[0]).toEqual(replies[1])
  })

  it('ends the session a computer had when it signs in to another account', async () => {
    const server = testServer()
    const ada = await server.signUp('ada')
    const bo = await server.signIn('bo', undefined, ada)
    expect((await server.call('GET', '/account', { token: ada })).status).toBe(401)
    expect((await server.call('GET', '/account', { token: bo })).status).toBe(200)
    // Ada's account is untouched: they can sign in to it again.
    expect(server.account('ada')).toMatchObject({ handle: 'ada', credit_micros: 1_000_000 })
  })

  it('signs out', async () => {
    const server = testServer()
    const token = await server.signUp('ada')
    expect((await server.call('POST', '/sign-out', { token })).status).toBe(200)
    expect((await server.call('GET', '/account', { token })).status).toBe(401)
  })

  it('refuses a wrong code, then stops the code after too many tries', async () => {
    const server = testServer()
    await ask(server)
    const right = server.codeFor(ADA)
    const wrong = right === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 4; attempt++) expect((await verify(server, wrong)).error?.code).toBe('invalid_code')
    expect((await verify(server, wrong)).error?.message).toMatch(/no longer be used/)
    expect((await verify(server, right)).error?.code).toBe('code_expired')
    expect(server.account('ada')).toBeUndefined()
  })

  it('accepts a code once, only before it expires, and only the latest one', async () => {
    const server = testServer()
    await ask(server)
    server.advance(16 * 60_000)
    expect((await verify(server, server.codeFor(ADA))).error?.code).toBe('code_expired')
    await ask(server)
    const first = server.codeFor(ADA)
    await ask(server)
    const latest = server.codeFor(ADA)
    if (first !== latest) expect((await verify(server, first)).error?.code).toBe('invalid_code')
    expect((await verify(server, `${latest.slice(0, 3)} ${latest.slice(3)}`)).status).toBe(200)
    expect((await verify(server, latest)).error?.code).toBe('code_expired')
  })

  it('limits codes per address and per network, from the settings', async () => {
    const server = testServer({}, { EMAIL_CODES_PER_ADDRESS_PER_HOUR: '2', EMAIL_CODES_PER_IP_PER_HOUR: '3' })
    const status = async (email: string, ip?: string) => (await ask(server, email, ip)).status
    expect([await status('a@example.com'), await status('a@example.com'), await status('a@example.com')]).toEqual([200, 200, 429])
    expect([await status('b@example.com'), await status('c@example.com')]).toEqual([200, 429])
    expect(await status('c@example.com', '198.51.100.7')).toBe(200)
    server.advance(61 * 60_000)
    expect(await status('a@example.com')).toBe(200)
  })

  it('says so when the email cannot be sent, without using up the address\'s codes', async () => {
    const server = testServer({ sendEmail: async () => { throw new Error('Resend is down') } }, { EMAIL_CODES_PER_ADDRESS_PER_HOUR: '1' })
    for (let attempt = 0; attempt < 2; attempt++) expect(await read(await ask(server))).toMatchObject({ status: 503, error: { code: 'email_not_sent' } })
  })

  it('needs a real address', async () => {
    const server = testServer()
    // The email service would send each of the later ones to ada@example.com, so they would be as many accounts.
    for (const address of ['not an email', 'a<ada@example.com>', 'ada b@example.com', '"b"ada@example.com', 'bo@example.com,ada@example.com', 'ada@example'])
      expect((await read(await ask(server, address))).error?.code, address).toBe('invalid_email')
    expect(server.emails).toHaveLength(0)
  })

  it('counts guesses sent together, so no more than the allowed tries are checked', async () => {
    const server = testServer()
    await ask(server)
    const real = server.codeFor(ADA)
    const guesses = Array.from({ length: 60 }, (_, index) => String(index).padStart(6, '0')).filter(code => code !== real)
    const replies = await Promise.all(guesses.map(async code => (await verify(server, code)).error?.code))
    expect(replies.filter(code => code === 'invalid_code')).toHaveLength(5)
    expect(replies.filter(code => code === 'code_expired')).toHaveLength(guesses.length - 5)
    // The real code no longer works either: its tries are used up.
    expect((await verify(server, real)).status).toBe(400)
  })

  it('keeps one network from using up the codes of everyone', async () => {
    const server = testServer({}, { EMAIL_CODES_PER_IP_PER_HOUR: '2', EMAIL_CODES_PER_IP_PER_DAY: '3' })
    const status = async (name: string, ip?: string) => (await ask(server, `${name}@example.com`, ip)).status
    expect([await status('a'), await status('b')]).toEqual([200, 200])
    server.advance(61 * 60_000)
    expect([await status('c'), await status('d')]).toEqual([200, 429])
    expect(await status('d', '198.51.100.7')).toBe(200)
    server.advance(24 * 3_600_000)
    expect(await status('d')).toBe(200)
  })

  it('stops emailing codes for the day once the day\'s limit for everyone is reached', async () => {
    const server = testServer({}, { EMAIL_CODES_PER_DAY: '3' })
    for (let index = 0; index < 3; index++) expect((await ask(server, `person${index}@example.com`, `198.51.100.${index}`)).status).toBe(200)
    expect((await ask(server, 'person3@example.com', '198.51.100.3')).status).toBe(429)
    expect(server.emails).toHaveLength(3)
  })
})
