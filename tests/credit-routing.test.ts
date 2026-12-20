// Which way each model call goes: an own key goes straight to its provider, and without one Rolla
// credit pays, through the Rolla server, for OpenAI and Claude alike. These tests run the app's
// real AI SDK clients against the Rolla server's real code, with OpenAI and Anthropic faked. They
// also check that nothing depends on the server being there.
import { generateText } from 'ai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handle } from '../server/src/app'
import { OpenAIAccess, SERVER_UNREACHABLE, type CreditSource } from '../src/main/openai-access'
import { RollaCredit } from '../src/main/rolla-credit'
import { apiAvailability, claudeAvailability } from '../src/shared/api-key'
import type { CreditStatus } from '../src/shared/credit'
import { CLAUDE_ANALYSIS_MODELS, CLAUDE_CREDIT_MODEL, CREDIT_MODEL } from '../src/shared/models'
import { anthropicReply, openaiReply, testServer } from './server/harness'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

interface Sent { url: string; headers: Headers; body: Record<string, unknown> }

/**
 * Sends every request the app makes: to the Rolla server's code when it is for rolla.test, else to
 * the provider fakes. Returns what the app sent, and the server's handle on its own requests.
 */
function network(options: { serverDown?: boolean } = {}) {
  const server = testServer()
  const fromApp: Sent[] = []
  server.respond(url => url.includes('anthropic') ? anthropicReply({ input: 600, output: 40 }) : openaiReply({ input: 1000, output: 500 }))
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const body = request.method === 'POST' ? await request.clone().json() as Record<string, unknown> : {}
    fromApp.push({ url: request.url, headers: request.headers, body })
    if (request.url.startsWith('https://rolla.test')) {
      if (options.serverDown) throw new TypeError('fetch failed')
      return handle(request, server.deps)
    }
    // Straight to a provider, with the user's own key.
    return request.url.includes('anthropic') ? anthropicReply({ input: 10, output: 2 }, 'msg_direct') : openaiReply({ input: 10, output: 2 }, 'resp_direct')
  }))
  return { server, fromApp }
}

function creditOf(token: () => string, notes: string[] = []): CreditSource {
  const session = async () => ({ baseURL: 'https://rolla.test/v1', token: token() })
  return { enabled: () => true, session, restart: session, noteRequest: () => { notes.push('request') } }
}

const ask = (access: OpenAIAccess, model: Parameters<OpenAIAccess['runWith']>[0]) =>
  access.runWith(model, async languageModel => (await generateText({ model: languageModel, prompt: 'How do I finish the kimura?', maxRetries: 0 })).response.id)

describe('Rolla credit for every provider', () => {
  it('sends Claude Haiku through the Rolla server, which forwards it to Anthropic with its own key and charges the credit', async () => {
    const { server, fromApp } = network()
    const token = await server.startDevice('ada')
    const notes: string[] = []
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token, notes), () => null)
    expect(await ask(access, CLAUDE_CREDIT_MODEL)).toBe('msg_1')
    const sent = fromApp.at(-1)!
    expect(sent.url).toBe('https://rolla.test/v1/messages')
    expect(sent.headers.get('authorization')).toBe(`Bearer ${token}`)
    expect(sent.headers.get('x-api-key')).toBeNull()
    expect(sent.body.model).toBe(CLAUDE_CREDIT_MODEL)
    // The server sent it on to Anthropic with the server's key, not the session token.
    const forwarded = server.sent.at(-1)!
    expect(forwarded.url).toBe('https://api.anthropic.com/v1/messages')
    expect((forwarded.init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-server-key')
    expect(server.account('ada').credit_micros).toBeLessThan(500_000)
    expect(notes).toEqual(['request'])
  })

  it('sends Luna through the Rolla server too, to OpenAI', async () => {
    const { server, fromApp } = network()
    const token = await server.startDevice('ada')
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token), () => null)
    expect(await ask(access, CREDIT_MODEL)).toBe('resp_1')
    expect(fromApp.at(-1)!.url).toBe('https://rolla.test/v1/responses')
    expect(server.sent.at(-1)!.url).toBe('https://api.openai.com/v1/responses')
  })

  it('uses an own key for its provider and credit for the other', async () => {
    const { server, fromApp } = network()
    const token = await server.startDevice('ada')
    const access = new OpenAIAccess(() => 'sk-own-openai', undefined, creditOf(() => token), () => null)
    expect(await ask(access, CREDIT_MODEL)).toBe('resp_direct')
    expect(fromApp.at(-1)!.url).toBe('https://api.openai.com/v1/responses')
    expect(fromApp.at(-1)!.headers.get('authorization')).toBe('Bearer sk-own-openai')
    expect(await ask(access, CLAUDE_CREDIT_MODEL)).toBe('msg_1')
    expect(fromApp.at(-1)!.url).toBe('https://rolla.test/v1/messages')
  })

  it('sends Claude straight to Anthropic with an own Anthropic key, even when credit could pay', async () => {
    const { fromApp } = network()
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => 'rolla_unused'), () => 'sk-ant-own')
    expect(await ask(access, 'claude-sonnet-5-5')).toBe('msg_direct')
    expect(fromApp.at(-1)!.url).toBe('https://api.anthropic.com/v1/messages')
    expect(fromApp.at(-1)!.headers.get('x-api-key')).toBe('sk-ant-own')
  })

  it('runs credit requests on the model and effort the server sets, whatever the app asks for', async () => {
    const { server, fromApp } = network()
    const token = await server.startDevice('ada')
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token), () => null)
    const send = (model: 'claude-opus-5-5' | 'gpt-5.6-terra', providerOptions: Parameters<typeof generateText>[0]['providerOptions']) =>
      access.runWith(model, async languageModel => (await generateText({ model: languageModel, prompt: 'How do I finish the kimura?', maxRetries: 0, providerOptions })).response.id)
    expect(await send('claude-opus-5-5', { anthropic: { thinking: { type: 'adaptive' }, effort: 'max' } })).toBe('msg_1')
    // The app asked for Opus at max effort; Anthropic got the server's Haiku at medium.
    expect(fromApp.at(-1)!.body).toMatchObject({ model: 'claude-opus-5-5', output_config: { effort: 'max' } })
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: CLAUDE_CREDIT_MODEL, output_config: { effort: 'medium' } })
    expect(await send('gpt-5.6-terra', { openai: { reasoningEffort: 'xhigh' } })).toBe('resp_1')
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: CREDIT_MODEL, reasoning: { effort: 'medium' } })
  })

  it('reports used-up credit for Claude the same way as for OpenAI', async () => {
    const { server } = network()
    const token = await server.startDevice('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 0').run()
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token), () => null)
    const error = await ask(access, CLAUDE_CREDIT_MODEL).catch(caught => caught)
    expect(access.failed(error, CLAUDE_CREDIT_MODEL)).toBe('Your free Rolla credit is used up. Click Free credit in the top bar to choose how to keep going.')
  })
})

describe('without the Rolla server', () => {
  it('keeps own keys working when the server is down, and never contacts it', async () => {
    const { fromApp } = network({ serverDown: true })
    const access = new OpenAIAccess(() => 'sk-own-openai', undefined, creditOf(() => 'rolla_token'), () => 'sk-ant-own')
    expect(await ask(access, 'gpt-5.6-terra')).toBe('resp_direct')
    expect(await ask(access, 'claude-opus-5-5')).toBe('msg_direct')
    expect(fromApp.some(sent => sent.url.startsWith('https://rolla.test'))).toBe(false)
  })

  it('says the Rolla server is unreachable, not the provider, when credit cannot get through', async () => {
    vi.useFakeTimers()
    network({ serverDown: true })
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => 'rolla_token'), () => null)
    const result = ask(access, CLAUDE_CREDIT_MODEL).catch(caught => caught)
    await vi.runAllTimersAsync()
    const error = await result
    expect(error.message).toBe(SERVER_UNREACHABLE)
    expect(access.failed(error, CLAUDE_CREDIT_MODEL)).toBe(SERVER_UNREACHABLE)
  })

  it('says the same when no session can be started, without sending anything to a provider', async () => {
    const { fromApp } = network()
    const credit: CreditSource = { enabled: () => true, session: async () => { throw new TypeError('fetch failed') }, restart: async () => { throw new TypeError('fetch failed') }, noteRequest: () => undefined }
    const access = new OpenAIAccess(() => null, undefined, credit, () => null)
    await expect(access.ready(CLAUDE_CREDIT_MODEL)).rejects.toThrow(SERVER_UNREACHABLE)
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
    const access = new OpenAIAccess(() => null, undefined, credit, () => 'sk-ant-own')
    await expect(access.ready('gpt-5.6-terra')).rejects.toThrow(/Set up AI access/)
    await expect(access.ready('claude-sonnet-5-5')).resolves.toBeUndefined()
  })

  it('offers what the saved keys allow whatever state the server is in', () => {
    const working = { state: 'checked' as const, checkedAt: '2026-12-18T00:00:00.000Z', check: { ok: true, problem: null, message: 'OK', missingModels: [] } }
    const states: CreditStatus[] = [{ state: 'off' }, { state: 'unreachable', message: 'Rolla could not reach its server for free credit.' }, { state: 'starting' }]
    for (const credit of states) {
      expect(apiAvailability(working, credit)).toMatchObject({ usable: true, source: 'own-key' })
      expect(claudeAvailability(working, credit)).toMatchObject({ usable: true, source: 'own-key', models: CLAUDE_ANALYSIS_MODELS.map(model => model.id) })
    }
    // With no keys, an unreachable server leaves everything off with a reason, and no server at all says nothing about Claude.
    expect(claudeAvailability({ state: 'missing' }, states[1])).toMatchObject({ usable: false, source: 'credit', message: expect.stringMatching(/use your own API key/) })
    expect(claudeAvailability({ state: 'missing' }, { state: 'off' })).toEqual({ usable: false, source: null, models: [], message: null })
  })

  it('offers only the cheapest model of each provider on credit', () => {
    const ready: CreditStatus = { state: 'ready', checkedAt: '2026-12-18T00:00:00.000Z', account: { remainingMicros: 400_000, grantedMicros: 500_000, usable: true, low: false, email: null } }
    expect(apiAvailability({ state: 'missing' }, ready)).toMatchObject({ usable: true, source: 'credit', models: [CREDIT_MODEL] })
    expect(claudeAvailability({ state: 'missing' }, ready)).toMatchObject({ usable: true, source: 'credit', models: [CLAUDE_CREDIT_MODEL] })
  })
})
