// Which way each model call goes: an own key goes straight to OpenAI, and without one Rolla credit
// pays, through the Rolla server. These tests run the app's real AI SDK client against the Rolla
// server's real code, with OpenAI faked. They also check that nothing depends on the server being there.
import { generateText } from 'ai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handle } from '../server/src/app'
import { OpenAIAccess, SERVER_UNREACHABLE, type CreditSource } from '../src/main/openai-access'
import { RollaCredit } from '../src/main/rolla-credit'
import { apiAvailability } from '../src/shared/api-key'
import type { CreditStatus } from '../src/shared/credit'
import { CREDIT_MODEL } from '../src/shared/models'
import { openaiReply, testServer } from './server/harness'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

interface Sent { url: string; headers: Headers; body: Record<string, unknown> }

/**
 * Sends every request the app makes: to the Rolla server's code when it is for rolla.test, else to
 * the OpenAI fake. Returns what the app sent, and the server's handle on its own requests.
 */
function network(options: { serverDown?: boolean } = {}) {
  const server = testServer()
  const fromApp: Sent[] = []
  server.respond(() => openaiReply({ input: 1000, output: 500 }))
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const body = request.method === 'POST' ? await request.clone().json() as Record<string, unknown> : {}
    fromApp.push({ url: request.url, headers: request.headers, body })
    if (request.url.startsWith('https://rolla.test')) {
      if (options.serverDown) throw new TypeError('fetch failed')
      return handle(request, server.deps)
    }
    // Straight to OpenAI, with the user's own key.
    return openaiReply({ input: 10, output: 2 }, 'resp_direct')
  }))
  return { server, fromApp }
}

function creditOf(token: () => string, notes: string[] = []): CreditSource {
  const session = async () => ({ baseURL: 'https://rolla.test/v1', token: token() })
  return { enabled: () => true, session, restart: session, noteRequest: () => { notes.push('request') } }
}

const ask = (access: OpenAIAccess, model: Parameters<OpenAIAccess['runWith']>[0]) =>
  access.runWith(model, async languageModel => (await generateText({ model: languageModel, prompt: 'How do I finish the kimura?', maxRetries: 0 })).response.id)

describe('Rolla credit', () => {
  it('sends requests through the Rolla server, which forwards them to OpenAI with its own key and charges the credit', async () => {
    const { server, fromApp } = network()
    const token = await server.startDevice('ada')
    const notes: string[] = []
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token, notes))
    expect(await ask(access, CREDIT_MODEL)).toBe('resp_1')
    const sent = fromApp.at(-1)!
    expect(sent.url).toBe('https://rolla.test/v1/responses')
    expect(sent.headers.get('authorization')).toBe(`Bearer ${token}`)
    // The server sent it on to OpenAI with the server's key, not the session token.
    const forwarded = server.sent.at(-1)!
    expect(forwarded.url).toBe('https://api.openai.com/v1/responses')
    expect((forwarded.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-server-key')
    expect(server.account('ada').credit_micros).toBeLessThan(500_000)
    expect(notes).toEqual(['request'])
  })

  it('sends requests straight to OpenAI with an own key, even when credit could pay', async () => {
    const { server, fromApp } = network()
    const token = await server.startDevice('ada')
    const access = new OpenAIAccess(() => 'sk-own-openai', undefined, creditOf(() => token))
    expect(await ask(access, CREDIT_MODEL)).toBe('resp_direct')
    expect(fromApp.at(-1)!.url).toBe('https://api.openai.com/v1/responses')
    expect(fromApp.at(-1)!.headers.get('authorization')).toBe('Bearer sk-own-openai')
  })

  it('runs credit requests on the model and effort the server sets, whatever the app asks for', async () => {
    const { server, fromApp } = network()
    const token = await server.startDevice('ada')
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token))
    const id = await access.runWith('gpt-5.6-terra', async languageModel => (await generateText({ model: languageModel, prompt: 'How do I finish the kimura?', maxRetries: 0, providerOptions: { openai: { reasoningEffort: 'xhigh' } } })).response.id)
    expect(id).toBe('resp_1')
    // The app asked for Terra at extra-high effort; OpenAI got the server's Luna at medium.
    expect(fromApp.at(-1)!.body).toMatchObject({ model: 'gpt-5.6-terra', reasoning: { effort: 'xhigh' } })
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: CREDIT_MODEL, reasoning: { effort: 'medium' } })
  })

  it('says when the credit is used up', async () => {
    const { server } = network()
    const token = await server.startDevice('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 0').run()
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token))
    const error = await ask(access, CREDIT_MODEL).catch(caught => caught)
    expect(access.failed(error)).toBe('Your free Rolla credit is used up. Click Free credit in the top bar to choose how to keep going.')
  })
})

describe('without the Rolla server', () => {
  it('keeps an own key working when the server is down, and never contacts it', async () => {
    const { fromApp } = network({ serverDown: true })
    const access = new OpenAIAccess(() => 'sk-own-openai', undefined, creditOf(() => 'rolla_token'))
    expect(await ask(access, 'gpt-5.6-terra')).toBe('resp_direct')
    expect(fromApp.some(sent => sent.url.startsWith('https://rolla.test'))).toBe(false)
  })

  it('says the Rolla server is unreachable, not OpenAI, when credit cannot get through', async () => {
    vi.useFakeTimers()
    network({ serverDown: true })
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => 'rolla_token'))
    const result = ask(access, CREDIT_MODEL).catch(caught => caught)
    await vi.runAllTimersAsync()
    const error = await result
    expect(error.message).toBe(SERVER_UNREACHABLE)
    expect(access.failed(error)).toBe(SERVER_UNREACHABLE)
  })

  it('says the same when no session can be started, without sending anything to OpenAI', async () => {
    const { fromApp } = network()
    const credit: CreditSource = { enabled: () => true, session: async () => { throw new TypeError('fetch failed') }, restart: async () => { throw new TypeError('fetch failed') }, noteRequest: () => undefined }
    const access = new OpenAIAccess(() => null, undefined, credit)
    await expect(access.ready()).rejects.toThrow(SERVER_UNREACHABLE)
    await expect(ask(access, CREDIT_MODEL)).rejects.toThrow(SERVER_UNREACHABLE)
    expect(fromApp).toHaveLength(0)
  })

  it('has no credit at all in a build without a server address, and asks the network for nothing', async () => {
    const fetch = vi.fn()
    const changes: CreditStatus[] = []
    const credit = new RollaCredit({ url: null, device: async () => 'device', loadToken: async () => null, saveToken: async () => undefined, onChange: status => changes.push(status), fetch })
    expect(credit.enabled()).toBe(false)
    expect(await credit.refresh()).toEqual({ state: 'off' })
    expect(fetch).not.toHaveBeenCalled()
    await expect(new OpenAIAccess(() => null, undefined, credit).ready()).rejects.toThrow(/Set up AI access/)
    await expect(new OpenAIAccess(() => 'sk-own-openai', undefined, credit).ready()).resolves.toBeUndefined()
  })

  it('offers what the saved key allows whatever state the server is in', () => {
    const working = { state: 'checked' as const, checkedAt: '2026-12-18T00:00:00.000Z', check: { ok: true, problem: null, message: 'OK', missingModels: [] } }
    const states: CreditStatus[] = [{ state: 'off' }, { state: 'unreachable', message: 'Rolla could not reach its server for free credit.' }, { state: 'starting' }]
    for (const credit of states) expect(apiAvailability(working, credit)).toMatchObject({ usable: true, source: 'own-key' })
    // With no key, an unreachable server leaves everything off with a reason.
    expect(apiAvailability({ state: 'missing' }, states[1])).toMatchObject({ usable: false, source: 'credit', message: expect.stringMatching(/use your own API key/) })
  })

  it('offers only the credit model on credit', () => {
    const ready: CreditStatus = { state: 'ready', checkedAt: '2026-12-18T00:00:00.000Z', account: { remainingMicros: 400_000, grantedMicros: 500_000, usable: true, low: false, email: null } }
    expect(apiAvailability({ state: 'missing' }, ready)).toMatchObject({ usable: true, source: 'credit', models: [CREDIT_MODEL] })
  })
})
