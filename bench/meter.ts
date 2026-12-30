// The benchmark's spend meter. It sits in front of fetch, so it sees every model request the app
// code makes, whichever SDK makes it, and:
//   - records each request's own token counts (read from OpenAI's reply) and their cost;
//   - refuses a request once the run's budget is spent, or when the last request of the
//     question being asked shows that one more would go over it;
//   - refuses any model it has no price for, since it could not keep to the budget;
//   - for flow charts, keeps every reply and gives it again, for free, when exactly the same is
//     asked in a later round, so a changed rule costs only the requests it changes;
//   - in a dry run, answers every request itself with a short scripted reply, so the whole
//     benchmark can be tested without a key and without spending anything.
import { createHash } from 'node:crypto'
import { PRICES, requestCost, type RequestUsage } from './prices'

export interface MeteredRequest extends RequestUsage {
  questionId: string
  /** 1 for the first request of a question. */
  index: number
  model: string
  costUsd: number
  /** Images attached to the request, and the request's size, to see what makes it large. */
  images: number
  requestBytes: number
  startedAt: string
  ms: number
}

export class BudgetReached extends Error {
  constructor(message: string) { super(message); this.name = 'BudgetReached' }
}

type Fetch = typeof fetch

/** Where the model requests go. */
const MODEL_HOST = { host: 'api.openai.com', path: '/v1/responses' }

/** OpenAI's usage object, as one shape. */
export function normalizeUsage(usage: Record<string, unknown> | undefined): RequestUsage | null {
  if (!usage) return null
  const n = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  const details = (usage.input_tokens_details ?? {}) as Record<string, unknown>
  const cacheWriteTokens = n(details.cache_write_tokens)
  return { inputTokens: n(usage.input_tokens), cachedTokens: n(details.cached_tokens), ...(cacheWriteTokens ? { cacheWriteTokens } : {}), outputTokens: n(usage.output_tokens) }
}

/** The usage in an OpenAI reply: a JSON body, or a server-sent event stream (`response.completed`). */
export function usageFromReply(body: string): RequestUsage | null {
  const trimmed = body.trimStart()
  if (trimmed.startsWith('{')) {
    try { return normalizeUsage((JSON.parse(trimmed) as { usage?: Record<string, unknown> }).usage) } catch { return null }
  }
  let found: RequestUsage | null = null
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue
    let event: Record<string, unknown>
    try { event = JSON.parse(line.slice(5).trim()) as Record<string, unknown> } catch { continue }
    if (typeof event.type === 'string' && /^response\.(completed|incomplete|failed)$/.test(event.type)) {
      found = normalizeUsage((event.response as { usage?: Record<string, unknown> } | undefined)?.usage) ?? found
    }
  }
  return found
}

/** A dry-run answer to any request of the flow-chart maker: one object with what each of its steps reads. */
const dryChartAnswer = (survey: boolean): string => JSON.stringify({
  positions: survey ? ['Dry run guard'] : [{ id: 'A', name: 'Dry run guard broken open', line: 0 }, { id: 'B', name: 'Dry run guard pulled low', line: 0 }, { id: 'C', name: 'Dry run mount', line: 0, ends: 'finish' }],
  moves: survey ? [] : [{ from: 'M1', to: 'A', by: 'opponent', does: 'Open the guard', line: 0 }, { from: 'M1', to: 'B', by: 'opponent', does: 'Pull the guard low', line: 0 }, { from: 'A', to: 'C', by: 'you', does: 'Climb to mount', line: 0 }, { from: 'B', to: 'C', by: 'you', does: 'Roll over to mount', line: 0 }],
  groups: [], starts: [], choices: [], lines: [], title: 'Dry run chart', scope: 'You are in the dry run.', systems: [],
})
/** A dry-run reply to a request that is not streamed. */
const dryJsonReply = (model: string, index: number, text: string): Response => new Response(JSON.stringify({
  id: `resp_dry_${index}`, object: 'response', created_at: 0, model, status: 'completed',
  output: [{ id: 'msg_dry', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 1050 },
}), { headers: { 'Content-Type': 'application/json' } })

/** A dry-run reply in the OpenAI Responses stream format: a tool call first, then an answer. */
function dryReply(model: string, index: number): Response {
  const id = `resp_dry_${index}`
  const item = index === 1
    ? { id: 'fc_dry', type: 'function_call', status: 'completed', call_id: 'call_dry', name: 'list_instructionals', arguments: '{}' }
    : { id: 'msg_dry', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: 'Dry run: no model was called.', annotations: [] }] }
  const usage = { input_tokens: 1000 * index, input_tokens_details: { cached_tokens: index > 1 ? 900 : 0 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 1000 * index + 50 }
  const events: object[] = [{ type: 'response.created', response: { id, created_at: 0, model } }]
  const added = item.type === 'function_call' ? { ...item, arguments: '', status: 'in_progress' } : { id: item.id, type: item.type }
  events.push({ type: 'response.output_item.added', output_index: 0, item: added })
  for (const part of (item as { content?: Array<{ text: string }> }).content ?? []) events.push({ type: 'response.output_text.delta', item_id: item.id, output_index: 0, delta: part.text })
  events.push({ type: 'response.output_item.done', output_index: 0, item })
  events.push({ type: 'response.completed', response: { id, status: 'completed', created_at: 0, model, output: [item], usage } })
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
}

export interface MeterOptions {
  budgetUsd: number
  dry: boolean
  /** The fetch to send real requests with. Defaults to the global fetch at install time. */
  fetch?: Fetch
  /** Keeps replies, to be given again when the same is asked. None are kept without it. */
  replies?: { get(key: string): string | undefined; set(key: string, reply: string): void }
}

/**
 * The most a request on its way is likely to cost, held back from the budget until its real cost is
 * known, as several run at once: a token for every three characters sent, and a long answer.
 */
const likelyCost = (body: string, model: string): number => { const price = PRICES[model]; return price ? requestCost({ inputTokens: body.length / 3, cachedTokens: 0, outputTokens: 8_000 }, price) : 0 }

export class SpendMeter {
  readonly requests: MeteredRequest[] = []
  private questionId = ''
  private pending: Promise<void>[] = []
  private onTheWay = 0
  /** Requests answered from an earlier round's reply, which cost nothing. */
  reused = 0
  private readonly send: Fetch

  constructor(private options: MeterOptions) {
    this.send = options.fetch ?? globalThis.fetch.bind(globalThis)
  }

  /** Requests from now on belong to this question. */
  startQuestion(id: string): void { this.questionId = id }

  get spentUsd(): number { return this.requests.reduce((sum, request) => sum + request.costUsd, 0) }

  /** Waits until every reply seen so far has been read for its usage. */
  async settle(): Promise<void> { await Promise.all(this.pending.splice(0)) }

  /** The fetch to install as the global one. */
  readonly fetch: Fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.hostname !== MODEL_HOST.host || url.pathname !== MODEL_HOST.path) {
      if (this.options.dry && /openai/.test(url.hostname)) throw new Error(`Dry run: refused a request to ${url.href}.`)
      return this.send(input, init)
    }
    const body = typeof init?.body === 'string' ? init.body : ''
    let model = 'unknown'; let streamed = false
    try { const sent = JSON.parse(body) as { model?: unknown; stream?: unknown }; model = String(sent.model ?? 'unknown'); streamed = sent.stream === true } catch { /* not JSON */ }
    const kept = this.options.replies && !this.options.dry && !streamed ? createHash('sha256').update(body).digest('hex').slice(0, 24) : null
    const before = kept ? this.options.replies?.get(kept) : undefined
    if (before) { this.reused++; return new Response(before, { headers: { 'Content-Type': 'application/json' } }) }
    if (!this.options.dry && !PRICES[model]) throw new BudgetReached(`No price for ${model} in bench/prices.ts, so the benchmark cannot keep to its budget.`)
    await this.settle()
    const mine = this.requests.filter(request => request.questionId === this.questionId)
    const last = mine.at(-1)?.costUsd ?? 0
    if (this.spentUsd >= this.options.budgetUsd) throw new BudgetReached(`Benchmark budget of $${this.options.budgetUsd.toFixed(2)} spent.`)
    if (this.spentUsd + last > this.options.budgetUsd) throw new BudgetReached(`Benchmark budget of $${this.options.budgetUsd.toFixed(2)} would be passed by the next request (the last one cost $${last.toFixed(3)}).`)
    const held = likelyCost(body, model)
    if (this.onTheWay && this.spentUsd + this.onTheWay + held > this.options.budgetUsd) throw new BudgetReached(`Benchmark budget of $${this.options.budgetUsd.toFixed(2)} might be passed by the requests on their way.`)
    this.onTheWay += held
    const index = mine.length + 1
    const startedAt = new Date()
    let response: Response
    try {
      response = !this.options.dry ? await this.send(input, init)
        : body.includes('You divide the transcript') ? dryJsonReply(model, index, JSON.stringify({ chapters: [1, 60, 120, 180].map(line => ({ line, title: `Dry run ${line}` })) }))
        : streamed || !body.includes('flow-chart data for Rolla') ? dryReply(model, index) : dryJsonReply(model, index, dryChartAnswer(body.includes(String.raw`{\"positions\":[\"`)))
    } catch (error) { this.onTheWay -= held; throw error }
    const record = (usage: RequestUsage | null) => {
      const counted = usage ?? { inputTokens: 0, cachedTokens: 0, outputTokens: 0 }
      const price = PRICES[model]
      this.onTheWay -= held
      this.requests.push({
        questionId: this.questionId, index, model, ...counted,
        costUsd: price ? requestCost(counted, price) : 0,
        images: (body.match(/"input_image"/g) ?? []).length,
        requestBytes: body.length, startedAt: startedAt.toISOString(), ms: Date.now() - startedAt.getTime(),
      })
    }
    if (!response.body) { record(null); return response }
    const [forCaller, forMeter] = response.body.tee()
    this.pending.push(new Response(forMeter).text().then(text => {
      record(usageFromReply(text))
      if (kept && response.ok && usageFromReply(text)) this.options.replies?.set(kept, text)
    }, () => record(null)))
    return new Response(forCaller, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
}
