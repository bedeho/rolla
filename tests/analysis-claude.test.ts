import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnalysisService, providerOptions } from '../src/main/analysis'
import { OpenAIAccess } from '../src/main/openai-access'
import { AppDatabase } from '../src/main/database'
import { classifyOpenAIError } from '../src/shared/openai-failure'
import { toModelOutput } from '../src/main/agent-tools'

// The analysis agent runs on the AI SDK, so the same code can answer with Claude. These tests fake
// Anthropic's Messages API at the fetch level: no request leaves the machine.

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

type Block = { type: 'thinking'; signature: string } | { type: 'tool_use'; id: string; name: string; input: object } | { type: 'text'; text: string }
interface Usage { input_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number; output_tokens: number }

/** A Messages API reply as the event stream Anthropic sends. */
function messagesStream(id: string, blocks: Block[], usage: Usage): Response {
  const events: object[] = [{ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } }]
  blocks.forEach((block, index) => {
    if (block.type === 'thinking') {
      events.push({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } })
      events.push({ type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: block.signature } })
    } else if (block.type === 'tool_use') {
      events.push({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } })
      events.push({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })
    } else {
      events.push({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } })
      events.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } })
    }
    events.push({ type: 'content_block_stop', index })
  })
  const stop = blocks.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn'
  events.push({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } })
  events.push({ type: 'message_stop' })
  return new Response(events.map(event => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
}

const anthropicError = (status: number, type: string, message: string) =>
  new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status, headers: { 'Content-Type': 'application/json' } })

function library() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-claude-'))
  roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const instructional = db.createInstructional('Demonstration')
  const sourcePath = join(root, 'demo.mp4')
  const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath, sourceSize: 1, sourceMtimeMs: 1 })
  return { db, video, sourcePath, session: db.createSession() }
}

type Sent = { url: string; headers: Headers; body: { model: string; messages: Array<{ role: string; content: Array<Record<string, unknown>> }>; [key: string]: unknown } }

function recordRequests(answer: (count: number) => Response) {
  const sent: Sent[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    sent.push({ url: request.url, headers: request.headers, body: JSON.parse(await request.text()) })
    return answer(sent.length)
  }))
  return sent
}

describe('analysis with Claude', () => {
  it('sends stills to Claude as images in tool results, replays its thinking, and sums usage', async () => {
    const { db, video, sourcePath, session } = library()
    execFileSync(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', "color=red:s=96x64:r=10:d=2,drawbox=color=blue:t=fill:enable='gte(t,1)'", sourcePath])
    const usage = (input: number, read: number, output: number): Usage => ({ input_tokens: input, cache_creation_input_tokens: 100, cache_read_input_tokens: read, output_tokens: output })
    const sent = recordRequests(count => count === 1
      ? messagesStream('msg_1', [
          { type: 'thinking', signature: 'sig-from-step-1' },
          { type: 'text', text: 'Let me look at the frames.' },
          { type: 'tool_use', id: 'toolu_1', name: 'inspect_visual_range', input: { videoId: video.id.slice(0, 8), startMs: 500, endMs: 1500 } },
        ], usage(50, 0, 30))
      : messagesStream('msg_2', [{ type: 'text', text: '[clip:E2|See the change]' }], usage(20, 900, 10)))

    const shown: string[] = []
    const service = new AnalysisService(db, new OpenAIAccess(() => null, undefined, null, () => 'sk-ant-test'))
    const result = await service.answer(session.id, 'Show me just a still of the change.', delta => shown.push(delta), () => {}, value => shown.push(`<replace:${value}>`), 'claude-sonnet-5-5', 'high')

    expect(sent).toHaveLength(2)
    expect(sent[0].url).toBe('https://api.anthropic.com/v1/messages')
    expect(sent[0].headers.get('x-api-key')).toBe('sk-ant-test')
    expect(sent[0].body).toMatchObject({
      model: 'claude-sonnet-5-5',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      cache_control: { type: 'ephemeral' },
      fallbacks: 'default',
    })
    expect(sent[0].body.max_tokens).toBeGreaterThan(0)

    // The second request replays step one unchanged, thinking signature included, then the stills.
    const [, assistant, toolResults] = sent[1].body.messages
    expect(assistant.content[0]).toMatchObject({ type: 'thinking', signature: 'sig-from-step-1' })
    expect(assistant.content.at(-1)).toMatchObject({ type: 'tool_use', id: 'toolu_1', name: 'inspect_visual_range' })
    const toolResult = toolResults.content.find(block => block.type === 'tool_result') as { tool_use_id: string; content: Array<{ type: string; text?: string; source?: { type: string; media_type: string; data: string } }> }
    expect(toolResult.tool_use_id).toBe('toolu_1')
    expect(toolResult.content.filter(part => part.type === 'text').map(part => part.text)).toEqual(expect.arrayContaining(['E1 · 500 ms', 'E2 · 1000 ms', 'E3 · 1500 ms']))
    const images = toolResult.content.filter(part => part.type === 'image')
    expect(images).toHaveLength(3)
    const colors = images.map(({ source }) => {
      expect(source).toMatchObject({ type: 'base64', media_type: 'image/jpeg' })
      const rgb = execFileSync(ffmpeg!, ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: Buffer.from(source!.data, 'base64') })
      return rgb[0] > rgb[2] ? 'red' : 'blue'
    })
    expect(colors).toEqual(['red', 'blue', 'blue'])

    // The words before the tool call were shown while they streamed, then cleared for the answer.
    expect(shown.join('')).toContain('Let me look at the frames.<replace:>[clip:E2|See the change]')
    expect(result.text).toBe('[▶](citation:E2)')
    expect(result.citations).toEqual([expect.objectContaining({ kind: 'visual', videoId: video.id, startMs: 1000, endMs: 1000 })])

    // Input counts include cache writes and reads, as OpenAI's do, because both are billed.
    const [turn] = db.turns(session.id)
    expect(turn).toMatchObject({ status: 'completed', model: 'claude-sonnet-5-5', inputTokens: 50 + 100 + 20 + 100 + 900, outputTokens: 40, responseId: 'msg_2' })
  })

  it('asks for an Anthropic key before sending anything', async () => {
    const { db, session } = library()
    const sent = recordRequests(() => anthropicError(500, 'api_error', 'unexpected'))
    const service = new AnalysisService(db, new OpenAIAccess(() => 'sk-openai'))
    await expect(service.answer(session.id, 'Hi', () => {}, () => {}, () => {}, 'claude-opus-5-5')).rejects.toThrow(/need an Anthropic key/)
    expect(sent).toHaveLength(0)
    expect(db.turns(session.id)).toHaveLength(0)
  })

  it('names the Claude title model for titles of Claude sessions', async () => {
    const { db } = library()
    const sent = recordRequests(() => messagesStream('msg_t', [{ type: 'text', text: 'Knee slide entries.' }], { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 3 }))
    // generateText does not stream, so answer with a plain message for it.
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init)
      sent.push({ url: request.url, headers: request.headers, body: JSON.parse(await request.text()) })
      return new Response(JSON.stringify({ id: 'msg_t', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'Knee slide entries.' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 3 } }), { headers: { 'Content-Type': 'application/json' } })
    }))
    const service = new AnalysisService(db, new OpenAIAccess(() => null, undefined, null, () => 'sk-ant-test'))
    expect(await service.titleFor('How do I enter the knee slide?', 'claude-sonnet-5-5')).toBe('Knee slide entries')
    expect(sent[0].body).toMatchObject({ model: 'claude-haiku-5-5', output_config: { effort: 'low' } })
    expect(sent[0].body.fallbacks).toBeUndefined()
  })

  it('retries an overloaded Claude, and sorts its errors like OpenAI ones', async () => {
    const { db, session } = library()
    const sent = recordRequests(count => count === 1
      ? anthropicError(529, 'overloaded_error', 'Overloaded')
      : messagesStream('msg_1', [{ type: 'text', text: 'Mount first.' }], { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 3 }))
    const statuses: string[] = []
    const service = new AnalysisService(db, new OpenAIAccess(() => null, undefined, null, () => 'sk-ant-test'))
    const result = await service.answer(session.id, 'Hi', () => {}, status => statuses.push(status), () => {}, 'claude-sonnet-5-5')
    expect(sent).toHaveLength(2)
    expect(result.text).toBe('Mount first.')
    expect(statuses).toContainEqual(expect.stringMatching(/^Claude did not answer\. Trying again \(1 of 4\)/))

    const failure = async (response: Response) => {
      recordRequests(() => response.clone())
      const error = await service.answer(session.id, 'Hi', () => {}, () => {}, () => {}, 'claude-sonnet-5-5').catch(caught => caught)
      return classifyOpenAIError(error).kind
    }
    expect(await failure(anthropicError(401, 'authentication_error', 'invalid x-api-key'))).toBe('key-rejected')
    expect(await failure(anthropicError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'))).toBe('no-credit')
    expect(await failure(anthropicError(404, 'not_found_error', 'model: claude-sonnet-5-5'))).toBe('model-unavailable')
  })
})

describe('provider settings', () => {
  it('sets effort for OpenAI, and effort, adaptive thinking, caching and fallbacks for Claude', () => {
    expect(providerOptions('gpt-5.6-terra', 'xhigh')).toEqual({ openai: { reasoningEffort: 'xhigh' } })
    expect(providerOptions('claude-opus-5-5', 'max')).toEqual({ anthropic: { thinking: { type: 'adaptive' }, effort: 'max', cacheControl: { type: 'ephemeral' }, fallbacks: 'default' } })
    expect(providerOptions('claude-haiku-5-5', 'low')).not.toHaveProperty('anthropic.fallbacks')
  })

  it('turns tool text and JPEGs into AI SDK content, with the OpenAI detail on each image', () => {
    expect(toModelOutput('plain')).toEqual({ type: 'text', value: 'plain' })
    expect(toModelOutput([{ type: 'text', text: 'E1' }, { type: 'image', jpeg: Buffer.from('jpeg'), detail: 'low' }])).toEqual({
      type: 'content',
      value: [
        { type: 'text', text: 'E1' },
        { type: 'file', mediaType: 'image/jpeg', data: { type: 'data', data: Buffer.from('jpeg').toString('base64') }, providerOptions: { openai: { imageDetail: 'low' } } },
      ],
    })
  })
})
