// Fake OpenAI Responses API replies for tests that stub fetch.

type Item = { id: string; type: string; content?: Array<{ type: string; text?: string }>; [key: string]: unknown }

/**
 * A Responses API reply as the stream the real API sends it: `response.created`, then each output
 * item added and done (with its text as deltas, for a message), then `response.completed`.
 */
export function responsesStream(response: { id: string; output: Item[]; usage?: object }, model = 'gpt-5.6-terra'): Response {
  const events: object[] = [{ type: 'response.created', response: { id: response.id, created_at: 0, model } }]
  response.output.forEach((item, index) => {
    const added = item.type === 'function_call' ? { ...item, arguments: '', status: 'in_progress' } : { id: item.id, type: item.type }
    events.push({ type: 'response.output_item.added', output_index: index, item: added })
    for (const part of item.content ?? []) {
      if (part.type === 'output_text') events.push({ type: 'response.output_text.delta', item_id: item.id, output_index: index, delta: part.text })
    }
    events.push({ type: 'response.output_item.done', output_index: index, item })
  })
  events.push({ type: 'response.completed', response: { ...response, status: 'completed', created_at: 0, model } })
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
}
