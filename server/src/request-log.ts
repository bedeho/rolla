// The request log: one row in `requests` for every POST /v1/responses, saying what was asked, how
// it ended, how long it took and what it cost, so a cost or a failure can be explained from the row
// alone. The system prompt and the tool definitions repeat between requests, so they are kept once
// in `prompts` and referred to by hash. Nothing here may fail a request: a row that cannot be
// written is logged and dropped.
import { CREDIT_UNLOGGED_OPENINGS } from '../../src/shared/credit-requests'
import { newId, sha256, type Database, type Statement } from './db'

/** The columns written when a request is first recorded. They do not change afterwards. */
const REQUEST_COLUMNS = [
  'id', 'account_id', 'created_at', 'user_agent', 'request_bytes', 'asked_model', 'asked_effort', 'model', 'effort',
  'max_output_tokens', 'stream', 'input_items', 'tool_count', 'image_count', 'image_chars', 'prompt_hash', 'prompt_chars',
  'tools_hash', 'params_json', 'request_text', 'markup_percent', 'hold_id', 'reserve_micros'
] as const
/** The columns that say how it ended. Written again when a running request finishes. */
const RESULT_COLUMNS = [
  'outcome', 'http_status', 'error_code', 'error_message', 'response_id', 'response_status', 'incomplete_reason', 'client_left',
  'input_tokens', 'cached_tokens', 'output_tokens', 'reasoning_tokens', 'estimated', 'cost_micros', 'price_json',
  'upstream_ms', 'first_output_ms', 'total_ms', 'response_text'
] as const

/** An answer that was still running when its account was deleted keeps no text. */
const UNLESS_DELETED = 'CASE WHEN EXISTS (SELECT 1 FROM accounts WHERE id = requests.account_id AND deleted_at IS NOT NULL) THEN NULL ELSE ? END'

type Column = (typeof REQUEST_COLUMNS)[number] | (typeof RESULT_COLUMNS)[number] | 'charged_micros'
export type RequestFields = Partial<Record<Column, string | number | null>>

export interface RequestLogOptions {
  /** How long request and reply text is kept. 0 keeps none: only hashes, sizes and counts. */
  contentDays: number
  /** The longest text kept in one field. */
  maxChars: number
  userAgent: string | null
  /** Receives one line of JSON per finished request, without its text. The Worker prints it. */
  emit?: (line: string) => void
}

/** Fields of the request that are stored on their own, so params_json leaves them out. */
const DESCRIBED = ['input', 'instructions', 'tools']
/** Columns left out of the line printed to the server's own log. */
const LONG_COLUMNS = ['request_text', 'response_text', 'params_json']
const PARAMS_MAX_CHARS = 4000
const ERROR_MAX_CHARS = 2000

export const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max)}… [cut: ${text.length} characters in all]` : text

/** The text of a message's content, which is a string or a list of parts. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(part => typeof (part as { text?: unknown } | null)?.text === 'string' ? (part as { text: string }).text : JSON.stringify(part)).join('\n')
  return JSON.stringify(content ?? '')
}

/** A copy of the input with the data of images and files left out, counting what was left out. */
function withoutData(value: unknown, found: { count: number; chars: number }, depth = 0): unknown {
  if (typeof value === 'string') {
    if (!value.startsWith('data:') || value.length < 200) return value
    found.count += 1
    found.chars += value.length
    return `[${value.slice(0, value.indexOf(';') > 0 ? value.indexOf(';') : 20)}, ${value.length} characters]`
  }
  if (!value || typeof value !== 'object' || depth > 12) return value
  if (Array.isArray(value)) return value.map(item => withoutData(item, found, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutData(item, found, depth + 1)]))
}

export class RequestLog {
  readonly id = newId('req')
  private row: RequestFields
  private prompts: Array<{ hash: string; kind: string; chars: number; text: string }> = []
  private inserted = false
  /** Writes happen in the order they were asked for, so a result never lands before its request. */
  private queue: Promise<void> = Promise.resolve()

  constructor(private db: Database, accountId: string, private startedAt: number, private options: RequestLogOptions) {
    this.row = { id: this.id, account_id: accountId, created_at: startedAt, user_agent: options.userAgent?.slice(0, 300) ?? null }
  }

  /** Set for a request that carries a whole transcript: its text and its answer are never kept. */
  private unlogged = false
  get keepsContent(): boolean { return this.options.contentDays > 0 && !this.unlogged }

  set(fields: RequestFields): void { Object.assign(this.row, fields) }

  /** Milliseconds since the request arrived. */
  elapsed(now: number): number { return Math.max(now - this.startedAt, 0) }

  /** Reads what the app asked for, before the server changes any of it. Never throws. */
  async describe(body: Record<string, unknown>): Promise<void> {
    try {
      const system: string[] = []
      if (typeof body.instructions === 'string') system.push(body.instructions)
      let input: unknown = body.input
      if (Array.isArray(input)) {
        const rest: unknown[] = []
        for (const item of input) {
          const role = (item as { role?: unknown } | null)?.role
          if (role === 'system' || role === 'developer') system.push(textOf((item as { content?: unknown }).content))
          else rest.push(item)
        }
        input = rest
      }
      const found = { count: 0, chars: 0 }
      const kept = withoutData(input, found)
      const prompt = system.join('\n\n')
      this.unlogged = CREDIT_UNLOGGED_OPENINGS.some(opening => prompt.startsWith(opening))
      const tools = Array.isArray(body.tools) && body.tools.length ? JSON.stringify(body.tools) : ''
      const reasoning = body.reasoning as { effort?: unknown } | null | undefined
      this.set({
        asked_model: typeof body.model === 'string' ? body.model.slice(0, 100) : null,
        asked_effort: typeof reasoning?.effort === 'string' ? reasoning.effort.slice(0, 40) : null,
        stream: body.stream === true ? 1 : 0,
        input_items: Array.isArray(body.input) ? body.input.length : body.input === undefined ? 0 : 1,
        tool_count: Array.isArray(body.tools) ? body.tools.length : 0,
        image_count: found.count,
        image_chars: found.chars,
        prompt_hash: prompt ? await this.remember('prompt', prompt) : null,
        prompt_chars: prompt.length,
        tools_hash: tools ? await this.remember('tools', tools) : null,
        request_text: this.keepsContent && kept !== undefined ? clip(typeof kept === 'string' ? kept : JSON.stringify(kept), this.options.maxChars) : null
      })
    } catch (error) { console.error('[request-log] A request could not be described:', error instanceof Error ? error.message : error) }
  }

  /** Records the request's other fields as they go to OpenAI, after the server set its own. */
  params(body: Record<string, unknown>): void {
    const rest = Object.fromEntries(Object.entries(body).filter(([key]) => !DESCRIBED.includes(key)))
    this.set({ params_json: clip(JSON.stringify(rest), PARAMS_MAX_CHARS) })
  }

  /** The reply's output as it is stored: JSON, cut to length, or nothing when no text is kept. */
  replyText(output: unknown): string | null {
    if (!this.keepsContent || output === undefined || output === null) return null
    return clip(typeof output === 'string' ? output : JSON.stringify(output), this.options.maxChars)
  }

  private async remember(kind: string, text: string): Promise<string> {
    const hash = await sha256(text)
    if (this.keepsContent) this.prompts.push({ hash, kind, chars: text.length, text: clip(text, this.options.maxChars) })
    return hash
  }

  /**
   * Writes the row as it stands with these fields: the whole row the first time, how it ended after
   * that. Returns once it is written; never rejects.
   */
  save(fields: RequestFields, now: number): Promise<void> {
    if (typeof fields.error_message === 'string') fields = { ...fields, error_message: fields.error_message.slice(0, ERROR_MAX_CHARS) }
    this.set(fields)
    const row = { ...this.row }
    const prompts = this.prompts.splice(0)
    const first = !this.inserted
    this.inserted = true
    this.queue = this.queue.then(() => this.write(row, prompts, first, now))
      .catch(error => console.error('[request-log] A request could not be recorded:', error instanceof Error ? error.message : error))
    if (row.outcome !== 'running' && this.options.emit) {
      const facts = Object.fromEntries(Object.entries(row).filter(([column]) => !LONG_COLUMNS.includes(column)))
      this.options.emit(JSON.stringify({ event: 'request', ...facts }))
    }
    return this.queue
  }

  private async write(row: RequestFields, prompts: RequestLog['prompts'], first: boolean, now: number): Promise<void> {
    const value = (column: Column) => row[column] ?? null
    if (!first) {
      // A request charged its reserve keeps that charge: it is what the account really paid.
      await this.db.prepare(`UPDATE requests SET ${RESULT_COLUMNS.map(column => `${column} = ${column === 'response_text' ? UNLESS_DELETED : '?'}`).join(', ')}, charged_micros = CASE WHEN unsettled = 1 THEN charged_micros ELSE ? END WHERE id = ?`)
        .bind(...RESULT_COLUMNS.map(value), value('charged_micros'), this.id).run()
      return
    }
    const columns: Column[] = [...REQUEST_COLUMNS, ...RESULT_COLUMNS, 'charged_micros']
    const statements: Statement[] = prompts.map(prompt => this.db.prepare(
      `INSERT INTO prompts (hash, kind, first_seen_at, last_seen_at, chars, text) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (hash) DO UPDATE SET last_seen_at = excluded.last_seen_at, uses = uses + 1`
    ).bind(prompt.hash, prompt.kind, now, now, prompt.chars, prompt.text))
    statements.push(this.db.prepare(`INSERT INTO requests (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).bind(...columns.map(value)))
    await this.db.batch(statements)
  }
}

const DAY_MS = 86_400_000

/** Empties request and reply text older than the time it is kept for, and forgets prompts no request has used since. */
export async function pruneContent(db: Database, contentDays: number, now: number): Promise<void> {
  const before = now - contentDays * DAY_MS
  await db.batch([
    db.prepare('UPDATE requests SET request_text = NULL, response_text = NULL WHERE created_at < ? AND (request_text IS NOT NULL OR response_text IS NOT NULL)').bind(before),
    db.prepare('DELETE FROM prompts WHERE last_seen_at < ?').bind(before)
  ])
}
