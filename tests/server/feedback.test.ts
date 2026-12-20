import { describe, expect, it } from 'vitest'
import { testServer } from './harness'

const error = async (response: Response) => (await response.json() as { error: { code: string } }).error.code

describe('feedback from the app', () => {
  it('saves the feedback and emails it to the owner, replying to the sender', async () => {
    const server = testServer()
    const response = await server.call('POST', '/feedback', { body: { message: '  The quiz page is great.\nMore please.  ', email: ' Ada@Example.com ', appVersion: '0.1.0', platform: 'darwin' } })
    expect(await response.json()).toEqual({ sent: true })
    expect(server.alerts).toHaveLength(1)
    expect(server.alerts[0]).toMatchObject({ subject: 'Rolla feedback: The quiz page is great.…', replyTo: 'ada@example.com' })
    expect(server.alerts[0].text).toContain('The quiz page is great.\nMore please.')
    expect(server.alerts[0].text).toContain('App: 0.1.0 on darwin')
    expect(server.raw.prepare('SELECT message, email FROM feedback').all()).toEqual([{ message: 'The quiz page is great.\nMore please.', email: 'ada@example.com' }])
  })

  it('needs no session and no email', async () => {
    const server = testServer()
    expect((await server.call('POST', '/feedback', { body: { message: 'Hi' } })).status).toBe(200)
    expect(server.alerts[0].replyTo).toBeUndefined()
    expect(server.alerts[0].text).toContain('Reply to: no email given')
  })

  it('refuses empty or overlong feedback and a bad email', async () => {
    const server = testServer({}, { FEEDBACK_MAX_CHARS: '10' })
    for (const body of [{ message: '   ' }, { message: 'x'.repeat(11) }, { message: 'Hi', email: 'nope' }]) {
      const response = await server.call('POST', '/feedback', { body })
      expect(response.status).toBe(400)
      expect(['invalid_feedback', 'invalid_email']).toContain(await error(response))
    }
    expect(server.alerts).toHaveLength(0)
  })

  it('limits how much one network address sends in a day', async () => {
    const server = testServer({}, { FEEDBACK_PER_IP_PER_DAY: '2' })
    for (let i = 0; i < 2; i++) expect((await server.call('POST', '/feedback', { body: { message: `n${i}` } })).status).toBe(200)
    const refused = await server.call('POST', '/feedback', { body: { message: 'one more' } })
    expect([refused.status, await error(refused)]).toEqual([429, 'rate_limit_exceeded'])
    expect((await server.call('POST', '/feedback', { body: { message: 'other network' }, ip: '198.51.100.7' })).status).toBe(200)
    server.advance(24 * 3_600_000 + 1)
    expect((await server.call('POST', '/feedback', { body: { message: 'next day' } })).status).toBe(200)
  })

  it('keeps the feedback and still answers when the email fails', async () => {
    const server = testServer({ sendAlert: async () => { throw new Error('mail down') } })
    expect((await server.call('POST', '/feedback', { body: { message: 'Hi' } })).status).toBe(200)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM feedback').get()).toEqual({ count: 1 })
  })

  it('stops taking feedback for the day once everyone together has sent the day\'s limit', async () => {
    const server = testServer({}, { FEEDBACK_PER_DAY: '3' })
    const send = (index: number) => server.call('POST', '/feedback', { body: { message: `Note ${index}` }, ip: `198.51.100.${index}` })
    for (let index = 0; index < 3; index++) expect((await send(index)).status).toBe(200)
    expect((await send(3)).status).toBe(429)
    expect(server.alerts).toHaveLength(3)
    server.advance(25 * 3_600_000)
    expect((await send(4)).status).toBe(200)
  })
})
