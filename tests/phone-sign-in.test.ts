import { describe, expect, it } from 'vitest'
import { accountServer, SignedOut, type CreditsRequest } from '../phone/src/account'

type Call = Parameters<CreditsRequest>
function setUp(answer: { status: number; data: unknown } | Error) {
  const calls: Call[] = []
  const server = accountServer(async (...call) => { calls.push(call); if (answer instanceof Error) throw answer; return answer })
  return { server, calls }
}

describe('signing in on the phone', () => {
  it('sends the address and the code without what was typed around them', async () => {
    const { server, calls } = setUp({ status: 200, data: { token: 'session-1', account: { email: 'ana@example.com', handle: null } } })
    await server.sendCode(' ana@example.com ')
    expect(await server.signIn(' ana@example.com', '482 913')).toEqual({ session: 'session-1', email: 'ana@example.com', handle: null })
    expect(calls).toEqual([['POST', '/sign-in/code', { body: { email: 'ana@example.com' } }], ['POST', '/sign-in/verify', { body: { email: 'ana@example.com', code: '482913' } }]])
  })

  it('passes on what the server says is wrong', async () => {
    await expect(setUp({ status: 400, data: { error: { message: 'That code is wrong.' } } }).server.signIn('ana@example.com', '000000')).rejects.toThrow('That code is wrong.')
    await expect(setUp({ status: 500, data: '<html>' }).server.sendCode('ana@example.com')).rejects.toThrow('had a problem')
    await expect(setUp(new Error('ECONNREFUSED')).server.sendCode('ana@example.com')).rejects.toThrow('Check your internet connection')
    await expect(setUp({ status: 200, data: {} }).server.signIn('ana@example.com', '482913')).rejects.toThrow('Update the app')
  })

  it('tells a sign-in that ended from one that failed', async () => {
    const refused = { status: 401, data: { error: { message: 'Sign in again.' } } }
    await expect(setUp(refused).server.read('session-1')).rejects.toBeInstanceOf(SignedOut)
    await expect(setUp(refused).server.signIn('ana@example.com', '482913')).rejects.toThrow('Sign in again.')
    await expect(setUp(new Error('offline')).server.read('session-1')).rejects.not.toBeInstanceOf(SignedOut)
  })
})
