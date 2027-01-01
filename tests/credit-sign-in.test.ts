// Signing up and in to Rolla, and out again, from the app's side, against a fake credits server.
import { describe, expect, it } from 'vitest'
import { RollaCredit } from '../src/main/rolla-credit'
import type { CreditStatus } from '../src/shared/credit'

const account = (handle: string | null, extra: object = {}) => ({ remainingMicros: 400_000, grantedMicros: 500_000, usable: true, low: false, email: 'ada@example.com', handle, freeCreditWait: null, ...extra })
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const refusal = (status: number, code: string, message: string) => json(status, { error: { code, message } })

function credit(routes: Record<string, Array<ReturnType<typeof json>>>, saved: string | null = null) {
  const sent: Array<{ path: string; auth?: string; body?: unknown }> = []
  const statuses: CreditStatus[] = []
  const tokens: Array<string | null> = []
  const instance = new RollaCredit({
    url: 'https://credits.test',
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

describe('a computer nobody is signed in on', () => {
  it('asks the server nothing, and connects no phone', async () => {
    const { instance, sent } = credit({})
    expect(instance.phoneAccount()).toBeNull()
    expect(await instance.refresh()).toEqual({ state: 'signed-out' })
    expect(instance.phoneAccount()).toEqual({ needed: true, session: null })
    await expect(instance.session()).rejects.toThrow('signed out')
    expect(sent).toEqual([])
  })

  it('needs no account where there is no server to have one with', () => {
    const instance = new RollaCredit({ url: null, loadToken: async () => null, saveToken: async () => undefined, onChange: () => undefined })
    expect(instance.phoneAccount()).toEqual({ needed: false })
  })
})

describe('signing up', () => {
  it('takes a code, then a handle, and only then has credit and connects phones', async () => {
    const { instance, sent, tokens } = credit({
      '/sign-in/code': [json(200, { email: 'ada@example.com' })],
      '/sign-in/verify': [json(200, { token: 'rolla_new', account: account(null, { remainingMicros: 0, grantedMicros: 0, usable: false }) })],
      '/handle?name=ada': [json(200, { handle: 'ada', free: true })],
      '/account/handle': [json(200, account('ada'))]
    })
    await instance.refresh()
    await instance.requestSignInCode(' ada@example.com ')
    expect(await instance.signIn('ada@example.com', ' 123456 ')).toEqual({ state: 'needs-handle', email: 'ada@example.com' })
    expect(instance.phoneAccount()).toEqual({ needed: true, session: null })
    expect(await instance.handleFree('ada')).toBe(true)
    expect(await instance.setHandle('ada')).toMatchObject({ state: 'ready', account: { handle: 'ada', usable: true } })
    expect(instance.phoneAccount()).toMatchObject({ needed: true, session: 'rolla_new', handle: 'ada' })
    expect(sent).toEqual([
      { path: '/sign-in/code', auth: undefined, body: { email: 'ada@example.com' } },
      { path: '/sign-in/verify', auth: undefined, body: { email: 'ada@example.com', code: '123456' } },
      { path: '/handle?name=ada', auth: 'Bearer rolla_new', body: undefined },
      { path: '/account/handle', auth: 'Bearer rolla_new', body: { handle: 'ada' } }
    ])
    expect(tokens).toEqual(['rolla_new'])
    expect((await instance.session()).token).toBe('rolla_new')
  })

  it('passes on why a code or a handle was refused, and keeps what was there', async () => {
    const { instance, tokens } = credit({
      '/sign-in/verify': [refusal(400, 'invalid_code', 'That code is not right. Check the email and try again.')],
      '/account/handle': [refusal(409, 'handle_taken', '@kimura is taken. Try another.')],
      '/account': [json(200, account('ada'))]
    }, 'rolla_saved')
    await instance.refresh()
    await expect(instance.signIn('ada@example.com', '000000')).rejects.toThrow('That code is not right')
    await expect(instance.setHandle('kimura')).rejects.toThrow('@kimura is taken')
    expect(instance.current()).toMatchObject({ state: 'ready', account: { handle: 'ada' } })
    expect(tokens).toEqual([])
    await expect(credit({}).instance.requestSignInCode('ada@example.com')).rejects.toThrow('could not reach its server')
  })

  it('is not undone by an answer from before the handle was chosen', async () => {
    let answer!: () => void
    const instance = new RollaCredit({
      url: 'https://credits.test', loadToken: async () => 'rolla_saved', saveToken: async () => undefined, onChange: () => undefined,
      fetch: async url => {
        if (!url.endsWith('/account')) return json(200, account('ada'))
        await new Promise<void>(done => { answer = done })
        return json(200, account(null))
      }
    })
    const asking = instance.refresh()
    await new Promise(done => setTimeout(done))
    await instance.setHandle('ada')
    answer()
    await asking
    expect(instance.current()).toMatchObject({ state: 'ready', account: { handle: 'ada' } })
  })

  it('asks when the credit comes, when there is none on the account yet', async () => {
    const wait = { reason: 'daily-budget', at: Date.now() + 3_600_000 }
    const none = { remainingMicros: 0, grantedMicros: 0, usable: false }
    const { instance, sent } = credit({
      '/sign-in/verify': [json(200, { token: 'rolla_back', account: account('ada', none) })],
      '/account': [json(200, account('ada', { ...none, freeCreditWait: wait }))]
    })
    expect(await instance.signIn('ada@example.com', '123456')).toMatchObject({ state: 'ready', account: { freeCreditWait: wait } })
    expect(sent.map(request => request.path)).toEqual(['/sign-in/verify', '/account'])
  })
})

describe('signing out', () => {
  it('forgets the session at once, and ends it on the server if that can be reached', async () => {
    const { instance, sent, tokens } = credit({}, 'rolla_saved')
    expect(await instance.signOut()).toEqual({ state: 'signed-out' })
    expect(sent).toEqual([{ path: '/sign-out', auth: 'Bearer rolla_saved', body: undefined }])
    expect(tokens).toEqual([null])
    expect(instance.phoneAccount()).toEqual({ needed: true, session: null })
  })

  it('happens by itself when the server no longer knows the session', async () => {
    const { instance, tokens } = credit({ '/account': [refusal(401, 'invalid_api_key', 'Unknown session.')] }, 'rolla_old')
    expect(await instance.refresh()).toEqual({ state: 'signed-out' })
    expect(tokens).toEqual([null])
  })

  it('does not happen because the server is out of reach: phones go on with the session there is', async () => {
    const { instance, tokens, statuses } = credit({}, 'rolla_saved')
    expect(await instance.refresh()).toMatchObject({ state: 'unreachable' })
    expect(instance.phoneAccount()).toEqual({ needed: true, session: 'rolla_saved' })
    expect(tokens).toEqual([])
    // Told as soon as the session is read, before the server has answered.
    expect(statuses[0]).toEqual({ state: 'starting' })
  })

  it('is not undone by an answer that was on its way', async () => {
    let answer!: () => void
    const instance = new RollaCredit({
      url: 'https://credits.test', loadToken: async () => 'rolla_saved', saveToken: async () => undefined, onChange: () => undefined,
      fetch: async url => {
        if (url.endsWith('/account')) await new Promise<void>(done => { answer = done })
        return json(200, account('ada'))
      }
    })
    const asking = instance.refresh()
    await new Promise(done => setTimeout(done))
    await instance.signOut()
    answer()
    await asking
    expect(instance.current()).toEqual({ state: 'signed-out' })
  })
})

describe('deleting the account', () => {
  it('signs out once the server has deleted it', async () => {
    const { instance, sent, tokens } = credit({ '/account/delete': [json(200, { deleted: true })] }, 'rolla_saved')
    expect(await instance.deleteAccount()).toEqual({ state: 'signed-out' })
    expect(sent).toEqual([{ path: '/account/delete', auth: 'Bearer rolla_saved', body: {} }])
    expect(tokens).toEqual([null])
  })

  it('changes nothing when the server could not', async () => {
    const { instance, tokens } = credit({}, 'rolla_saved')
    await expect(instance.deleteAccount()).rejects.toThrow('could not reach its server')
    expect(tokens).toEqual([])
    expect((await instance.session()).token).toBe('rolla_saved')
  })
})

describe('the phones signed in to the account', () => {
  it('are looked up by what the server calls their sign-ins', async () => {
    const { instance, sent } = credit({ '/session/ended': [json(200, { ended: ['b', 'made up'] })] }, 'rolla_saved')
    expect(await instance.endedAmong(['a', 'b'])).toEqual(['b'])
    expect(sent.at(-1)).toEqual({ path: '/session/ended', auth: 'Bearer rolla_saved', body: { sessions: ['a', 'b'] } })
  })

  it('are all kept when the server doesn’t say', async () => {
    await expect(credit({ '/session/ended': [refusal(500, 'server_error', 'Broken.')] }, 'rolla_saved').instance.endedAmong(['a'])).rejects.toThrow()
    await expect(credit({ '/session/ended': [json(200, {})] }, 'rolla_saved').instance.endedAmong(['a'])).rejects.toThrow('did not say')
  })
})
