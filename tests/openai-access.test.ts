import { afterEach, describe, expect, it, vi } from 'vitest'
import { Agent, run } from '@openai/agents'
import { OpenAIAccess, type CreditSource } from '../src/main/openai-access'

afterEach(() => vi.unstubAllGlobals())

/** A Responses API reply the SDK accepts, saying "OK". */
const reply = () => new Response(JSON.stringify({
  id: 'resp_1', object: 'response', status: 'completed', model: 'gpt-5.6-luna',
  output: [{ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: 'OK', annotations: [] }] }],
  usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 }
}), { headers: { 'Content-Type': 'application/json' } })

/** Records where each request went and with which key. */
function recordRequests(answer: (count: number) => Response = reply) {
  const seen: Array<{ url: string; auth: string | null }> = []
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    seen.push({ url: request.url, auth: request.headers.get('Authorization') })
    return answer(seen.length)
  }))
  return seen
}

const agent = new Agent({ name: 'test', model: 'gpt-5.6-luna', instructions: 'Say OK.' })

function fakeCredit(): CreditSource & { requests: number; restarts: number } {
  const source = {
    requests: 0, restarts: 0,
    enabled: () => true,
    session: async () => ({ baseURL: 'https://credits.test/v1', token: `rolla_${'a'.repeat(64)}` }),
    restart: async () => { source.restarts += 1; return { baseURL: 'https://credits.test/v1', token: `rolla_${'b'.repeat(64)}` } },
    noteRequest: () => { source.requests += 1 }
  }
  return source
}

describe('OpenAIAccess', () => {
  it('refuses to run with neither a key nor free credit, before any request is made', async () => {
    let calls = 0
    await expect(new OpenAIAccess(() => null).run(async () => { calls += 1 })).rejects.toThrow(/Add your OpenAI API key/)
    expect(calls).toBe(0)
  })

  it('sends requests to OpenAI with the saved key, and to a replaced key at once', async () => {
    const seen = recordRequests()
    let key = 'sk-first'
    const access = new OpenAIAccess(() => key)
    await access.run(() => run(agent, 'hi'))
    key = 'sk-second'
    await access.run(() => run(agent, 'hi'))
    expect(seen).toEqual([
      { url: 'https://api.openai.com/v1/responses', auth: 'Bearer sk-first' },
      { url: 'https://api.openai.com/v1/responses', auth: 'Bearer sk-second' }
    ])
  })

  it('sends requests to the Rolla server without a key, and updates the meter after each', async () => {
    const seen = recordRequests()
    const credit = fakeCredit()
    await new OpenAIAccess(() => null, undefined, credit).run(() => run(agent, 'hi'))
    expect(seen).toEqual([{ url: 'https://credits.test/v1/responses', auth: `Bearer rolla_${'a'.repeat(64)}` }])
    expect(credit.requests).toBe(1)
  })

  it('prefers a saved key to free credit', async () => {
    const seen = recordRequests()
    const credit = fakeCredit()
    await new OpenAIAccess(() => 'sk-own', undefined, credit).run(() => run(agent, 'hi'))
    expect(seen[0].url).toBe('https://api.openai.com/v1/responses')
    expect(credit.requests).toBe(0)
  })

  it('replaces a Rolla session the server no longer accepts, and sends the request again', async () => {
    const seen = recordRequests(count => count === 1 ? new Response(JSON.stringify({ error: { message: 'This session is no longer valid.', code: 'invalid_api_key' } }), { status: 401 }) : reply())
    const credit = fakeCredit()
    await expect(new OpenAIAccess(() => null, undefined, credit).run(() => run(agent, 'hi'))).resolves.toBeTruthy()
    expect(credit.restarts).toBe(1)
    expect(seen.map(request => request.auth)).toEqual([`Bearer rolla_${'a'.repeat(64)}`, `Bearer rolla_${'b'.repeat(64)}`])
  })

  it('fails at once when the free credit is used up', async () => {
    const seen = recordRequests(() => new Response(JSON.stringify({ error: { message: 'Your free Rolla credit is used up.', code: 'credits_exhausted' } }), { status: 402 }))
    const access = new OpenAIAccess(() => null, undefined, fakeCredit())
    const error = await access.run(() => run(agent, 'hi')).catch(caught => caught)
    expect(access.failed(error)).toMatch(/free Rolla credit is used up/)
    expect(seen).toHaveLength(1)
  })

  it('fails at once when the account has no credit, instead of retrying', async () => {
    let calls = 0
    const statuses: string[] = []
    const noCredit = { status: 429, code: 'insufficient_quota', message: 'You exceeded your current quota.' }
    await expect(new OpenAIAccess(() => 'sk-test').run(async () => { calls += 1; throw noCredit }, status => statuses.push(status))).rejects.toBe(noCredit)
    expect(calls).toBe(1)
    expect(statuses).toEqual([])
  })

  it('reports a failed request and returns what to tell the user', () => {
    const seen: unknown[] = []
    const access = new OpenAIAccess(() => 'sk-test', error => seen.push(error))
    const noCredit = { status: 429, code: 'insufficient_quota', message: '429 You exceeded your current quota.' }
    expect(access.failed(noCredit)).toMatch(/no credit left/)
    expect(seen).toEqual([noCredit])
    expect(access.failed(new Error('Diagram validation failed'))).toBe('Diagram validation failed')
  })
})
