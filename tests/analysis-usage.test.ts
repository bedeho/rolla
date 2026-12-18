import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTracingDisabled } from '@openai/agents'
import { afterEach, expect, it, vi } from 'vitest'
import { AnalysisService } from '../src/main/analysis'
import { OpenAIAccess } from '../src/main/openai-access'
import { AppDatabase } from '../src/main/database'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  roots.splice(0).forEach(root => removeTemp(root))
})

// Free credit is charged per token, so the counts stored for an answer must be the API's own,
// summed over every request: each tool-call turn, the final answer and the diagram repair run.
// Answers stored before November 2026 hold a length/4 estimate of the question and answer instead.
it('stores the summed API usage of every request an answer makes, cached input included', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-usage-'))
  roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const session = db.createSession()
  const message = (text: string) => ({ id: 'msg_test', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] })
  const call = (n: number) => ({ id: `fc_${n}`, type: 'function_call', status: 'completed', call_id: `call_${n}`, name: 'list_instructionals', arguments: '{}' })
  // A diagram state without a clip marker fails validation and makes answer() run a repair.
  const unrepaired = '```mermaid\nflowchart TD\n  A["Mount"]\n```'
  const replies: Array<{ output: object; text?: string; usage: object }> = [
    { output: call(1), usage: { input_tokens: 3000, input_tokens_details: { cached_tokens: 2800 }, output_tokens: 40, output_tokens_details: { reasoning_tokens: 30 }, total_tokens: 3040 } },
    { output: call(2), usage: { input_tokens: 5200, input_tokens_details: { cached_tokens: 3000 }, output_tokens: 60, output_tokens_details: { reasoning_tokens: 50 }, total_tokens: 5260 } },
    { output: message(unrepaired), text: unrepaired, usage: { input_tokens: 6100, input_tokens_details: { cached_tokens: 5000 }, output_tokens: 900, output_tokens_details: { reasoning_tokens: 400 }, total_tokens: 7000 } },
    { output: message('Mount comes first.'), text: 'Mount comes first.', usage: { input_tokens: 7500, input_tokens_details: { cached_tokens: 0 }, output_tokens: 500, output_tokens_details: { reasoning_tokens: 100 }, total_tokens: 8000 } },
  ]
  let requests = 0
  setTracingDisabled(true)
  vi.stubGlobal('fetch', async () => {
    const reply = replies[requests++]
    const response = { id: `resp_${requests}`, status: 'completed', output: [reply.output], usage: reply.usage }
    const { text } = reply
    const events = [
      ...(text ? [{ type: 'response.output_text.delta', item_id: 'msg_test', output_index: 0, delta: text }] : []),
      { type: 'response.completed', response },
    ]
    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  })

  const service = new AnalysisService(db, new OpenAIAccess(() => 'test-key'))
  const result = await service.answer(session.id, 'Draw the mount escapes.', () => {}, () => {}, () => {})

  expect(requests).toBe(4)
  expect(result.text).toBe('Mount comes first.')
  const [turn] = db.turns(session.id)
  expect(turn).toMatchObject({ status: 'completed', inputTokens: 21800, outputTokens: 1500, totalTokens: 23300, responseId: 'resp_4' })
})
