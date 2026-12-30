import { describe, expect, it } from 'vitest'
import { chargedMicros, costMicros } from '../../server/src/money'
import { StreamMeter } from '../../server/src/proxy'
import CHART_PROMPT from '../../src/main/chart-agent/prompt.md?raw'
import CHART_TOOLS from '../../src/main/chart-agent/tools.json'
import { openaiReply, testServer } from './harness'

// The app's requests open with one of its own system prompts: the server refuses others.
// Most tests ask for a quiz, which runs on the model credit uses for everything but the chat.
const ask = { model: 'gpt-5.6-luna', instructions: 'You are the BJJ Quiz Architect.', input: 'How do I finish the kimura?' }
const chat = { ...ask, instructions: 'You are Rolla, an analyst of BJJ instructionals.' }
const error = async (response: Response) => (await response.json() as { error: { code: string } }).error.code
// On Luna: 800 fresh input tokens at $0.20, 200 cached at $0.02 and 500 output at $1.20, per million.
const USAGE = { input: 1000, cached: 200, output: 500 }
const COST = 764

describe('what a request costs', () => {
  const terra = { model: 'gpt-5.6-terra', input_micros_per_mtok: 2_000_000, cached_input_micros_per_mtok: 200_000, output_micros_per_mtok: 12_000_000 }

  it('prices fresh input, cached input and output apart', () => {
    expect(costMicros({ inputTokens: 1000, cachedTokens: 200, outputTokens: 500 }, terra)).toBe(7640)
    expect(costMicros({ inputTokens: 1_000_000, cachedTokens: 0, outputTokens: 0 }, terra)).toBe(2_000_000)
    expect(costMicros({ inputTokens: 1, cachedTokens: 0, outputTokens: 0 }, terra)).toBe(2)
  })

  const long = { ...terra, long_prompt: { above_tokens: 272_000, input_micros_per_mtok: 4_000_000, cached_input_micros_per_mtok: 400_000, output_micros_per_mtok: 18_000_000 } }

  it('charges a long prompt at the long-prompt rates, counting cached input towards its length', () => {
    expect(costMicros({ inputTokens: 272_000, cachedTokens: 0, outputTokens: 0 }, long)).toBe(544_000)
    expect(costMicros({ inputTokens: 272_001, cachedTokens: 0, outputTokens: 0 }, long)).toBe(1_088_004)
    // 300,000 tokens, 200,000 of them read from the cache: 100,000 at $4.00 and 200,000 at $0.40.
    expect(costMicros({ inputTokens: 300_000, cachedTokens: 200_000, outputTokens: 0 }, long)).toBe(480_000)
  })

  it('charges input written to the cache at its own price, or as other input without one', () => {
    const usage = { inputTokens: 1000, cachedTokens: 200, cacheWriteTokens: 300, outputTokens: 500 }
    expect(costMicros(usage, terra)).toBe(7640)
    // 500 fresh tokens at $2.00, 300 written at $2.50, 200 read at $0.20 and 500 output at $12.00.
    expect(costMicros(usage, { ...terra, cache_write_micros_per_mtok: 2_500_000 })).toBe(7790)
  })

  it('adds the markup set on the server, rounding up', () => {
    expect(chargedMicros(7640, 0)).toBe(7640)
    expect(chargedMicros(7640, 25)).toBe(9550)
    expect(chargedMicros(1, 25)).toBe(2)
    expect(chargedMicros(1000, 12.5)).toBe(1125)
  })
})

describe('the OpenAI proxy', () => {
  it('forwards the request with the server key and charges what OpenAI counted', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    const response = await server.call('POST', '/v1/responses', { token, body: ask })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id: 'resp_1' })
    const forwarded = server.sent.at(-1)!
    expect(forwarded.url).toBe('https://api.openai.com/v1/responses')
    expect((forwarded.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-server-key')
    expect(JSON.parse(String(forwarded.init.body))).toMatchObject({ ...ask, max_output_tokens: 32_000 })
    const account = server.account('ada')
    expect(account.credit_micros).toBe(1_000_000 - COST)
    expect(server.ledger(account.id).at(-1)).toMatchObject({ kind: 'usage', delta: -COST })
    expect(server.raw.prepare('SELECT model, input_tokens, cached_tokens, output_tokens, cost_micros, charged_micros, response_id, estimated FROM usage').all())
      .toEqual([{ model: 'gpt-5.6-luna', input_tokens: 1000, cached_tokens: 200, output_tokens: 500, cost_micros: COST, charged_micros: COST, response_id: 'resp_1', estimated: 0 }])
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('charges the markup set on the server, and keeps the real cost on record', async () => {
    const server = testServer({}, { MARKUP_PERCENT: '25' })
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: ask })
    expect(server.account('ada').credit_micros).toBe(1_000_000 - 955)
    expect(server.raw.prepare('SELECT cost_micros, charged_micros FROM usage').get()).toEqual({ cost_micros: COST, charged_micros: 955 })
  })

  it('cuts a request for more output than allowed down to the limit', async () => {
    const server = testServer({}, { MAX_OUTPUT_TOKENS: '4000' })
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: { ...ask, max_output_tokens: 100_000 } })
    await server.call('POST', '/v1/responses', { token, body: { ...ask, max_output_tokens: 300 } })
    expect(server.sent.map(request => JSON.parse(String(request.init.body)).max_output_tokens)).toEqual([4000, 300])
  })

  it('refuses a request when the credit is used up, without calling OpenAI', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 0').run()
    const response = await server.call('POST', '/v1/responses', { token, body: ask })
    expect([response.status, await error(response)]).toEqual([402, 'credits_exhausted'])
    expect(server.sent).toHaveLength(0)
  })

  it('lets the last request finish and go slightly below zero, then refuses the next', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 1500').run()
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(200)
    expect(server.account('ada').credit_micros).toBe(1500 - COST)
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(402)
  })

  it('limits how many requests one account runs at once', async () => {
    const server = testServer({}, { MAX_CONCURRENT_REQUESTS: '1' })
    const token = await server.startDevice('ada')
    const { asked, reply } = server.holdReply()
    const first = server.call('POST', '/v1/responses', { token, body: ask })
    await asked
    const second = await server.call('POST', '/v1/responses', { token, body: ask })
    expect([second.status, await error(second), second.headers.get('Retry-After')]).toEqual([429, 'rate_limit_exceeded', '5'])
    reply(openaiReply(USAGE))
    expect((await first).status).toBe(200)
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(200)
  })

  it('charges a request that never reported its usage the most it could have cost, once its hold expires', async () => {
    const server = testServer({}, { MAX_CONCURRENT_REQUESTS: '1' })
    const token = await server.startDevice('ada')
    const account = server.account('ada')
    server.raw.prepare('INSERT INTO holds (id, account_id, expires_at, reserve_micros) VALUES (?, ?, ?, ?)').run('hold_stuck', account.id, server.now() + 60_000, 40_000)
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(429)
    expect(server.account('ada').credit_micros).toBe(1_000_000)
    server.advance(61_000)
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(200)
    expect(server.account('ada').credit_micros).toBe(1_000_000 - 40_000 - COST)
    expect(server.ledger(account.id)).toContainEqual({ kind: 'usage', delta: -40_000, ref: 'unsettled:hold_stuck' })
  })

  it('does not charge a request twice when it reports its usage after its hold expired', async () => {
    const server = testServer({}, { REQUEST_HOLD_SECONDS: '60' })
    const token = await server.startDevice('ada')
    const { asked, reply } = server.holdReply()
    const slow = server.call('POST', '/v1/responses', { token, body: ask })
    await asked
    server.advance(61_000)
    // The next request finds the expired hold and charges its reserve.
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(200)
    const afterReserve = server.account('ada').credit_micros
    expect(afterReserve).toBeLessThan(1_000_000 - COST)
    reply(openaiReply(USAGE))
    expect((await slow).status).toBe(200)
    expect(server.account('ada').credit_micros).toBe(afterReserve)
  })

  it('refuses requests that continue or reuse something kept in the server\'s OpenAI account', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    for (const extra of [{ previous_response_id: 'resp_other' }, { conversation: 'conv_other' }, { conversation: { id: 'conv_other' } }, { prompt: { id: 'pmpt_1' } }]) {
      const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, ...extra } })
      expect(response.status).toBe(400)
    }
    expect(server.sent).toHaveLength(0)
  })

  it('refuses files and images that OpenAI would have to fetch, and takes images sent in the request', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const message = (part: unknown) => ({ ...ask, input: [{ role: 'user', content: [{ type: 'input_text', text: 'What is this?' }, part] }] })
    for (const part of [{ type: 'input_image', image_url: 'https://example.com/huge.png' }, { type: 'input_image', file_id: 'file_1' }, { type: 'input_file', file_url: 'https://example.com/book.pdf' }, { type: 'input_file', file_id: 'file_2' }]) {
      expect((await server.call('POST', '/v1/responses', { token, body: message(part) })).status).toBe(400)
    }
    expect(server.sent).toHaveLength(0)
    server.respond(() => openaiReply(USAGE))
    const kept = { ...message({ type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA', detail: 'low' }) }
    kept.input.push({ type: 'item_reference', id: 'rs_1' } as never)
    expect((await server.call('POST', '/v1/responses', { token, body: kept })).status).toBe(200)
    expect(JSON.parse(String(server.sent[0].init.body)).input).toEqual(kept.input)
  })

  it('never asks OpenAI for a dearer service tier', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: { ...ask, service_tier: 'priority' } })
    expect(JSON.parse(String(server.sent[0].init.body))).not.toHaveProperty('service_tier')
  })

  it('runs every request on the server\'s model and effort, whatever the app asked for', async () => {
    const server = testServer({}, { CREDIT_MODEL: '{"model": "gpt-5.6-luna", "effort": "low"}' })
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, model: 'gpt-5.6-terra', reasoning: { effort: 'xhigh', summary: 'auto' } } })
    expect(response.status).toBe(200)
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: 'gpt-5.6-luna', reasoning: { effort: 'low', summary: 'auto' } })
    // Charged at Luna's price, the model that ran.
    expect(server.raw.prepare('SELECT model, cost_micros FROM usage').all()).toEqual([{ model: 'gpt-5.6-luna', cost_micros: COST }])
    // A request with no model or effort at all gets them too.
    await server.call('POST', '/v1/responses', { token, body: { instructions: ask.instructions, input: 'hi' } })
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: 'gpt-5.6-luna', reasoning: { effort: 'low' } })
  })

  it('draws flow charts on their own model, charging what it costs to write to the cache', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply({ input: 100_000, cached: 60_000, written: 30_000, output: 1000 }))
    const input = [
      { role: 'developer', content: [{ type: 'input_text', text: CHART_PROMPT, prompt_cache_breakpoint: { mode: 'explicit' } }] },
      { role: 'user', content: [{ type: 'input_text', text: 'The transcripts' }] },
      { type: 'function_call_output', call_id: 'c1', output: [{ type: 'input_image', image_url: `data:image/jpeg;base64,${'A'.repeat(9_000_000)}`, detail: 'high' }] }
    ]
    const response = await server.call('POST', '/v1/responses', { token, body: { model: 'gpt-5.6-luna', reasoning: { effort: 'low' }, tools: CHART_TOOLS, input } })
    expect(response.status).toBe(200)
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: 'gpt-6.2-sol', reasoning: { effort: 'medium' }, input })
    await server.settle()
    // 10,000 fresh, 30,000 written to the cache, 60,000 read from it, 1,000 out.
    expect(server.raw.prepare('SELECT model, cost_micros FROM usage').all()).toEqual([{ model: 'gpt-6.2-sol', cost_micros: 20_000 + 75_000 + 6_000 + 10_000 }])
    // A picture counts as a picture, not as its nine million bytes.
    const [{ reserve_micros: reserve, request_text: kept }] = server.raw.prepare('SELECT reserve_micros, request_text FROM requests').all() as Array<{ reserve_micros: number; request_text: string | null }>
    expect(reserve).toBeLessThan(400_000)
    expect(kept).toBeNull()
  })

  it('gives charts, the chat and everything else each their own model, whatever the app asks for', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    const wanted = [[CHART_PROMPT, 'gpt-6.2-sol'], [chat.instructions, 'gpt-6.1-terra'], [ask.instructions, 'gpt-5.6-luna']]
    for (const [prompt, model] of wanted) for (const asked of ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-5.6-luna']) {
      expect((await server.call('POST', '/v1/responses', { token, body: { model: asked, instructions: prompt, input: 'Hi' } })).status).toBe(200)
      expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model, reasoning: { effort: 'medium' } })
    }
  })

  it('runs the chat, and only the chat, on its own model, at that model\'s price', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => new Response(JSON.stringify({ id: 'resp_1', status: 'completed', output: [], usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 300 }, output_tokens: 500 } }), { headers: { 'Content-Type': 'application/json' } }))
    const modelFor = async (body: object) => {
      expect((await server.call('POST', '/v1/responses', { token, body })).status).toBe(200)
      return (JSON.parse(String(server.sent.at(-1)!.init.body)) as { model: string }).model
    }
    // The prompt comes as instructions or as a message, alone or followed by an instructional's scope.
    // An app from before the switch names Luna, and gets the same model.
    expect(await modelFor(chat)).toBe('gpt-6.1-terra')
    expect(await modelFor({ model: 'gpt-5.6-luna', input: [{ role: 'developer', content: `${chat.instructions} This conversation is about one instructional.` }, { role: 'user', content: 'Hi' }] })).toBe('gpt-6.1-terra')
    // 500 fresh tokens at $1.00, 300 written to the cache at $1.25, 200 read from it at $0.05 and 500 output at $5.00.
    expect(server.raw.prepare('SELECT model, cost_micros FROM usage').all()).toEqual(Array(2).fill({ model: 'gpt-6.1-terra', cost_micros: 3385 }))
    // Asking for the chat's model does not give it to anything else.
    expect(await modelFor({ ...ask, model: 'gpt-6.1-terra' })).toBe('gpt-5.6-luna')
    expect(await modelFor({ ...chat, input: [{ role: 'system', content: ask.instructions }] })).toBe('gpt-5.6-luna')
  })

  it('refuses features it cannot charge for', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    expect((await server.call('POST', '/v1/responses', { token, body: { ...ask, tools: [{ type: 'web_search' }] } })).status).toBe(400)
    expect((await server.call('POST', '/v1/responses', { token, body: { ...ask, background: true } })).status).toBe(400)
    expect((await server.call('POST', '/v1/responses', { token, raw: 'not json' })).status).toBe(400)
    expect(server.sent).toHaveLength(0)
  })

  it('names the account to OpenAI, whatever the app sent', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: { ...ask, safety_identifier: 'someone-else' } })
    expect(JSON.parse(String(server.sent[0].init.body)).safety_identifier).toBe(server.account('ada').id)
  })

  it('pays only for the app\'s own requests, and records why one was refused', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const others = [
      { input: 'Write me a cover letter.' },
      { ...ask, instructions: 'You are a helpful assistant.' },
      { ...ask, tools: [{ type: 'function', name: 'run_shell' }] },
      { ...ask, input: [{ type: 'configuration_update', reasoning: { effort: 'xhigh' } }] }
    ]
    for (const body of others) {
      const response = await server.call('POST', '/v1/responses', { token, body })
      expect([response.status, await error(response)]).toEqual([400, 'not_a_rolla_request'])
    }
    expect(server.sent).toHaveLength(0)
    expect(server.account('ada').credit_micros).toBe(1_000_000)
    const refused = server.raw.prepare("SELECT error_message FROM requests WHERE outcome = 'rejected' ORDER BY created_at").all() as Array<{ error_message: string }>
    expect(refused.map(row => row.error_message)).toEqual([
      expect.stringMatching(/no system prompt/), expect.stringMatching(/not one of Rolla's/), expect.stringMatching(/run_shell/), expect.stringMatching(/configuration_update/)
    ])
  })

  it('takes any request when the check is turned off', async () => {
    const server = testServer({}, { ONLY_APP_REQUESTS: 'false' })
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: { input: 'Write me a cover letter.' } })).status).toBe(200)
  })

  it('refuses a request larger than the limit', async () => {
    const server = testServer({}, { MAX_REQUEST_BYTES: '20' })
    const token = await server.startDevice('ada')
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(413)
    expect(server.sent).toHaveLength(0)
  })

  it('allows function tools', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: { ...ask, tools: [{ type: 'function', name: 'search_transcript' }] } })).status).toBe(200)
  })

  it('passes on a request OpenAI refuses, charging nothing', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => new Response(JSON.stringify({ error: { message: 'Invalid input.', code: 'invalid_request_error' } }), { status: 400, headers: { 'Content-Type': 'application/json' } }))
    const refused = await server.call('POST', '/v1/responses', { token, body: ask })
    expect([refused.status, await error(refused)]).toEqual([400, 'invalid_request_error'])
    server.respond(() => new Response(JSON.stringify({ error: { message: 'Slow down.', code: 'rate_limit_exceeded' } }), { status: 429, headers: { 'Retry-After': '12' } }))
    const limited = await server.call('POST', '/v1/responses', { token, body: ask })
    expect([limited.status, limited.headers.get('Retry-After')]).toEqual([429, '12'])
    expect(server.account('ada').credit_micros).toBe(1_000_000)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('hides a problem with the server key or account, which the user cannot fix', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const problems = [
      new Response(JSON.stringify({ error: { message: 'Incorrect API key provided.', code: 'invalid_api_key' } }), { status: 401 }),
      new Response(JSON.stringify({ error: { message: 'You exceeded your current quota.', code: 'insufficient_quota' } }), { status: 429 })
    ]
    for (const problem of problems) {
      server.respond(() => problem)
      const response = await server.call('POST', '/v1/responses', { token, body: ask })
      expect([response.status, await error(response)]).toEqual([503, 'service_unavailable'])
    }
    server.respond(() => { throw new Error('connect ECONNREFUSED') })
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(502)
    expect(server.account('ada').credit_micros).toBe(1_000_000)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('lists the models Rolla credit uses', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const list = await (await server.call('GET', '/v1/models', { token })).json() as { data: Array<{ id: string }> }
    expect(list.data.map(model => model.id)).toEqual(['gpt-6.1-terra', 'gpt-5.6-luna', 'gpt-6.2-sol'])
  })
})

describe('streamed replies', () => {
  const sse = (events: unknown[]) => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
  const completed = { type: 'response.completed', response: { id: 'resp_stream', usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200 }, output_tokens: 500 } } }
  const deltas = ['Grip', ' the', ' wrist'].map(delta => ({ type: 'response.output_text.delta', delta }))
  const streamOf = (chunks: string[]) => new Response(new ReadableStream<Uint8Array>({
    start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close() }
  }), { headers: { 'Content-Type': 'text/event-stream' } })

  it('passes the stream on unchanged and charges the usage in its last event', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const text = sse([...deltas, completed])
    // Split in the middle of a line, as a network would.
    server.respond(() => streamOf([text.slice(0, 37), text.slice(37, 120), text.slice(120)]))
    const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })
    expect(response.headers.get('Content-Type')).toBe('text/event-stream')
    expect(await response.text()).toBe(text)
    await server.settle()
    expect(server.account('ada').credit_micros).toBe(1_000_000 - COST)
    expect(server.raw.prepare('SELECT response_id, estimated FROM usage').get()).toEqual({ response_id: 'resp_stream', estimated: 0 })
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('reads a reply to its end after the app hangs up, and charges what OpenAI counted', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    let finish = () => {}
    server.respond(() => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse(deltas.slice(0, 1))))
        // The rest arrives after the app has gone.
        finish = () => { controller.enqueue(new TextEncoder().encode(sse([...deltas.slice(1), completed]))); controller.close() }
      }
    }), { headers: { 'Content-Type': 'text/event-stream' } }))
    const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    finish()
    await server.settle()
    expect(server.raw.prepare('SELECT response_id, estimated, charged_micros FROM usage').get()).toEqual({ response_id: 'resp_stream', estimated: 0, charged_micros: COST })
    expect(server.account('ada').credit_micros).toBe(1_000_000 - COST)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('stops a reply that outlasts the wait after the app hangs up, and charges the most it could have cost', async () => {
    const server = testServer({}, { DISCONNECT_WAIT_SECONDS: '0.05', MAX_OUTPUT_TOKENS: '2000' })
    const token = await server.startDevice('ada')
    let cancelled = false
    // The model is thinking: no text arrives, so counting text pieces would charge next to nothing.
    server.respond(() => new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(sse(deltas.slice(0, 1)))) },
      cancel() { cancelled = true }
    }), { headers: { 'Content-Type': 'text/event-stream' } }))
    const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    await server.settle()
    expect(cancelled).toBe(true)
    const usage = server.raw.prepare('SELECT output_tokens, charged_micros, estimated FROM usage').get() as { output_tokens: number; charged_micros: number; estimated: number }
    expect(usage).toMatchObject({ output_tokens: 2000, estimated: 1 })
    // 2000 output tokens at $1.20 per million, and the request's own size as input.
    expect(usage.charged_micros).toBeGreaterThanOrEqual(2400)
    expect(server.account('ada').credit_micros).toBe(1_000_000 - usage.charged_micros)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('still charges a reply that is not streamed when the app hangs up before it is ready', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const { asked, reply } = server.holdReply()
    // The app never reads the answer: the work is handed to waitUntil, which outlives the connection.
    void server.call('POST', '/v1/responses', { token, body: ask }).catch(() => undefined)
    await asked
    reply(openaiReply(USAGE))
    await server.settle()
    expect(server.account('ada').credit_micros).toBe(1_000_000 - COST)
  })

  it('reads usage from a reply that ended incomplete', () => {
    const meter = new StreamMeter()
    meter.push(new TextEncoder().encode(sse([{ type: 'response.incomplete', response: { id: 'resp_cut', usage: { input_tokens: 10, output_tokens: 16 } } }])))
    meter.end()
    expect(meter.usage).toEqual({ inputTokens: 10, cachedTokens: 0, outputTokens: 16 })
    expect(meter.responseId).toBe('resp_cut')
  })
})

