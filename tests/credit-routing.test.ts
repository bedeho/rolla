// Which way each model call goes: an own key goes straight to OpenAI, and without one Rolla credit
// pays, through the Rolla server. These tests run the app's real AI SDK client against the Rolla
// server's real code, with OpenAI faked. They also check that nothing depends on the server being there.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agent, run, setTracingDisabled } from '@openai/agents'
import { generateText } from 'ai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handle } from '../server/src/app'
import { AnalysisService, TITLE_INSTRUCTIONS } from '../src/main/analysis'
import { AppDatabase } from '../src/main/database'
import { forOpenAIAgents } from '../src/main/agent-tools'
import { instructions as QUIZ } from '../src/main/quiz-service'
import { transcriptTools } from '../src/main/transcript-tools'
import { OpenAIAccess, SERVER_UNREACHABLE, type CreditSource } from '../src/main/openai-access'
import { RollaCredit, SIGNED_OUT } from '../src/main/rolla-credit'
import { apiAvailability } from '../src/shared/api-key'
import type { CreditStatus } from '../src/shared/credit'
import { CREDIT_CHAT_MODEL, CREDIT_MODEL } from '../src/shared/models'
import { responsesStream } from './fake-responses'
import { removeTemp } from './helpers/temp'
import { openaiReply, testServer } from './server/harness'

const roots: string[] = []
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); roots.splice(0).forEach(root => removeTemp(root)) })

function library(): AppDatabase {
  const root = mkdtempSync(join(tmpdir(), 'rolla-credit-'))
  roots.push(root)
  return new AppDatabase(join(root, 'library.sqlite'))
}

const USAGE = { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 50, total_tokens: 1050 }
const toolCall = { id: 'fc_1', type: 'function_call', status: 'completed', call_id: 'call_1', name: 'list_instructionals', arguments: '{}' }
const answer = (text: string) => ({ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] })
/** What the server sent on to OpenAI, one request after another. */
const forwarded = (server: ReturnType<typeof testServer>) => server.sent.map(request => JSON.parse(String(request.init.body)) as { input: Array<{ type?: string }>; safety_identifier: string; model: string })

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
  return { enabled: () => true, session, noteRequest: () => { notes.push('request') } }
}

const ask = (access: OpenAIAccess, model: Parameters<OpenAIAccess['runWith']>[0]) =>
  access.runWith(model, async languageModel => (await generateText({ model: languageModel, system: TITLE_INSTRUCTIONS, prompt: 'How do I finish the kimura?', maxRetries: 0 })).response.id)

describe('Rolla credit', () => {
  it('sends requests through the Rolla server, which forwards them to OpenAI with its own key and charges the credit', async () => {
    const { server, fromApp } = network()
    const token = await server.signUp('ada')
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
    expect(server.account('ada').credit_micros).toBeLessThan(1_000_000)
    expect(notes).toEqual(['request'])
  })

  it('sends requests straight to OpenAI with an own key, even when credit could pay', async () => {
    const { server, fromApp } = network()
    const token = await server.signUp('ada')
    const access = new OpenAIAccess(() => 'sk-own-openai', undefined, creditOf(() => token))
    expect(await ask(access, CREDIT_MODEL)).toBe('resp_direct')
    expect(fromApp.at(-1)!.url).toBe('https://api.openai.com/v1/responses')
    expect(fromApp.at(-1)!.headers.get('authorization')).toBe('Bearer sk-own-openai')
  })

  it('runs credit requests on the model and effort the server sets, whatever the app asks for', async () => {
    const { server, fromApp } = network()
    const token = await server.signUp('ada')
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token))
    const id = await access.runWith('gpt-5.6-terra', async languageModel => (await generateText({ model: languageModel, system: TITLE_INSTRUCTIONS, prompt: 'How do I finish the kimura?', maxRetries: 0, providerOptions: { openai: { reasoningEffort: 'xhigh' } } })).response.id)
    expect(id).toBe('resp_1')
    // The app asked for Terra at extra-high effort; OpenAI got the server's Luna at medium.
    expect(fromApp.at(-1)!.body).toMatchObject({ model: 'gpt-5.6-terra', reasoning: { effort: 'xhigh' } })
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: CREDIT_MODEL, reasoning: { effort: 'medium' } })
  })

  // The server pays only for the app's own requests. These run the app's real services, on both
  // SDKs, through a tool call and back, so a prompt, tool or kind of input it would refuse fails here.
  it('carries a whole chat answer, tool calls and all, past the server\'s check of what the app sends', async () => {
    const { server } = network()
    const token = await server.signUp('ada')
    const replies = [toolCall, answer('Frame, then bridge.')]
    let n = 0
    server.respond(() => { n += 1; return responsesStream({ id: `resp_${n}`, output: [replies[n - 1] as never], usage: USAGE }) })
    const db = library()
    const service = new AnalysisService(db, new OpenAIAccess(() => null, undefined, creditOf(() => token)))
    const result = await service.answer(db.createSession().id, 'How do I escape mount?', () => {}, () => {}, () => {})
    expect(result.text).toBe('Frame, then bridge.')
    const sent = forwarded(server)
    expect(sent).toHaveLength(2)
    expect(sent[1].input.map(item => item.type)).toEqual(expect.arrayContaining(['function_call', 'function_call_output']))
    expect(sent[1].safety_identifier).toBe(server.account('ada').id)
    expect(sent.map(request => request.model)).toEqual([CREDIT_CHAT_MODEL, CREDIT_CHAT_MODEL])
  })

  it('carries a quiz\'s research on the Agents SDK past the same check', async () => {
    setTracingDisabled(true)
    const { server } = network()
    const token = await server.signUp('ada')
    const replies = [toolCall, answer('Nothing relevant.')]
    let n = 0
    server.respond(() => { n += 1; return new Response(JSON.stringify({ id: `resp_${n}`, object: 'response', status: 'completed', output: [replies[n - 1]], usage: USAGE }), { headers: { 'Content-Type': 'application/json' } }) })
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token))
    const tools = transcriptTools({ database: library(), addEvidence: () => 'E1', trace: async (_name, _args, fn) => await fn() }).map(forOpenAIAgents)
    await access.run(() => run(new Agent({ name: 'Quiz', model: CREDIT_MODEL, instructions: QUIZ, tools }), 'Mount escapes'))
    const sent = forwarded(server)
    expect(sent).toHaveLength(2)
    expect(sent[1].input.map(item => item.type)).toEqual(expect.arrayContaining(['function_call', 'function_call_output']))
  })

  it('says when the credit is used up', async () => {
    const { server } = network()
    const token = await server.signUp('ada')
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
    let error: Error | undefined
    void ask(access, CREDIT_MODEL).catch((caught: Error) => { error = caught })
    // Through the retries' waits, and no further: OpenAI's library has a timer that always starts
    // again, so running until no timers are left may never end.
    for (let step = 0; step < 1000 && !error; step++) await vi.advanceTimersToNextTimerAsync()
    expect(error?.message).toBe(SERVER_UNREACHABLE)
    expect(access.failed(error)).toBe(SERVER_UNREACHABLE)
  })

  it('says to sign up when nobody is signed in, without sending anything to anyone', async () => {
    const { fromApp } = network()
    const credit = new RollaCredit({ url: 'https://rolla.test', loadToken: async () => null, saveToken: async () => undefined, onChange: () => undefined })
    const access = new OpenAIAccess(() => null, undefined, credit)
    await expect(access.ready()).rejects.toThrow(SIGNED_OUT)
    await expect(ask(access, CREDIT_MODEL)).rejects.toThrow(SIGNED_OUT)
    expect(fromApp).toHaveLength(0)
  })

  it('says so too when the session ended while it was in use, and does not blame a key', async () => {
    const { server } = network()
    const token = await server.signUp('ada')
    await server.call('POST', '/sign-out', { token })
    const access = new OpenAIAccess(() => null, undefined, creditOf(() => token))
    const error = await ask(access, CREDIT_MODEL).catch((caught: unknown) => caught)
    expect(access.failed(error)).toBe(SIGNED_OUT)
  })

  it('has no credit at all in a build without a server address, and asks the network for nothing', async () => {
    const fetch = vi.fn()
    const changes: CreditStatus[] = []
    const credit = new RollaCredit({ url: null, loadToken: async () => null, saveToken: async () => undefined, onChange: status => changes.push(status), fetch })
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
    const ready: CreditStatus = { state: 'ready', checkedAt: '2026-12-18T00:00:00.000Z', account: { remainingMicros: 400_000, grantedMicros: 500_000, usable: true, low: false, email: 'ada@example.com', handle: 'ada', freeCreditWait: null } }
    expect(apiAvailability({ state: 'missing' }, ready)).toMatchObject({ usable: true, source: 'credit', models: [CREDIT_MODEL, CREDIT_CHAT_MODEL] })
  })
})
