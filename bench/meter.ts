// The benchmark's spend meter. It sits in front of fetch, so it sees every model request the app
// code makes, whichever provider or SDK makes it, and:
//   - records each request's own token counts (read from the provider's reply) and their cost;
//   - refuses a request once the run's budget is spent, or when the last request of the
//     question being asked shows that one more would go over it;
//   - refuses any model it has no price for, since it could not keep to the budget;
//   - in a dry run, answers every request itself with a short scripted reply, so the whole
//     benchmark can be tested without a key and without spending anything.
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

const MODEL_HOSTS: Array<{ host: string; path: string; provider: 'openai' | 'anthropic' }> = [
  { host: 'api.openai.com', path: '/v1/responses', provider: 'openai' },
  { host: 'api.anthropic.com', path: '/v1/messages', provider: 'anthropic' },
]

/** The provider's usage object, as one shape. */
export function normalizeUsage(provider: 'openai' | 'anthropic', usage: Record<string, unknown> | undefined): RequestUsage | null {
  if (!usage) return null
  const n = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  if (provider === 'openai') {
    const details = (usage.input_tokens_details ?? {}) as Record<string, unknown>
    return { inputTokens: n(usage.input_tokens), cachedTokens: n(details.cached_tokens), cacheWriteTokens: 0, outputTokens: n(usage.output_tokens) }
  }
  const cached = n(usage.cache_read_input_tokens); const written = n(usage.cache_creation_input_tokens)
  return { inputTokens: n(usage.input_tokens) + cached + written, cachedTokens: cached, cacheWriteTokens: written, outputTokens: n(usage.output_tokens) }
}

/**
 * The usage in a provider reply: a JSON body, or a server-sent event stream (OpenAI's
 * `response.completed`, or Anthropic's `message_start` followed by `message_delta`).
 */
export function usageFromReply(provider: 'openai' | 'anthropic', body: string): RequestUsage | null {
  const trimmed = body.trimStart()
  if (trimmed.startsWith('{')) {
    try { return normalizeUsage(provider, (JSON.parse(trimmed) as { usage?: Record<string, unknown> }).usage) } catch { return null }
  }
  let found: RequestUsage | null = null
  let anthropic: Record<string, unknown> = {}
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue
    let event: Record<string, unknown>
    try { event = JSON.parse(line.slice(5).trim()) as Record<string, unknown> } catch { continue }
    if (provider === 'openai') {
      if (typeof event.type === 'string' && /^response\.(completed|incomplete|failed)$/.test(event.type)) {
        found = normalizeUsage('openai', (event.response as { usage?: Record<string, unknown> } | undefined)?.usage) ?? found
      }
    } else if (event.type === 'message_start') {
      anthropic = { ...((event.message as { usage?: Record<string, unknown> } | undefined)?.usage ?? {}) }
      found = normalizeUsage('anthropic', anthropic)
    } else if (event.type === 'message_delta' && event.usage) {
      // The delta's counts are running totals: later ones replace earlier ones.
      anthropic = { ...anthropic, ...(event.usage as Record<string, unknown>) }
      found = normalizeUsage('anthropic', anthropic)
    }
  }
  return found
}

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
}

export class SpendMeter {
  readonly requests: MeteredRequest[] = []
  private questionId = ''
  private pending: Promise<void>[] = []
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
    const target = MODEL_HOSTS.find(item => url.hostname === item.host && url.pathname === item.path)
    if (!target) {
      if (this.options.dry && /openai|anthropic/.test(url.hostname)) throw new Error(`Dry run: refused a request to ${url.href}.`)
      return this.send(input, init)
    }
    const body = typeof init?.body === 'string' ? init.body : ''
    let model = 'unknown'
    try { model = String((JSON.parse(body) as { model?: unknown }).model ?? 'unknown') } catch { /* not JSON */ }
    if (!this.options.dry && !PRICES[model]) throw new BudgetReached(`No price for ${model} in bench/prices.ts, so the benchmark cannot keep to its budget.`)
    await this.settle()
    const mine = this.requests.filter(request => request.questionId === this.questionId)
    const last = mine.at(-1)?.costUsd ?? 0
    if (this.spentUsd >= this.options.budgetUsd) throw new BudgetReached(`Benchmark budget of $${this.options.budgetUsd.toFixed(2)} spent.`)
    if (this.spentUsd + last > this.options.budgetUsd) throw new BudgetReached(`Benchmark budget of $${this.options.budgetUsd.toFixed(2)} would be passed by the next request (the last one cost $${last.toFixed(3)}).`)
    const index = mine.length + 1
    const startedAt = new Date()
    const response = this.options.dry ? dryReply(model, index) : await this.send(input, init)
    const record = (usage: RequestUsage | null) => {
      const counted = usage ?? { inputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
      const price = PRICES[model]
      this.requests.push({
        questionId: this.questionId, index, model, ...counted,
        costUsd: price ? requestCost(counted, price) : 0,
        images: (body.match(/"input_image"|"type":"image"/g) ?? []).length,
        requestBytes: body.length, startedAt: startedAt.toISOString(), ms: Date.now() - startedAt.getTime(),
      })
    }
    if (!response.body) { record(null); return response }
    const [forCaller, forMeter] = response.body.tee()
    this.pending.push(new Response(forMeter).text().then(text => record(usageFromReply(target.provider, text)), () => record(null)))
    return new Response(forCaller, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
}
