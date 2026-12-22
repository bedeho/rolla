import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTracingDisabled } from '@openai/agents'
import { afterEach, expect, it, vi } from 'vitest'
import { AnalysisService } from '../src/main/analysis'
import { OpenAIAccess } from '../src/main/openai-access'
import { AppDatabase } from '../src/main/database'
import { responsesStream } from './fake-responses'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  roots.splice(0).forEach(root => removeTemp(root))
})

// Free credit is charged per token, so the counts stored for an answer must be the API's own,
// summed over every request: each tool-call turn, the final answer and (flow-chart-maker.test.ts) a chart's own.
// Answers stored before November 2026 hold a length/4 estimate of the question and answer instead.
it('stores the summed API usage of every request an answer makes, cached input included', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-usage-'))
  roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const session = db.createSession()
  const message = (text: string) => ({ id: 'msg_test', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] })
  const call = (n: number) => ({ id: `fc_${n}`, type: 'function_call', status: 'completed', call_id: `call_${n}`, name: 'list_instructionals', arguments: '{}' })
  const replies: Array<{ output: object; text?: string; usage: object }> = [
    { output: call(1), usage: { input_tokens: 3000, input_tokens_details: { cached_tokens: 2800 }, output_tokens: 40, output_tokens_details: { reasoning_tokens: 30 }, total_tokens: 3040 } },
    { output: call(2), usage: { input_tokens: 5200, input_tokens_details: { cached_tokens: 3000 }, output_tokens: 60, output_tokens_details: { reasoning_tokens: 50 }, total_tokens: 5260 } },
    { output: message('Mount comes first.'), text: 'Mount comes first.', usage: { input_tokens: 7500, input_tokens_details: { cached_tokens: 0 }, output_tokens: 500, output_tokens_details: { reasoning_tokens: 100 }, total_tokens: 8000 } },
  ]
  let requests = 0
  setTracingDisabled(true)
  vi.stubGlobal('fetch', async () => {
    const reply = replies[requests++]
    return responsesStream({ id: `resp_${requests}`, output: [reply.output as never], usage: reply.usage })
  })

  const service = new AnalysisService(db, new OpenAIAccess(() => 'test-key'))
  const result = await service.answer(session.id, 'Which mount escape comes first?', () => {}, () => {}, () => {})

  expect(requests).toBe(3)
  expect(result.text).toBe('Mount comes first.')
  const [turn] = db.turns(session.id)
  expect(turn).toMatchObject({ status: 'completed', inputTokens: 15700, outputTokens: 600, totalTokens: 16300, responseId: 'resp_3' })
})
