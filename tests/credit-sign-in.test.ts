// Signing in to Rolla with an email code, from the app's side, against a fake credits server.
import { describe, expect, it } from 'vitest'
import { RollaCredit } from '../src/main/rolla-credit'
import { apiAvailability } from '../src/shared/api-key'
import type { CreditStatus } from '../src/shared/credit'

const account = (email: string | null, remaining = 400_000) => ({ remainingMicros: remaining, grantedMicros: 500_000, usable: true, low: false, email })
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const refusal = (status: number, code: string, message: string) => json(status, { error: { code, message } })

function credit(routes: Record<string, Array<ReturnType<typeof json>>>, saved: string | null = null) {
  const sent: Array<{ path: string; auth?: string; body?: unknown }> = []
  const statuses: CreditStatus[] = []
  const tokens: Array<string | null> = []
  const instance = new RollaCredit({
    url: 'https://credits.test', device: async () => 'f'.repeat(64),
    loadToken: async () => saved, saveToken: async token => { tokens.push(token) },
    onChange: status => statuses.push(status),
    fetch: async (url, init) => {
      const path = url.replace('https://credits.test', '')
      sent.push({ path, auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : undefined })
      const answers = routes[path] ?? []
      const answer = answers.length > 1 ? answers.shift()! : answers[0]
      if (!answer) throw new TypeError('fetch failed')
      return answer
    }
  })
  return { instance, sent, statuses, tokens }
}

describe('signing in to Rolla', () => {
  it('asks for a code with the current session, then saves the session the code gives', async () => {
    const { instance, sent, tokens } = credit({
      '/sign-in/code': [json(200, { email: 'ada@example.com' })],
      '/sign-in/verify': [json(200, { token: 'rolla_signed_in', account: account('ada@example.com') })]
    }, 'rolla_device')
    await instance.session()
    await instance.requestSignInCode(' ada@example.com ')
    const status = await instance.signIn('ada@example.com', ' 123456 ')
    expect(sent).toEqual([
      { path: '/sign-in/code', auth: 'Bearer rolla_device', body: { email: 'ada@example.com' } },
      { path: '/sign-in/verify', auth: 'Bearer rolla_device', body: { email: 'ada@example.com', code: '123456' } }
    ])
    expect(tokens).toEqual(['rolla_signed_in'])
    expect(status).toMatchObject({ state: 'ready', account: { email: 'ada@example.com' } })
    expect((await instance.session()).token).toBe('rolla_signed_in')
  })

  it('passes on why a code was refused', async () => {
    const { instance, tokens } = credit({ '/sign-in/verify': [refusal(400, 'invalid_code', 'That code is not right. Check the email and try again.')] }, 'rolla_device')
    await expect(instance.signIn('ada@example.com', '000000')).rejects.toThrow('That code is not right')
    expect(tokens).toEqual([])
    await expect(credit({}).instance.requestSignInCode('ada@example.com')).rejects.toThrow('could not reach its server')
  })

  it('waits for sign-in when this Mac\'s account is linked to an email, without asking again', async () => {
    const message = 'This Mac\'s Rolla account is linked to an email address. Sign in with it to keep using Rolla credit.'
    const { instance, sent } = credit({ '/start': [refusal(403, 'sign_in_required', message)] })
    expect(await instance.refresh()).toEqual({ state: 'sign-in-required', message })
    expect(await instance.refresh()).toEqual({ state: 'sign-in-required', message })
    expect(sent.filter(request => request.path === '/start')).toHaveLength(1)
    expect(apiAvailability({ state: 'missing' }, instance.current())).toMatchObject({ usable: false, source: 'credit', message: expect.stringContaining('Sign in with it') })
  })

  it('signs in with no session when the Mac has none', async () => {
    const { instance, sent } = credit({
      '/start': [refusal(403, 'sign_in_required', 'Sign in.')],
      '/sign-in/verify': [json(200, { token: 'rolla_back', account: account('ada@example.com') })]
    })
    await instance.refresh()
    expect(await instance.signIn('ada@example.com', '123456')).toMatchObject({ state: 'ready' })
    expect(sent.at(-1)).toMatchObject({ path: '/sign-in/verify', auth: undefined })
  })

  it('signs out, forgets the session and starts again on the Mac\'s own account', async () => {
    const { instance, sent, tokens } = credit({
      '/sign-out': [json(200, { signedOut: true })],
      '/start': [json(200, { token: 'rolla_own', account: account(null, 500_000) })]
    }, 'rolla_signed_in')
    await instance.session()
    expect(await instance.signOut()).toMatchObject({ state: 'ready', account: { email: null, remainingMicros: 500_000 } })
    expect(sent.map(request => [request.path, request.auth])).toEqual([['/sign-out', 'Bearer rolla_signed_in'], ['/start', undefined]])
    expect(tokens).toEqual([null, 'rolla_own'])
  })
})
