// One request to OpenAI's Responses API, streamed only so that a long think does not look like a dead
// connection. Failures are thrown in the shape classifyOpenAIError reads (openai-failure.ts).

type Failure = { code?: string | null; type?: string; message?: string }
function failure(status: number | undefined, body: Failure | null | undefined, headers?: Headers): Error {
  return Object.assign(new Error(body?.message ?? `OpenAI answered with HTTP ${status ?? 'an error'}`), { ...(status === undefined ? {} : { status }), error: body ?? undefined, headers })
}

export async function streamResponse<T>(url: string, apiKey: string, body: object, signal?: AbortSignal): Promise<T> {
  const answer = await fetch(url, { method: 'POST', signal, headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, stream: true }) })
  if (!answer.ok || !answer.body) throw failure(answer.status, (await answer.json().catch(() => null) as { error?: Failure } | null)?.error, answer.headers)
  let left = ''
  const reader = answer.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      left += value.replaceAll('\r', '')
      for (let end = left.indexOf('\n\n'); end >= 0; end = left.indexOf('\n\n')) {
        const data = left.slice(0, end).split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n')
        left = left.slice(end + 2)
        if (!data.startsWith('{')) continue
        const event = JSON.parse(data) as { type?: string; response?: T & { error?: Failure | null }; error?: Failure } & Failure
        if (event.type === 'response.completed' || event.type === 'response.incomplete') return event.response as T
        // Reported in the middle of an answer that began well, so there is no HTTP status to go by.
        const problem = event.type === 'response.failed' ? event.response?.error ?? {} : event.type === 'error' ? event.error ?? event : null
        if (problem) throw failure(!problem.code || problem.code === 'server_error' ? 500 : undefined, problem)
      }
    }
  } finally { void reader.cancel().catch(() => undefined) }
  throw new Error('Connection error: the answer broke off before its end.')
}
