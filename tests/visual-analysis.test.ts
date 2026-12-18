import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RunContext, setTracingDisabled } from '@openai/agents'
import ffmpeg from 'ffmpeg-static'
import { afterEach, expect, it, vi } from 'vitest'
import { AnalysisService } from '../src/main/analysis'
import { OpenAIAccess } from '../src/main/openai-access'
import { AppDatabase } from '../src/main/database'
import { browseStoryboardTool, inspectVisualRangeTool, storyboardTimes } from '../src/main/visual-tool'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  roots.splice(0).forEach(root => removeTemp(root))
})

function library() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-frames-'))
  roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const instructional = db.createInstructional('Demonstration')
  const sourcePath = join(root, 'demo.mp4')
  const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath, sourceSize: 1, sourceMtimeMs: 1 })
  return { db, video, sourcePath }
}

it('sends decoded JPEGs and resolves the selected still as the entire reply', async () => {
  const { db, video, sourcePath } = library()
  execFileSync(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', "color=red:s=96x64:r=10:d=2,drawbox=color=blue:t=fill:enable='gte(t,1)'", sourcePath])
  const session = db.createSession()
  const answer = '[clip:E2|See the change]'
  type OutputPart = { type: string; image_url?: string; text?: string; detail?: string }
  const requests: Array<{ input: Array<{ type: string; output?: string | OutputPart[] }> }> = []
  setTracingDisabled(true)
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)))
    const id = `resp_${requests.length}`
    const catalogue = requests.length === 1
    const call = {
      id: `fc_${requests.length}`, type: 'function_call', status: 'completed', call_id: `call_${requests.length}`,
      name: catalogue ? 'list_parts' : 'inspect_visual_range',
      arguments: JSON.stringify(catalogue ? { instructionalIds: [video.instructionalId.slice(0, 8)] } : { videoId: video.id.slice(0, 8), startMs: 500, endMs: 1500 }),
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
  const service = new AnalysisService(db, new OpenAIAccess(() => 'test-key'))
  const result = await service.answer(session.id, 'Show me just a still of the change.', () => {}, () => {}, () => {})
  expect(requests).toHaveLength(3)
  const catalogueOutput = requests[1].input.find(item => item.type === 'function_call_output')!.output!
  if (typeof catalogueOutput !== 'string') throw new Error('Missing catalogue output')
  expect(catalogueOutput).toContain(`${video.id.slice(0, 8)} | Part 1 | length unknown | no transcript; locate moments with browse_storyboard`)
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
  expect(result.text).toBe('[▶](citation:E2)')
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

const colorOf = (dataUrl: string) => {
  const rgb = execFileSync(ffmpeg!, ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: Buffer.from(dataUrl.split(',')[1], 'base64') })
  const channels = { red: rgb[0], green: rgb[1], blue: rgb[2] }
  return Object.entries(channels).sort((a, b) => b[1] - a[1])[0][0]
}

it('spreads storyboard samples evenly and no closer than half a second', () => {
  expect(storyboardTimes(0, 10_000, 4)).toEqual([1250, 3750, 6250, 8750])
  expect(storyboardTimes(0, 1200, 16)).toEqual([300, 900])
  expect(storyboardTimes(5000, 5000, 16)).toEqual([5000])
})

it('browses low-detail thumbnails, reusing stored storyboard frames and enforcing a budget', async () => {
  const { db, video, sourcePath } = library()
  execFileSync(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', "color=red:s=96x64:r=10:d=20,drawbox=color=blue:t=fill:enable='gte(t,10)'", sourcePath])
  db.updateVideo(video.id, { durationMs: 20_000 })
  const storedPath = join(roots[0], 'storyboard-v1-700.jpg')
  execFileSync(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=96x64', '-frames:v', '1', storedPath])
  db.replaceVisualFrames(video.id, [{ timestampMs: 700, path: storedPath, width: 96, height: 64, fingerprint: 'test', version: 1, sceneScore: null }])
  const tool = browseStoryboardTool({ database: db, trace: async (_name, _args, fn) => fn(), onStatus: () => {} })
  const browse = async (input: object) => await tool.invoke(new RunContext(), JSON.stringify({ videoId: video.id, ...input })) as unknown as Array<{ type: string; text?: string; image?: string; detail?: string }>

  const whole = await browse({})
  const labels = whole.filter(part => part.type === 'text').map(part => part.text)
  const images = whole.filter(part => part.type === 'image')
  expect(images).toHaveLength(16)
  expect(images.every(part => part.detail === 'low')).toBe(true)
  expect(labels[0]).toBe('Storyboard · 700 ms')
  expect(labels[1]).toBe('Storyboard · 1875 ms')
  expect(images.map(part => colorOf(part.image!))).toEqual(['green', ...Array(7).fill('red'), ...Array(8).fill('blue')])

  const narrow = await browse({ startMs: 9000, endMs: 11_000 })
  expect(narrow.filter(part => part.type === 'text').map(part => part.text)).toEqual(['Storyboard · 9250 ms', 'Storyboard · 9750 ms', 'Storyboard · 10250 ms', 'Storyboard · 10750 ms'])

  expect((await browse({})).filter(part => part.type === 'image')).toHaveLength(16)
  const last = await browse({})
  expect(last.filter(part => part.type === 'image')).toHaveLength(12)
  expect(last.at(-1)).toEqual({ type: 'text', text: expect.stringContaining('limit') })
  expect(await browse({})).toEqual([{ type: 'text', text: expect.stringContaining('limit') }])
}, 30_000) // runs ffmpeg several times, which takes longer than Vitest's 5 seconds on the Intel Mac runners

it('gives text-only storyboard feedback for missing sources and invalid ranges', async () => {
  const { db, video } = library()
  const tool = browseStoryboardTool({ database: db, trace: async (_name, _args, fn) => fn(), onStatus: () => {} })
  const browse = (input: object) => tool.invoke(new RunContext(), JSON.stringify(input))
  expect(await browse({ videoId: video.id })).toEqual([{ type: 'text', text: expect.stringContaining('no known length') }])
  db.updateVideo(video.id, { durationMs: 2000 })
  expect(await browse({ videoId: video.id, startMs: 2500 })).toEqual([{ type: 'text', text: expect.stringContaining('outside') }])
  expect(await browse({ videoId: video.id, startMs: 1000, endMs: 500 })).toEqual([{ type: 'text', text: expect.stringContaining('end') }])
  expect(await browse({ videoId: '/some/file' })).toEqual([{ type: 'text', text: expect.stringContaining('library') }])
})
