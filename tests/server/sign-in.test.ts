import { describe, expect, it } from 'vitest'
import { device, testServer } from './harness'

type Body = { token?: string; account?: { email: string | null; remainingMicros: number }; error?: { code: string; message: string } }
const read = async (response: Response) => ({ status: response.status, ...(await response.json() as Body) })

/** Starts a Mac, then signs it in with a code emailed to the address. Returns the new token. */
async function signIn(server: ReturnType<typeof testServer>, token: string, email: string, ip?: string) {
  expect((await server.call('POST', '/sign-in/code', { token, body: { email }, ip })).status).toBe(200)
  return read(await server.call('POST', '/sign-in/verify', { token, body: { email, code: server.codeFor(email.trim().toLowerCase()) }, ip }))
}

describe('signing in with an email code', () => {
  it('links the Mac\'s account to the address, keeping its credit, and swaps the session', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const result = await signIn(server, token, ' Ada@Example.com ')
    expect(result).toMatchObject({ status: 200, account: { email: 'ada@example.com', remainingMicros: 1_000_000 } })
    expect(server.emails).toHaveLength(1)
    expect(server.emails[0]).toMatchObject({ to: 'ada@example.com', subject: expect.stringMatching(/^Your Rolla sign-in code: \d{6}$/) })
    expect(server.emails[0].text).toContain('15 minutes')
    expect(JSON.stringify(server.raw.prepare('SELECT * FROM email_codes').all())).not.toContain(server.codeFor('ada@example.com'))
    expect((await server.call('GET', '/account', { token })).status).toBe(401)
    expect(await read(await server.call('GET', '/account', { token: result.token }))).toMatchObject({ status: 200, email: 'ada@example.com' })
  })

  it('moves a second Mac onto the account the address is linked to', async () => {
    const server = testServer()
    await signIn(server, await server.startDevice('ada-laptop'), 'ada@example.com')
    server.raw.prepare('UPDATE accounts SET credit_micros = 123 WHERE email = ?').run('ada@example.com')
    const desktop = await signIn(server, await server.startDevice('ada-desktop'), 'ada@example.com')
    expect(desktop.account).toMatchObject({ email: 'ada@example.com', remainingMicros: 123 })
    // The second Mac's own account keeps its credit, unlinked, for if it signs out.
    expect(server.account('ada-desktop')).toMatchObject({ credit_micros: 1_000_000, email: null })
  })

  it('keeps an account linked to an email from being opened with the device hash alone', async () => {
    const server = testServer()
    const signedIn = await signIn(server, await server.startDevice('ada'), 'ada@example.com')
    const start = await read(await server.call('POST', '/start', { body: { device: device('ada') } }))
    expect(start).toMatchObject({ status: 403, error: { code: 'sign_in_required' } })
    // The signed-in session is untouched.
    expect((await server.call('GET', '/account', { token: signedIn.token })).status).toBe(200)
  })

  it('signs out, and the Mac goes back to its own account', async () => {
    const server = testServer()
    await signIn(server, await server.startDevice('ada'), 'ada@example.com')
    const desktop = await signIn(server, await server.startDevice('desk'), 'ada@example.com')
    expect((await server.call('POST', '/sign-out', { token: desktop.token })).status).toBe(200)
    expect((await server.call('GET', '/account', { token: desktop.token })).status).toBe(401)
    const again = await read(await server.call('POST', '/start', { body: { device: device('desk') } }))
    expect(again).toMatchObject({ status: 200, account: { email: null, remainingMicros: 1_000_000 } })
  })

  it('refuses a wrong code, then stops the code after too many tries', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    await server.call('POST', '/sign-in/code', { token, body: { email: 'ada@example.com' } })
    const right = server.codeFor('ada@example.com')
    const wrong = right === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 4; attempt++) expect((await read(await server.call('POST', '/sign-in/verify', { token, body: { email: 'ada@example.com', code: wrong } }))).error?.code).toBe('invalid_code')
    expect((await read(await server.call('POST', '/sign-in/verify', { token, body: { email: 'ada@example.com', code: wrong } }))).error?.message).toMatch(/no longer be used/)
    expect((await read(await server.call('POST', '/sign-in/verify', { token, body: { email: 'ada@example.com', code: right } }))).error?.code).toBe('code_expired')
  })

  it('accepts a code once, only before it expires, and only the latest one', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const verify = (code: string, as = token) => server.call('POST', '/sign-in/verify', { token: as, body: { email: 'ada@example.com', code } })
    await server.call('POST', '/sign-in/code', { token, body: { email: 'ada@example.com' } })
    server.advance(16 * 60_000)
    expect((await read(await verify(server.codeFor('ada@example.com')))).error?.code).toBe('code_expired')
    await server.call('POST', '/sign-in/code', { token, body: { email: 'ada@example.com' } })
    const first = server.codeFor('ada@example.com')
    await server.call('POST', '/sign-in/code', { token, body: { email: 'ada@example.com' } })
    const latest = server.codeFor('ada@example.com')
    if (first !== latest) expect((await read(await verify(first))).error?.code).toBe('invalid_code')
    const signedIn = await read(await verify(latest))
    expect(signedIn.status).toBe(200)
    expect((await read(await verify(`${latest.slice(0, 3)} ${latest.slice(3)}`, signedIn.token))).error?.code).toBe('code_expired')
  })

  it('limits codes per address and per network, from the settings', async () => {
    const server = testServer({}, { EMAIL_CODES_PER_ADDRESS_PER_HOUR: '2', EMAIL_CODES_PER_IP_PER_HOUR: '3' })
    const token = await server.startDevice('ada')
    const ask = (email: string, ip?: string) => server.call('POST', '/sign-in/code', { token, body: { email }, ip })
    expect([(await ask('a@example.com')).status, (await ask('a@example.com')).status, (await ask('a@example.com')).status]).toEqual([200, 200, 429])
    expect([(await ask('b@example.com')).status, (await ask('c@example.com')).status]).toEqual([200, 429])
    expect((await ask('c@example.com', '198.51.100.7')).status).toBe(200)
    server.advance(61 * 60_000)
    expect((await ask('a@example.com')).status).toBe(200)
  })

  it('says so when the email cannot be sent, without using up the address\'s codes', async () => {
    const server = testServer({ sendEmail: async () => { throw new Error('Resend is down') } }, { EMAIL_CODES_PER_ADDRESS_PER_HOUR: '1' })
    const token = await server.startDevice('ada')
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await read(await server.call('POST', '/sign-in/code', { token, body: { email: 'ada@example.com' } }))).toMatchObject({ status: 503, error: { code: 'email_not_sent' } })
    }
  })

  it('signs a Mac in without a session, but only to an address that is linked already', async () => {
    const server = testServer()
    const first = await signIn(server, await server.startDevice('ada'), 'ada@example.com')
    await server.call('POST', '/sign-out', { token: first.token })
    // The Mac's own account is linked, so /start refuses it: it signs in with no session.
    await server.call('POST', '/sign-in/code', { body: { email: 'ada@example.com' } })
    const back = await read(await server.call('POST', '/sign-in/verify', { body: { email: 'ada@example.com', code: server.codeFor('ada@example.com') } }))
    expect(back).toMatchObject({ status: 200, account: { email: 'ada@example.com' } })
    await server.call('POST', '/sign-in/code', { body: { email: 'new@example.com' } })
    const unknown = await read(await server.call('POST', '/sign-in/verify', { body: { email: 'new@example.com', code: server.codeFor('new@example.com') } }))
    expect(unknown).toMatchObject({ status: 404, error: { code: 'no_account' } })
  })

  it('needs a real address', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    expect((await read(await server.call('POST', '/sign-in/code', { token, body: { email: 'not an email' } }))).error?.code).toBe('invalid_email')
    expect(server.emails).toHaveLength(0)
  })

  it('uses the signed-in address when someone asks for the plan without giving one', async () => {
    const server = testServer()
    const signedIn = await signIn(server, await server.startDevice('ada'), 'ada@example.com')
    await server.call('POST', '/plan/interest', { token: signedIn.token, body: {} })
    expect(server.alerts.at(-1)?.text).toContain('Email: ada@example.com')
  })

  it('counts guesses sent together, so no more than the allowed tries are checked', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    await server.call('POST', '/sign-in/code', { token, body: { email: 'ada@example.com' } })
    const real = server.codeFor('ada@example.com')
    const guesses = Array.from({ length: 60 }, (_, index) => String(index).padStart(6, '0')).filter(code => code !== real)
    const replies = await Promise.all(guesses.map(async code => ((await (await server.call('POST', '/sign-in/verify', { body: { email: 'ada@example.com', code } })).json()) as { error: { code: string } }).error.code))
    expect(replies.filter(code => code === 'invalid_code')).toHaveLength(5)
    expect(replies.filter(code => code === 'code_expired')).toHaveLength(guesses.length - 5)
    // The real code no longer works either: its tries are used up.
    expect((await server.call('POST', '/sign-in/verify', { token, body: { email: 'ada@example.com', code: real } })).status).toBe(400)
  })

  it('stops emailing codes for the day once the day\'s limit for everyone is reached', async () => {
    const server = testServer({}, { EMAIL_CODES_PER_DAY: '3' })
    const ask = (index: number) => server.call('POST', '/sign-in/code', { body: { email: `person${index}@example.com` }, ip: `198.51.100.${index}` })
    for (let index = 0; index < 3; index++) expect((await ask(index)).status).toBe(200)
    expect((await ask(3)).status).toBe(429)
    expect(server.emails).toHaveLength(3)
  })
})
