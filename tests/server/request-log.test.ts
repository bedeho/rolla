import { describe, expect, it } from 'vitest'
import { dailyReport, runDaily } from '../../server/src/report'
import { CHAPTER_INSTRUCTIONS } from '../../src/shared/chapter-draft'
import { openaiReply, testServer } from './harness'

const SYSTEM = 'You are Rolla, an analyst of BJJ instructionals. Answer from the transcript.'
const ask = { model: 'gpt-5.6-luna', instructions: SYSTEM, input: [{ role: 'user', content: 'How do I finish the kimura?' }] }
// On Luna: 800 fresh input tokens at $0.20, 200 cached at $0.02 and 500 output at $1.20, per million.
const USAGE = { input: 1000, cached: 200, output: 500 }
const COST = 764
type Row = Record<string, string | number | null>

function logOf(server: ReturnType<typeof testServer>) {
  return server.raw.prepare('SELECT * FROM requests ORDER BY rowid').all() as Row[]
}

describe('the request log', () => {
  it('records what a request asked, what it cost and at which prices', async () => {
    const lines: string[] = []
    const server = testServer({ log: line => lines.push(line) })
    const token = await server.startDevice('ada')
    server.respond(() => new Response(JSON.stringify({
      id: 'resp_1', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Grip the wrist.' }] }],
      usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200 }, output_tokens: 500, output_tokens_details: { reasoning_tokens: 320 } }
    }), { headers: { 'Content-Type': 'application/json' } }))
    await server.call('POST', '/v1/responses', { token, body: { ...ask, model: 'gpt-5.6-terra', reasoning: { effort: 'xhigh' }, tools: [{ type: 'function', name: 'search_transcript' }] }, headers: { 'User-Agent': 'Rolla/1.2' } })
    await server.settle()
    const [row] = logOf(server)
    expect(row).toMatchObject({
      account_id: server.account('ada').id, outcome: 'completed', http_status: 200, user_agent: 'Rolla/1.2',
      asked_model: 'gpt-5.6-terra', asked_effort: 'xhigh', model: 'gpt-5.6-luna', effort: 'medium', max_output_tokens: 32_000, stream: 0,
      input_items: 1, tool_count: 1, image_count: 0, prompt_chars: SYSTEM.length,
      input_tokens: 1000, cached_tokens: 200, output_tokens: 500, reasoning_tokens: 320, estimated: 0,
      cost_micros: COST, charged_micros: COST, markup_percent: 0, unsettled: 0, response_id: 'resp_1', response_status: 'completed', client_left: 0
    })
    expect(JSON.parse(String(row.price_json))).toEqual({ input_micros_per_mtok: 200_000, cached_input_micros_per_mtok: 20_000, output_micros_per_mtok: 1_200_000, longPrompt: false })
    expect(JSON.parse(String(row.params_json))).toEqual({ model: 'gpt-5.6-luna', reasoning: { effort: 'medium' }, max_output_tokens: 32_000, safety_identifier: server.account('ada').id })
    // The system prompt is kept once, by hash; the request's own text holds only the question.
    expect(String(row.request_text)).toContain('kimura')
    expect(String(row.request_text)).not.toContain('analyst')
    expect(String(row.response_text)).toContain('Grip the wrist.')
    expect(row.reserve_micros).toBeGreaterThan(COST)
    expect(server.raw.prepare('SELECT kind, uses, chars, text FROM prompts WHERE hash = ?').get(row.prompt_hash)).toEqual({ kind: 'prompt', uses: 1, chars: SYSTEM.length, text: SYSTEM })
    expect(server.raw.prepare('SELECT kind FROM prompts WHERE hash = ?').get(row.tools_hash)).toEqual({ kind: 'tools' })
    expect(server.raw.prepare('SELECT request_id FROM usage').get()).toEqual({ request_id: row.id })
    // The server's own log gets the same facts without the text.
    const line = JSON.parse(lines.at(-1)!)
    expect(line).toMatchObject({ event: 'request', id: row.id, outcome: 'completed', cost_micros: COST })
    expect(line).not.toHaveProperty('request_text')
    expect(line).not.toHaveProperty('response_text')
  })

  it('keeps a system prompt once however often it is used, also when it comes as a message', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: ask })
    await server.call('POST', '/v1/responses', { token, body: { input: [{ role: 'system', content: [{ type: 'input_text', text: SYSTEM }] }, { role: 'user', content: 'And the armbar?' }] } })
    await server.settle()
    const rows = logOf(server)
    expect(rows[0].prompt_hash).toBe(rows[1].prompt_hash)
    expect(server.raw.prepare('SELECT uses FROM prompts').all()).toEqual([{ uses: 2 }])
  })

  it('leaves image data out of the kept text and counts it', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    const image = `data:image/jpeg;base64,${'A'.repeat(5000)}`
    await server.call('POST', '/v1/responses', { token, body: { instructions: SYSTEM, input: [{ role: 'user', content: [{ type: 'input_text', text: 'What is this?' }, { type: 'input_image', image_url: image }] }] } })
    await server.settle()
    const [row] = logOf(server)
    expect(row).toMatchObject({ image_count: 1, image_chars: image.length })
    expect(String(row.request_text)).not.toContain('AAAA')
    expect(String(row.request_text).length).toBeLessThan(300)
  })

  it('cuts long text, and keeps none when told to keep none', async () => {
    const cut = testServer({}, { REQUEST_CONTENT_MAX_CHARS: '50' })
    cut.respond(() => openaiReply(USAGE))
    await cut.call('POST', '/v1/responses', { token: await cut.startDevice('ada'), body: { instructions: SYSTEM.padEnd(400, 's'), input: 'q'.repeat(400) } })
    await cut.settle()
    expect(String(logOf(cut)[0].request_text)).toMatch(/^q{50}… \[cut: 400 characters in all\]$/)
    expect(cut.raw.prepare('SELECT chars, LENGTH(text) AS kept FROM prompts').get()).toMatchObject({ chars: 400 })

    // A request with a video's whole transcript: what it cost is kept, never its text or its answer.
    const chapters = testServer()
    chapters.respond(() => openaiReply(USAGE))
    await chapters.call('POST', '/v1/responses', { token: await chapters.startDevice('ada'), body: { ...ask, instructions: undefined, input: [{ role: 'developer', content: CHAPTER_INSTRUCTIONS }, { role: 'user', content: '[1] A secret transcript' }] } })
    await chapters.settle()
    expect(logOf(chapters)[0]).toMatchObject({ outcome: 'completed', request_text: null, response_text: null, cost_micros: COST, prompt_chars: CHAPTER_INSTRUCTIONS.length })
    expect(JSON.stringify(logOf(chapters)) + JSON.stringify(chapters.raw.prepare('SELECT * FROM prompts').all())).not.toContain('secret')

    const none = testServer({}, { REQUEST_CONTENT_DAYS: '0' })
    none.respond(() => openaiReply(USAGE))
    await none.call('POST', '/v1/responses', { token: await none.startDevice('ada'), body: ask })
    await none.settle()
    expect(logOf(none)[0]).toMatchObject({ request_text: null, response_text: null, cost_micros: COST, prompt_chars: SYSTEM.length })
    expect(logOf(none)[0].prompt_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(none.raw.prepare('SELECT COUNT(*) AS count FROM prompts').get()).toEqual({ count: 0 })
  })

  it('records requests refused here, and why', async () => {
    const server = testServer({}, { MAX_CONCURRENT_REQUESTS: '1' })
    const token = await server.startDevice('ada')
    await server.call('POST', '/v1/responses', { token, body: { ...ask, background: true } })
    await server.call('POST', '/v1/responses', { token, raw: 'not json' })
    let finish: (response: Response) => void = () => undefined
    server.respond(() => new Promise<Response>(resolve => { finish = resolve }))
    const running = server.call('POST', '/v1/responses', { token, body: ask })
    await new Promise(resolve => setTimeout(resolve, 10))
    await server.call('POST', '/v1/responses', { token, body: ask })
    finish(openaiReply(USAGE))
    await running
    server.raw.prepare('UPDATE accounts SET credit_micros = 0').run()
    await server.call('POST', '/v1/responses', { token, body: ask })
    await server.settle()
    expect(logOf(server).map(row => [row.outcome, row.http_status, row.error_code])).toEqual([
      ['rejected', 400, 'invalid_request_error'],
      ['rejected', 400, 'invalid_request_error'],
      ['completed', 200, null],
      ['too_many_requests', 429, 'rate_limit_exceeded'],
      ['no_credit', 402, 'credits_exhausted']
    ])
    expect(logOf(server)[0].error_message).toBe('Background requests are not available with Rolla credit.')
    // The refused request still says what it asked.
    expect(String(logOf(server)[0].request_text)).toContain('kimura')
  })

  it('records what OpenAI refused, a problem with the server key, and an unreachable OpenAI', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => new Response(JSON.stringify({ error: { message: 'Invalid input.', code: 'invalid_prompt' } }), { status: 400 }))
    await server.call('POST', '/v1/responses', { token, body: ask })
    server.respond(() => new Response(JSON.stringify({ error: { message: 'You exceeded your current quota.', code: 'insufficient_quota' } }), { status: 429 }))
    await server.call('POST', '/v1/responses', { token, body: ask })
    server.respond(() => { throw new Error('connect ECONNREFUSED') })
    await server.call('POST', '/v1/responses', { token, body: ask })
    await server.settle()
    const rows = logOf(server)
    expect(rows.map(row => [row.outcome, row.http_status, row.error_code, row.charged_micros])).toEqual([
      ['upstream_error', 400, 'invalid_prompt', 0],
      ['service_unavailable', 503, 'insufficient_quota', 0],
      ['upstream_unreachable', 502, 'upstream_unreachable', 0]
    ])
    expect(String(rows[0].error_message)).toContain('Invalid input.')
    expect(String(rows[1].error_message)).toContain('HTTP 429')
    expect(rows[2].error_message).toBe('connect ECONNREFUSED')
  })
})

describe('the request log of streamed replies', () => {
  const sse = (events: unknown[]) => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
  const usage = { input_tokens: 1000, input_tokens_details: { cached_tokens: 200 }, output_tokens: 500 }
  const delta = { type: 'response.output_text.delta', delta: 'Grip' }
  const streamOf = (text: string) => new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close() }
  }), { headers: { 'Content-Type': 'text/event-stream' } })

  it('records the timings and the output of a finished stream', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => { server.advance(400); return streamOf(sse([delta, { type: 'response.completed', response: { id: 'resp_s', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Grip' }] }], usage } }])) })
    const response = await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })
    // The first piece is read as soon as OpenAI answers; the app takes the rest 250 ms later.
    server.advance(250)
    await response.text()
    await server.settle()
    const [row] = logOf(server)
    expect(row).toMatchObject({ outcome: 'completed', stream: 1, response_id: 'resp_s', upstream_ms: 400, first_output_ms: 400, total_ms: 650, cost_micros: COST, estimated: 0 })
    expect(String(row.response_text)).toContain('Grip')
  })

  it('says when a reply was cut short by its output limit', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => streamOf(sse([delta, { type: 'response.incomplete', response: { id: 'resp_cut', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [], usage } }])))
    await (await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })).text()
    await server.settle()
    expect(logOf(server)[0]).toMatchObject({ outcome: 'incomplete', incomplete_reason: 'max_output_tokens', cost_micros: COST })
  })

  it('says when a reply failed at OpenAI or ended without its last event', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => streamOf(sse([{ type: 'response.failed', response: { id: 'resp_bad', status: 'failed', error: { code: 'server_error', message: 'The model broke.' }, usage: { input_tokens: 1000, output_tokens: 0 } } }])))
    await (await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })).text()
    server.respond(() => streamOf(sse([delta, delta])))
    await (await server.call('POST', '/v1/responses', { token, body: { ...ask, stream: true } })).text()
    await server.settle()
    const rows = logOf(server)
    expect(rows[0]).toMatchObject({ outcome: 'failed', error_code: 'server_error', error_message: 'The model broke.', estimated: 0 })
    expect(rows[1]).toMatchObject({ outcome: 'cut_off', estimated: 1, output_tokens: 2, response_status: null })
  })

  it('marks a request that never reported back, and keeps the reserve as what it was charged', async () => {
    const server = testServer({}, { REQUEST_HOLD_SECONDS: '60' })
    const token = await server.startDevice('ada')
    let reply: (response: Response) => void = () => {}
    // Waits until the request has reached OpenAI, rather than a guessed time a slow computer can miss.
    let reached: () => void = () => {}
    const atOpenAI = new Promise<void>(resolve => { reached = resolve })
    server.respond(() => new Promise<Response>(resolve => { reply = resolve; reached() }))
    const slow = server.call('POST', '/v1/responses', { token, body: ask })
    await atOpenAI
    server.advance(61_000)
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: ask })
    const stuck = logOf(server)[0]
    expect(stuck).toMatchObject({ outcome: 'unsettled', unsettled: 1, cost_micros: null })
    expect(stuck.charged_micros).toBe(stuck.reserve_micros)
    // It reports back after all: the row gains what it really cost, and stays charged the reserve.
    reply(openaiReply(USAGE))
    await slow
    await server.settle()
    expect(logOf(server)[0]).toMatchObject({ outcome: 'completed', unsettled: 1, cost_micros: COST, charged_micros: stuck.reserve_micros })
  })
})

describe('the daily job', () => {
  it('emails the last day\'s spend and failures, once', async () => {
    const server = testServer()
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: ask })
    await server.call('POST', '/v1/responses', { token, body: ask })
    server.respond(() => new Response(JSON.stringify({ error: { message: 'Bad.', code: 'invalid_prompt' } }), { status: 400 }))
    await server.call('POST', '/v1/responses', { token, body: ask })
    await server.settle()
    server.advance(3_600_000)
    await runDaily(server.deps.db, server.deps.config, server.deps.sendAlert, server.now())
    await runDaily(server.deps.db, server.deps.config, server.deps.sendAlert, server.now())
    expect(server.alerts).toHaveLength(1)
    const { subject, text } = server.alerts[0]
    expect(subject).toBe('Rolla: yesterday\'s spend and failures')
    expect(text).toContain('Spent at OpenAI: $0.0015 over 3 requests from 1 accounts')
    expect(text).toContain('Failed or refused: 1 of 3.')
    expect(text).toContain('completed: 2 ($0.0015)')
    expect(text).toContain('upstream_error / invalid_prompt: 1')
    expect(text).toContain(`${server.account('ada').id}: $0.0015 over 3 requests`)
    expect(text).toContain('Free credit given to new computers: $0.5000 to 1')
  })

  it('sends nothing on a day without requests', async () => {
    const server = testServer()
    expect(await dailyReport(server.deps.db, server.deps.config, server.now())).toBeNull()
    await runDaily(server.deps.db, server.deps.config, server.deps.sendAlert, server.now())
    expect(server.alerts).toHaveLength(0)
  })

  it('empties request text that has been kept long enough, and keeps the numbers', async () => {
    const server = testServer({}, { REQUEST_CONTENT_DAYS: '7' })
    const token = await server.startDevice('ada')
    server.respond(() => openaiReply(USAGE))
    await server.call('POST', '/v1/responses', { token, body: ask })
    server.advance(6 * 86_400_000)
    await server.call('POST', '/v1/responses', { token, body: { ...ask, instructions: 'Another prompt.' } })
    await server.settle()
    server.advance(2 * 86_400_000)
    await runDaily(server.deps.db, server.deps.config, server.deps.sendAlert, server.now())
    const rows = logOf(server)
    expect(rows[0]).toMatchObject({ request_text: null, response_text: null, cost_micros: COST })
    expect(rows[1].request_text).not.toBeNull()
    expect(server.raw.prepare('SELECT text FROM prompts').all()).toEqual([{ text: 'Another prompt.' }])
  })
})
