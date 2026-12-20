import { describe, expect, it } from 'vitest'
import { chargedMicros, costMicros } from '../../server/src/money'
import { MessageStreamMeter, StreamMeter } from '../../server/src/proxy'
import { anthropicReply, openaiReply, testServer } from './harness'

const ask = { model: 'gpt-5.6-luna', input: 'How do I finish the kimura?' }
const error = async (response: Response) => (await response.json() as { error: { code: string } }).error.code
// On Luna: 800 fresh input tokens at $0.20, 200 cached at $0.02 and 500 output at $1.20, per million.
const USAGE = { input: 1000, cached: 200, output: 500 }
const COST = 764

describe('what a request costs', () => {
  const terra = { model: 'gpt-5.6-terra', input_micros_per_mtok: 2_000_000, cached_input_micros_per_mtok: 200_000, cache_write_micros_per_mtok: 2_000_000, output_micros_per_mtok: 12_000_000 }

  it('prices fresh input, cached input and output apart', () => {
    expect(costMicros({ inputTokens: 1000, cachedTokens: 200, cacheWriteTokens: 0, outputTokens: 500 }, terra)).toBe(7640)
    expect(costMicros({ inputTokens: 1_000_000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }, terra)).toBe(2_000_000)
    expect(costMicros({ inputTokens: 1, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }, terra)).toBe(2)
  })

  const haiku = {
    model: 'claude-haiku-5-5', input_micros_per_mtok: 100_000, cached_input_micros_per_mtok: 10_000, cache_write_micros_per_mtok: 125_000, output_micros_per_mtok: 500_000,
    long_prompt: { above_tokens: 100_000, input_micros_per_mtok: 500_000, cached_input_micros_per_mtok: 50_000, cache_write_micros_per_mtok: 625_000, output_micros_per_mtok: 2_500_000 }
  }

  it('prices cache writes apart, as Anthropic does', () => {
    // 600 fresh at $0.10, 200 read at $0.01 and 200 written at $0.125, and 1000 output at $0.50, per million.
    expect(costMicros({ inputTokens: 1000, cachedTokens: 200, cacheWriteTokens: 200, outputTokens: 1000 }, haiku)).toBe(587)
  })

  it('charges a long prompt at the long-prompt rates, counting cached input towards its length', () => {
    expect(costMicros({ inputTokens: 100_000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }, haiku)).toBe(10_000)
    expect(costMicros({ inputTokens: 100_001, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }, haiku)).toBe(50_001)
    // 120,000 tokens, 100,000 of them read from the cache: 20,000 at $0.50 and 100,000 at $0.05.
    expect(costMicros({ inputTokens: 120_000, cachedTokens: 100_000, cacheWriteTokens: 0, outputTokens: 0 }, haiku)).toBe(15_000)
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
    expect(account.credit_micros).toBe(500_000 - COST)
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
    expect(server.account('ada').credit_micros).toBe(500_000 - 955)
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
    let finish: (response: Response) => void = () => undefined
    server.respond(() => new Promise<Response>(resolve => { finish = resolve }))
    const first = server.call('POST', '/v1/responses', { token, body: ask })
    await new Promise(resolve => setTimeout(resolve, 10))
    const second = await server.call('POST', '/v1/responses', { token, body: ask })
    expect([second.status, await error(second), second.headers.get('Retry-After')]).toEqual([429, 'rate_limit_exceeded', '5'])
    finish(openaiReply(USAGE))
    expect((await first).status).toBe(200)
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(200)
  })

  it('forgets a hold whose request never finished', async () => {
    const server = testServer({}, { MAX_CONCURRENT_REQUESTS: '1' })
    const token = await server.startDevice('ada')
    const account = server.account('ada')
    server.raw.prepare('INSERT INTO holds (id, account_id, expires_at) VALUES (?, ?, ?)').run('hold_stuck', account.id, server.now() + 60_000)
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(429)
    server.advance(61_000)
    server.respond(() => openaiReply(USAGE))
    expect((await server.call('POST', '/v1/responses', { token, body: ask })).status).toBe(200)
  })

  it('runs every request on the server\'s model and effort, whatever the app asked for', async () => {
    const server = testServer({}, { CREDIT_MODELS: '{"openai": {"model": "gpt-5.6-luna", "effort": "low"}, "anthropic": {"model": "claude-haiku-5-5", "effort": "medium"}}' })
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, model: 'gpt-5.6-terra', reasoning: { effort: 'xhigh', summary: 'auto' } } })
    expect(response.status).toBe(200)
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: 'gpt-5.6-luna', reasoning: { effort: 'low', summary: 'auto' } })
    // Charged at Luna's price, the model that ran.
    expect(server.raw.prepare('SELECT model, cost_micros FROM usage').all()).toEqual([{ model: 'gpt-5.6-luna', cost_micros: COST }])
    // A request with no model or effort at all gets them too.
    await server.call('POST', '/v1/responses', { token, body: { input: 'hi' } })
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: 'gpt-5.6-luna', reasoning: { effort: 'low' } })
  })

  it('refuses features it cannot charge for', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    expect((await server.call('POST', '/v1/responses', { token, body: { ...ask, tools: [{ type: 'web_search' }] } })).status).toBe(400)
    expect((await server.call('POST', '/v1/responses', { token, body: { ...ask, background: true } })).status).toBe(400)
    expect((await server.call('POST', '/v1/responses', { token, raw: 'not json' })).status).toBe(400)
    expect(server.sent).toHaveLength(0)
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
    expect((await server.call('POST', '/v1/responses', { token, body: { ...ask, tools: [{ type: 'function', name: 'search' }] } })).status).toBe(200)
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
    expect(server.account('ada').credit_micros).toBe(500_000)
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
    expect(server.account('ada').credit_micros).toBe(500_000)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('lists the models Rolla credit may use', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const list = await (await server.call('GET', '/v1/models', { token })).json() as { data: Array<{ id: string }> }
    expect(list.data.map(model => model.id)).toEqual(['gpt-5.6-luna', 'claude-haiku-5-5'])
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
    expect(server.account('ada').credit_micros).toBe(500_000 - COST)
    expect(server.raw.prepare('SELECT response_id, estimated FROM usage').get()).toEqual({ response_id: 'resp_stream', estimated: 0 })
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('charges an estimate when the app stops listening before the usage arrives', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    let cancelled = false
    server.respond(() => new Response(new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new TextEncoder().encode(sse(deltas))) },
      cancel() { cancelled = true }
    }), { headers: { 'Content-Type': 'text/event-stream' } }))
    const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    await server.settle()
    expect(cancelled).toBe(true)
    const usage = server.raw.prepare('SELECT input_tokens, output_tokens, charged_micros, estimated FROM usage').get() as { input_tokens: number; output_tokens: number; charged_micros: number; estimated: number }
    expect(usage.estimated).toBe(1)
    expect(usage.output_tokens).toBeGreaterThanOrEqual(3)
    expect(usage.charged_micros).toBeGreaterThan(0)
    expect(server.account('ada').credit_micros).toBe(500_000 - usage.charged_micros)
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('reads usage from a reply that ended incomplete', () => {
    const meter = new StreamMeter()
    meter.push(new TextEncoder().encode(sse([{ type: 'response.incomplete', response: { id: 'resp_cut', usage: { input_tokens: 10, output_tokens: 16 } } }])))
    meter.end()
    expect(meter.usage).toEqual({ inputTokens: 10, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 16 })
    expect(meter.responseId).toBe('resp_cut')
  })
})

describe('the Anthropic proxy', () => {
  const ask = { model: 'claude-haiku-5-5', max_tokens: 64_000, messages: [{ role: 'user', content: 'How do I finish the kimura?' }] }
  const anthropicCode = async (response: Response) => (await response.json() as { type: string; error: { type: string } }).error.type
  // 600 fresh input tokens at $0.10, 200 read from the cache at $0.01, 200 written at $0.125, and 1000 output at $0.50, per million.
  const COST = 587

  it('forwards the request to Anthropic with the server key, and charges what Anthropic counted', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => anthropicReply({ input: 600, cacheRead: 200, cacheWrite: 200, output: 1000 }))
    const response = await server.call('POST', '/v1/messages', { token, body: ask, headers: { 'anthropic-version': '2023-06-01', 'anthropic-beta': 'fast-mode-2026-02-01' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id: 'msg_1' })
    const forwarded = server.sent.at(-1)!
    expect(forwarded.url).toBe('https://api.anthropic.com/v1/messages')
    const headers = forwarded.init.headers as Record<string, string>
    expect(headers['x-api-key']).toBe('sk-ant-server-key')
    expect(headers['anthropic-version']).toBe('2023-06-01')
    // Betas are never forwarded: they turn on features the server does not charge for.
    expect(headers['anthropic-beta']).toBeUndefined()
    expect(headers.Authorization).toBeUndefined()
    expect(JSON.parse(String(forwarded.init.body))).toMatchObject({ ...ask, max_tokens: 32_000 })
    expect(server.account('ada').credit_micros).toBe(500_000 - COST)
    expect(server.raw.prepare('SELECT model, input_tokens, cached_tokens, cache_write_tokens, output_tokens, cost_micros, response_id, estimated FROM usage').all())
      .toEqual([{ model: 'claude-haiku-5-5', input_tokens: 1000, cached_tokens: 200, cache_write_tokens: 200, output_tokens: 1000, cost_micros: COST, response_id: 'msg_1', estimated: 0 }])
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM holds').get()).toEqual({ count: 0 })
  })

  it('runs every request on the server\'s Claude model and effort, whatever the app asked for', async () => {
    const server = testServer({}, { CREDIT_MODELS: '{"openai": {"model": "gpt-5.6-luna", "effort": "medium"}, "anthropic": {"model": "claude-haiku-5-5", "effort": "low"}}' })
    const token = await server.startDevice('ada')
    server.respond(() => anthropicReply({ input: 600, cacheRead: 200, cacheWrite: 200, output: 1000 }))
    const body = { ...ask, model: 'claude-opus-5-5', thinking: { type: 'adaptive' }, output_config: { effort: 'max', format: { type: 'json_schema' } } }
    expect((await server.call('POST', '/v1/messages', { token, body })).status).toBe(200)
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: 'claude-haiku-5-5', thinking: { type: 'adaptive' }, output_config: { effort: 'low', format: { type: 'json_schema' } } })
    expect(server.raw.prepare('SELECT model, cost_micros FROM usage').all()).toEqual([{ model: 'claude-haiku-5-5', cost_micros: COST }])
    // The address picks the provider: a GPT model sent to /v1/messages still runs on Claude.
    await server.call('POST', '/v1/messages', { token, body: { ...ask, model: 'gpt-5.6-luna' } })
    expect(JSON.parse(String(server.sent.at(-1)!.init.body))).toMatchObject({ model: 'claude-haiku-5-5' })
  })

  it('offers no Claude model while the server has no Anthropic key', async () => {
    const server = testServer({ anthropicKey: null })
    const token = await server.startDevice('ada')
    const list = await (await server.call('GET', '/v1/models', { token })).json() as { data: Array<{ id: string }> }
    expect(list.data.map(model => model.id)).toEqual(['gpt-5.6-luna'])
    const refused = await server.call('POST', '/v1/messages', { token, body: ask })
    // In Anthropic's error shape, which the app's Anthropic client reads.
    expect([refused.status, await anthropicCode(refused)]).toEqual([404, 'not_found_error'])
    expect(server.sent).toHaveLength(0)
  })

  it('refuses what it cannot charge for: Anthropic\'s own tools, fast mode, fallbacks and the like', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const refused = [
      { tools: [{ type: 'web_search_20260318', name: 'web_search' }] },
      { speed: 'fast' },
      { fallbacks: 'default' },
      { service_tier: 'auto' },
      { inference_geo: 'us' },
      { mcp_servers: [] }
    ]
    for (const extra of refused) {
      const response = await server.call('POST', '/v1/messages', { token, body: { ...ask, ...extra } })
      expect([response.status, await anthropicCode(response)]).toEqual([400, 'invalid_request_error'])
    }
    expect(server.sent).toHaveLength(0)
    server.respond(() => anthropicReply({ input: 10, output: 1 }))
    const ownTools = await server.call('POST', '/v1/messages', { token, body: { ...ask, tools: [{ name: 'search_transcript', input_schema: { type: 'object' } }, { type: 'custom', name: 'read_transcript', input_schema: { type: 'object' } }] } })
    expect(ownTools.status).toBe(200)
  })

  it('answers in Anthropic\'s shape when the credit is used up, and hides a problem with the server\'s own account', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.raw.prepare('UPDATE accounts SET credit_micros = 0').run()
    const empty = await server.call('POST', '/v1/messages', { token, body: ask })
    expect([empty.status, await anthropicCode(empty)]).toEqual([402, 'credits_exhausted'])
    server.raw.prepare('UPDATE accounts SET credit_micros = 500000').run()
    server.respond(() => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }), { status: 400 }))
    const ours = await server.call('POST', '/v1/messages', { token, body: ask })
    expect([ours.status, await anthropicCode(ours)]).toEqual([503, 'service_unavailable'])
    server.respond(() => new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), { status: 529 }))
    const busy = await server.call('POST', '/v1/messages', { token, body: ask })
    expect([busy.status, await anthropicCode(busy)]).toEqual([529, 'overloaded_error'])
    expect(server.account('ada').credit_micros).toBe(500_000)
  })

  it('passes a stream on unchanged and charges the counts from message_start and the last message_delta', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    const events = [
      { type: 'message_start', message: { id: 'msg_stream', model: 'claude-haiku-5-5', usage: { input_tokens: 600, cache_read_input_tokens: 200, cache_creation_input_tokens: 200, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Grip' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' the wrist' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1000 } },
      { type: 'message_stop' }
    ]
    const text = events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
    server.respond(() => new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (let at = 0; at < text.length; at += 50) controller.enqueue(new TextEncoder().encode(text.slice(at, at + 50))); controller.close() }
    }), { headers: { 'Content-Type': 'text/event-stream' } }))
    const response = await server.call('POST', '/v1/messages', { token, body: { ...ask, stream: true } })
    expect(await response.text()).toBe(text)
    await server.settle()
    expect(server.account('ada').credit_micros).toBe(500_000 - COST)
    expect(server.raw.prepare('SELECT response_id, output_tokens, estimated FROM usage').get()).toEqual({ response_id: 'msg_stream', output_tokens: 1000, estimated: 0 })
  })

  it('keeps the input count from message_start when the stream is cut before message_delta', () => {
    const meter = new MessageStreamMeter()
    meter.push(new TextEncoder().encode(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_cut', usage: { input_tokens: 50, output_tokens: 1 } } })}\n\n`))
    meter.end()
    expect(meter.usage).toEqual({ inputTokens: 50, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 1 })
    expect(meter.responseId).toBe('msg_cut')
  })
})
