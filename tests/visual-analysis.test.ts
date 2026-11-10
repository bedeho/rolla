import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RunContext, setTracingDisabled } from '@openai/agents'
import ffmpeg from 'ffmpeg-static'
import { afterEach, expect, it, vi } from 'vitest'
import { AnalysisService } from '../src/main/analysis'
import { AppDatabase } from '../src/main/database'
import { inspectVisualRangeTool } from '../src/main/visual-tool'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }))
})

function library() {
  const root = mkdtempSync(join(tmpdir(), 'bjj-frames-'))
  roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const instructional = db.createInstructional('Demonstration')
  const sourcePath = join(root, 'demo.mp4')
  const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath, sourceSize: 1, sourceMtimeMs: 1 })
  return { db, video, sourcePath }
}

it('sends decoded JPEGs as image inputs in the chat tool loop and links the chosen moment', async () => {
  const { db, video, sourcePath } = library()
  execFileSync(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', "color=red:s=96x64:r=10:d=2,drawbox=color=blue:t=fill:enable='gte(t,1)'", sourcePath])
  const session = db.createSession()
  const answer = 'The background changes [clip:E2|See the change].'
  type OutputPart = { type: string; image_url?: string; text?: string; detail?: string }
  const requests: Array<{ input: Array<{ type: string; output?: string | OutputPart[] }> }> = []
  setTracingDisabled(true)
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)))
    const id = `resp_${requests.length}`
    const catalogue = requests.length === 1
    const call = {
      id: `fc_${requests.length}`, type: 'function_call', status: 'completed', call_id: `call_${requests.length}`,
      name: catalogue ? 'source_catalogue' : 'inspect_visual_range',
      arguments: JSON.stringify(catalogue ? {} : { videoId: video.id, startMs: 500, endMs: 1500 }),
    }
    const message = { id: 'msg_test', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: answer, annotations: [] }] }
    const done = requests.length === 3
    const response = { id, status: 'completed', output: [done ? message : call], usage: { input_tokens: 200, output_tokens: 20, total_tokens: 220 } }
    const events = [
      ...(done ? [{ type: 'response.output_text.delta', item_id: message.id, output_index: 0, delta: answer }] : []),
      { type: 'response.completed', response },
    ]
    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  })
  const service = new AnalysisService(db, () => 'test-key')
  const result = await service.answer(session.id, 'What changes in this passage?', () => {}, () => {}, () => {})
  expect(requests).toHaveLength(3)
  const catalogueOutput = requests[1].input.find(item => item.type === 'function_call_output')!.output!
  if (typeof catalogueOutput !== 'string') throw new Error('Missing catalogue output')
  expect(JSON.parse(catalogueOutput).visualOnlySources).toEqual([{ videoId: video.id, title: 'Part 1', instructional: 'Demonstration', durationMs: null }])
  const parts = requests[2].input.filter(item => item.type === 'function_call_output').at(-1)!.output!
  if (!Array.isArray(parts)) throw new Error('Expected multimodal tool output')
  const colors = parts.filter(part => part.type === 'input_image').map(part => {
    expect(part.detail).toBe('high')
    expect(part.image_url).toMatch(/^data:image\/jpeg;base64,/)
    const jpeg = Buffer.from(part.image_url!.split(',')[1], 'base64')
    const rgb = execFileSync(ffmpeg!, ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: jpeg })
    return rgb[0] > rgb[2] ? 'red' : 'blue'
  })
  expect(colors).toEqual(['red', 'blue', 'blue'])
  expect(parts.filter(part => part.type === 'input_text').map(part => part.text)).toEqual(expect.arrayContaining(['E1 · 500 ms', 'E2 · 1000 ms', 'E3 · 1500 ms']))
  expect(result.text).toContain('[▶](citation:E2)')
  expect(result.citations).toEqual([expect.objectContaining({ kind: 'visual', videoId: video.id, startMs: 1000, endMs: 1000 })])
  const [turn] = db.turns(session.id)
  expect(turn.totalTokens).toBe(660)
  const audit = db.audit(turn.id).find(call => call.name === 'inspect_visual_range')!
  expect(audit.resultSummary).toContain('E2')
  expect(audit.resultSummary).not.toContain('base64')
})

it('gives text-only feedback for missing sources and invalid ranges', async () => {
  const { db, video } = library()
  db.updateVideo(video.id, { durationMs: 2000 })
  const addFrameEvidence = vi.fn()
  const tool = inspectVisualRangeTool({ database: db, addFrameEvidence, trace: async (_name, _args, fn) => fn(), onStatus: () => {} })
  const inspect = (videoId: string, startMs: number, endMs: number) => tool.invoke(new RunContext(), JSON.stringify({ videoId, startMs, endMs }))
  expect(await inspect(video.id, 500, 500)).toEqual([{ type: 'text', text: 'No frame could be decoded at 500 ms.' }])
  expect(await inspect(video.id, 2000, 2500)).toEqual([{ type: 'text', text: expect.stringContaining('outside') }])
  expect(await inspect(video.id, 1000, 500)).toEqual([{ type: 'text', text: expect.stringContaining('end') }])
  expect(await inspect('/some/file', 0, 1)).toEqual([{ type: 'text', text: expect.stringContaining('library') }])
  expect(addFrameEvidence).not.toHaveBeenCalled()
})
