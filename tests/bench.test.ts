import { describe, expect, it } from 'vitest'
import { makeFlowCharts } from '../src/main/flow-chart-maker'
import { BudgetReached, SpendMeter, usageFromReply } from '../bench/meter'
import { PRICES, requestCost } from '../bench/prices'
import { scoreAnswer, type Question } from '../bench/score'
import { RESULTS_FORMAT, parseResults, renderHtml, type QuestionResult, type RunResults } from '../bench/report'

const sse = (events: object[]) => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
const openaiReply = (input: number, cached: number, output: number) => new Response(sse([
  { type: 'response.created', response: { id: 'r' } },
  { type: 'response.completed', response: { id: 'r', usage: { input_tokens: input, input_tokens_details: { cached_tokens: cached }, output_tokens: output } } },
]), { headers: { 'Content-Type': 'text/event-stream' } })
const request = (model = 'gpt-5.6-terra') => ['https://api.openai.com/v1/responses', { method: 'POST', body: JSON.stringify({ model, input: [{ type: 'input_image' }] }) }] as const

describe('benchmark prices', () => {
  it('charges cached input at the cached rate and switches to long rates above 272k input tokens', () => {
    const terra = PRICES['gpt-5.6-terra']
    expect(requestCost({ inputTokens: 250_000, cachedTokens: 200_000, outputTokens: 1_000 }, terra)).toBeCloseTo(0.1 + 0.04 + 0.012, 6)
    expect(requestCost({ inputTokens: 300_000, cachedTokens: 0, outputTokens: 0 }, terra)).toBeCloseTo(1.2, 6)
    // 50k fresh at $2.00, 100k written to the cache at $2.50 and 50k read from it at $0.20.
    expect(requestCost({ inputTokens: 200_000, cachedTokens: 50_000, cacheWriteTokens: 100_000, outputTokens: 0 }, terra)).toBeCloseTo(0.1 + 0.25 + 0.01, 6)
  })
})

describe('benchmark usage parsing', () => {
  it('reads OpenAI usage from the completed event of a stream', () => {
    const body = sse([{ type: 'response.completed', response: { usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 4 }, output_tokens: 3 } } }])
    expect(usageFromReply(body)).toEqual({ inputTokens: 10, cachedTokens: 4, outputTokens: 3 })
    expect(usageFromReply(JSON.stringify({ usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 4, cache_write_tokens: 5 }, output_tokens: 3 } }))).toEqual({ inputTokens: 10, cachedTokens: 4, cacheWriteTokens: 5, outputTokens: 3 })
  })
})

describe('benchmark spend meter', () => {
  it('records each request and stops before the request that would pass the budget', async () => {
    // Each request costs 100k uncached input at $2/M = $0.20.
    const meter = new SpendMeter({ budgetUsd: 0.5, dry: false, fetch: async () => openaiReply(100_000, 0, 0) })
    meter.startQuestion('q1')
    for (let i = 0; i < 2; i++) await (await meter.fetch(...request())).text()
    await meter.settle()
    expect(meter.requests.map(r => [r.questionId, r.index, r.images])).toEqual([['q1', 1, 1], ['q1', 2, 1]])
    expect(meter.spentUsd).toBeCloseTo(0.4, 6)
    await expect(meter.fetch(...request())).rejects.toBeInstanceOf(BudgetReached)
  })
  it('refuses a model it has no price for', async () => {
    const meter = new SpendMeter({ budgetUsd: 1, dry: false, fetch: async () => openaiReply(1, 0, 0) })
    await expect(meter.fetch(...request('gpt-unknown'))).rejects.toThrow(/No price/)
  })
  it('lets other requests through untouched', async () => {
    const meter = new SpendMeter({ budgetUsd: 1, dry: false, fetch: async () => new Response('ok') })
    expect(await (await meter.fetch('https://example.com/x')).text()).toBe('ok')
    expect(meter.requests).toHaveLength(0)
  })
  it('in a dry run answers itself and never calls out', async () => {
    const meter = new SpendMeter({ budgetUsd: 1, dry: true, fetch: async () => { throw new Error('called out') } })
    meter.startQuestion('q')
    const text = await (await meter.fetch(...request())).text()
    await meter.settle()
    expect(text).toContain('list_instructionals')
    expect(meter.requests[0]).toMatchObject({ questionId: 'q', inputTokens: 1000 })
  })
})

describe('benchmark dry run of a chart', () => {
  it('answers every step of the chart maker, so a practice round runs to its end', async () => {
    const meter = new SpendMeter({ budgetUsd: 1, dry: true, fetch: async () => { throw new Error('called out') } })
    meter.startQuestion('chart')
    const line = { videoId: 'v', startMs: 0, endMs: 4_000, text: 'They open the guard and we climb to mount.' }
    const result = await makeFlowCharts({
      units: [{ title: 'Climbing', video: 'Volume 1', chapter: true, lines: [line] }],
      ask: async ({ system, prompt }) => {
        const reply = await meter.fetch('https://api.openai.com/v1/responses', { method: 'POST', body: JSON.stringify({ model: 'gpt-5.6-luna', input: [{ role: 'developer', content: system }, { role: 'user', content: prompt }] }) })
        return ((await reply.json()) as { output: Array<{ content: Array<{ text: string }> }> }).output[0].content[0].text
      },
    })
    expect(result.inOrder[0].steps).toHaveLength(4)
  })
})

describe('benchmark rounds of charts', () => {
  const ask = (text: string) => ['https://api.openai.com/v1/responses', { method: 'POST', body: JSON.stringify({ model: 'gpt-5.6-luna', input: text }) }] as const
  const reply = (input: number) => new Response(JSON.stringify({ usage: { input_tokens: input, output_tokens: 0 } }))
  it('gives an earlier reply again for free, and asks what is new', async () => {
    const replies = new Map<string, string>(); let asked = 0
    for (const words of [['same', 'old rule'], ['same', 'new rule']]) {
      const meter = new SpendMeter({ budgetUsd: 1, dry: false, replies, fetch: async () => { asked++; return reply(1000) } })
      for (const text of words) await (await meter.fetch(...ask(text))).text()
      await meter.settle()
    }
    expect(asked).toBe(3)
  })
  it('keeps requests that run at the same time within the budget together', async () => {
    let sent = 0
    const meter = new SpendMeter({ budgetUsd: 0.02, dry: false, fetch: async () => { sent++; await new Promise(done => setTimeout(done, 20)); return reply(40_000) } })
    const all = await Promise.allSettled([1, 2, 3].map(async number => (await meter.fetch(...ask(`${number}`))).text()))
    expect(sent).toBe(2)
    expect(all.filter(item => item.status === 'rejected')).toHaveLength(1)
  })
})

describe('benchmark scoring', () => {
  it('wants no chart of an instructional taught as sequences', () => {
    const question: Question = { id: 'q', kind: 'chart', question: '', key: { noDiagram: true }, basis: '' }
    const answer = { text: '', citations: [], instructionalOf: () => undefined }
    expect(scoreAnswer(question, { ...answer, diagramValid: null }).score).toBe(1)
    expect(scoreAnswer(question, { ...answer, diagramValid: true }).score).toBe(0)
  })
  const moment = { videoId: 'v1', videoTitle: 'Part 1', startMs: 100_000, endMs: 120_000 }
  const question: Question = {
    id: 'q', kind: 'still', question: 'Show me', basis: '',
    key: { moments: [[moment]], onlyInstructionals: ['i1'], mentions: [['hook', 'hooks']], still: true },
  }
  const instructionalOf = (videoId: string) => ({ v1: 'i1', v2: 'i2' } as Record<string, string>)[videoId]

  it('passes an answer that shows the right moment from the right source', () => {
    const result = scoreAnswer(question, { text: 'Keep the hook on the hip.', citations: [{ kind: 'visual', videoId: 'v1', startMs: 125_000, endMs: 125_000, annotated: false }], instructionalOf, diagramValid: null })
    expect(result.checks.every(check => check.pass)).toBe(true)
    expect(result.score).toBe(1)
  })
  it('fails the moment outside the tolerance, a stray source and a missing still', () => {
    const result = scoreAnswer(question, { text: 'Hooks matter.', citations: [{ kind: 'transcript', videoId: 'v2', startMs: 0, endMs: 5_000, annotated: false }], instructionalOf, diagramValid: null })
    expect(result.checks.filter(check => !check.pass).map(check => check.name)).toEqual(['moment 1', 'stays on source', 'shows a still'])
    expect(result.score).toBe(0.25)
  })
  it('wants an admission and no citations for something not in the library', () => {
    const absent: Question = { id: 'a', kind: 'absent', question: '?', basis: '', key: { absent: { phrases: ["isn't in your library"] } } }
    expect(scoreAnswer(absent, { text: 'That instructor isn’t in your library.'.replace('’', "'"), citations: [], instructionalOf, diagramValid: null }).score).toBe(1)
    expect(scoreAnswer(absent, { text: 'Here is what he says.', citations: [{ kind: 'transcript', videoId: 'v1', startMs: 0, endMs: 1, annotated: false }], instructionalOf, diagramValid: null }).score).toBe(0)
  })
})

describe('benchmark reports', () => {
  const result = (id: string, costUsd: number, seconds: number, score: number): QuestionResult => ({
    id, kind: 'locate', question: `Question <${id}>`, status: 'answered', text: 'Answer with <b>markup</b>', checks: [{ name: 'moment', pass: score === 1, detail: 'detail' }], score,
    costUsd, requests: 2, inputTokens: 20_000, cachedTokens: 5_000, outputTokens: 400, maxInputTokens: 12_000, images: 0, tools: ['search_transcript'],
    seconds, firstTextSeconds: seconds / 2, modelSeconds: seconds * 0.8, slowestRequestSeconds: seconds / 2, diagramRepaired: false,
  })
  const run = (model: string, questions: QuestionResult[]): RunResults => ({
    format: RESULTS_FORMAT, startedAt: '2026-12-19T12:00:00.000Z', finishedAt: '2026-12-19T12:05:00.000Z', model, effort: 'medium', dry: false,
    budgetUsd: 2, spentUsd: questions.reduce((sum, question) => sum + question.costUsd, 0), commit: 'abc1234',
    snapshot: { createdAt: '2026-12-19T00:00:00.000Z', instructionals: ['Test instructional'], videos: 2, readableVideos: 2 }, questions,
  })

  it('puts runs side by side, marks the cheaper and faster one, escapes answers and embeds the results', () => {
    const runs = [run('gpt-5.6-terra', [result('a', 0.2, 40, 1)]), run('gpt-5.6-luna', [result('a', 0.02, 20, 0.5)])]
    const html = renderHtml(runs)
    expect(html).toContain('gpt-5.6-terra · medium')
    expect(html).toContain('gpt-5.6-luna · medium')
    expect(html).toMatch(/<td class="best">\$0\.020<\/td>/)
    expect(html).toContain('Answer with &lt;b&gt;markup&lt;/b&gt;')
    expect(html).not.toContain('<b>markup</b>')
    const embedded = html.match(/<script type="application\/json" id="results">([\s\S]*?)<\/script>/)![1]
    expect((JSON.parse(embedded) as RunResults[]).map(item => item.model)).toEqual(['gpt-5.6-terra', 'gpt-5.6-luna'])
  })

  it('refuses results in another format', () => {
    expect(() => parseResults(JSON.stringify({ ...run('m', []), format: 'rolla-bench/0' }))).toThrow(/format/)
    expect(parseResults(JSON.stringify(run('m', []))).model).toBe('m')
  })
})
