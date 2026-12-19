import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTracingDisabled } from '@openai/agents'
import { responsesStream } from './fake-responses'
import ffmpeg from 'ffmpeg-static'
import { afterEach, expect, it, vi } from 'vitest'
import { AnalysisService } from '../src/main/analysis'
import { OpenAIAccess } from '../src/main/openai-access'
import { AppDatabase } from '../src/main/database'
import { checkPrompt } from '../src/main/annotation-tool'
import { jpegSize, stillAnnotationSvg, stillAnnotationsSchema, type StillAnnotation } from '../src/shared/still-annotations'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  roots.splice(0).forEach(root => removeTemp(root))
})

const grip: StillAnnotation[] = [
  { type: 'circle', center: { x: 0.5, y: 0.25 }, radius: 0.05, label: 'Collar grip', actor: 'you' },
  { type: 'arrow', from: { x: 0.1, y: 0.9 }, to: { x: 0.4, y: 0.6 }, motion: true, actor: 'opponent' },
  { type: 'box', x: 0.6, y: 0.5, width: 0.3, height: 0.4, label: 'Knee line' },
  { type: 'label', at: { x: 0.5, y: 0.5 }, text: 'Hips <square> & "low"' },
]

it('accepts frame-relative marks and rejects coordinates outside the frame', () => {
  expect(stillAnnotationsSchema.parse(grip)).toHaveLength(4)
  expect(stillAnnotationsSchema.safeParse([{ type: 'circle', center: { x: 1.2, y: 0.5 }, radius: 0.1 }]).success).toBe(false)
  expect(stillAnnotationsSchema.safeParse([]).success).toBe(false)
  expect(stillAnnotationsSchema.safeParse(Array.from({ length: 9 }, () => grip[0])).success).toBe(false)
})

it('draws marks in frame pixels, colours athletes and escapes label text', () => {
  const svg = stillAnnotationSvg(grip, 640, 360)
  expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 640 360" preserveAspectRatio="xMidYMid meet"/)
  expect(svg).toContain('<circle cx="320" cy="90" r="32"')
  expect(svg).toContain('<rect x="384" y="180" width="192" height="144"')
  expect(svg).toContain('stroke-dasharray')
  expect(svg).toContain('#4DB8FF')
  expect(svg).toContain('#FF9A4D')
  expect(svg).toContain('Hips &lt;square&gt; &amp; &quot;low&quot;')
  expect(svg).not.toContain('<square>')
  // The same marks scale with the frame.
  expect(stillAnnotationSvg(grip, 1280, 720)).toContain('<circle cx="640" cy="180" r="64"')
})

it('keeps rings inside the frame, still around the point they were centred on', () => {
  const ring = (svg: string) => { const m = svg.match(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/)!; return { x: Number(m[1]), y: Number(m[2]), r: Number(m[3]) } }
  // A foot at the very top of the frame, from a real answer: the ring was cut off.
  const edge = ring(stillAnnotationSvg([{ type: 'circle', center: { x: 0.57, y: 0.04 }, radius: 0.055, label: 'Free foot', actor: 'you' }], 640, 360))
  expect(edge).toEqual({ x: 364.8, y: 39.2, r: 35.2 })
  // The halo (4 units) stays inside, and the original point stays inside the ring.
  expect(edge.y - edge.r).toBeGreaterThanOrEqual(4)
  expect(Math.hypot(edge.x - 364.8, edge.y - 14.4)).toBeLessThan(edge.r)
  // A ring larger than the frame shrinks to fit its height.
  expect(ring(stillAnnotationSvg([{ type: 'circle', center: { x: 0.5, y: 0.5 }, radius: 0.5 }], 640, 360))).toEqual({ x: 320, y: 180, r: 176 })
})

it('moves labels of marks drawn close together apart', () => {
  const close: StillAnnotation[] = [
    { type: 'circle', center: { x: 0.45, y: 0.42 }, radius: 0.055, label: 'Right hand', actor: 'you' },
    { type: 'circle', center: { x: 0.49, y: 0.47 }, radius: 0.055, label: 'Left hand', actor: 'you' },
  ]
  const baselines = [...stillAnnotationSvg(close, 960, 540).matchAll(/<text x="[\d.]+" y="([\d.]+)"/g)].map(match => Number(match[1]))
  expect(baselines).toHaveLength(2)
  // One label line is 17 × 1.25 units at a 640-wide frame, scaled to 960.
  expect(Math.abs(baselines[0] - baselines[1])).toBeGreaterThanOrEqual(17 * 1.5 * 1.25 - 0.1)
})

it('asks for the plain frame once no corrections are left', () => {
  const check = checkPrompt('E9', 'E4', [{ type: 'arrow', from: { x: 0.1, y: 0.1 }, to: { x: 0.5, y: 0.5 }, label: 'Free foot' }, { type: 'label', at: { x: 0.5, y: 0.1 }, text: 'Hips square' }], 0)
  expect(check).toContain('1. arrow "Free foot"')
  expect(check).toContain('2. text label "Hips square"')
  expect(check).toContain('show the plain frame E4')
  expect(check).not.toContain('call annotate_still again')
})

it('draws nothing for malformed stored marks', () => {
  expect(stillAnnotationSvg([{ type: 'scribble' }], 640, 360)).toBe('')
  expect(stillAnnotationSvg(undefined, 640, 360)).toBe('')
  expect(stillAnnotationSvg(grip, 0, 360)).toBe('')
})

it('reads the pixel size of a JPEG frame', () => {
  const jpeg = execFileSync(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'])
  expect(jpegSize(jpeg)).toEqual({ width: 96, height: 64 })
  expect(jpegSize(Buffer.from('not a jpeg'))).toBeNull()
})

it('lets the analyst mark up an inspected still, see the result and show it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-annotate-'))
  roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const instructional = db.createInstructional('Demonstration')
  const sourcePath = join(root, 'demo.mp4')
  execFileSync(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64:r=10:d=2', sourcePath])
  const video = db.createVideo({ instructionalId: instructional.id, title: 'Part 1', sourcePath, sourceSize: 1, sourceMtimeMs: 1 })
  const session = db.createSession()
  const marks = [{ type: 'circle', center: { x: 0.5, y: 0.5 }, radius: 0.1, label: 'Grip', actor: 'you' }]
  const calls: Array<{ name: string; arguments: unknown }> = [
    { name: 'inspect_visual_range', arguments: { videoId: video.id, startMs: 1000, endMs: 1000 } },
    { name: 'annotate_still', arguments: { frameId: 'E9', annotations: marks } },
    { name: 'annotate_still', arguments: { frameId: 'E1', annotations: marks } },
    { name: 'annotate_still', arguments: { frameId: 'E2', annotations: marks } },
  ]
  const answer = '[clip:E2|The collar grip]'
  type OutputPart = { type: string; image_url?: string; text?: string }
  const requests: Array<{ input: Array<{ type: string; output?: string | OutputPart[] }> }> = []
  setTracingDisabled(true)
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)))
    const id = `resp_${requests.length}`
    const next = calls[requests.length - 1]
    const message = { id: 'msg_test', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: answer, annotations: [] }] }
    const call = next && { id: `fc_${requests.length}`, type: 'function_call', status: 'completed', call_id: `call_${requests.length}`, name: next.name, arguments: JSON.stringify(next.arguments) }
    return responsesStream({ id, output: [call ?? message], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } })
  })
  const rendered: StillAnnotation[][] = []
  const render = async (jpeg: Buffer, annotations: StillAnnotation[]) => { rendered.push(annotations); return jpeg }
  const result = await new AnalysisService(db, new OpenAIAccess(() => 'test-key'), render).answer(session.id, 'Show me where his grip is.', () => {}, () => {}, () => {})

  const output = (index: number) => requests[index].input.filter(item => item.type === 'function_call_output').at(-1)!.output!
  const text = (index: number) => { const out = output(index); return typeof out === 'string' ? out : out.map(part => part.text ?? '').join('\n') }
  expect(text(2)).toContain('not a still from inspect_visual_range')
  const accepted = output(3)
  if (!Array.isArray(accepted)) throw new Error('Expected the annotated image back')
  expect(accepted.find(part => part.type === 'input_text')?.text).toBe('Annotated still E2.')
  expect(accepted.find(part => part.type === 'input_image')?.image_url).toMatch(/^data:image\/jpeg;base64,/)
  // The marks come back with an explicit request to check each one against the image.
  expect(accepted.map(part => part.type)).toEqual(['input_text', 'input_image', 'input_text'])
  const check = accepted.at(-1)!.text!
  expect(check).toContain('1. ring "Grip"')
  expect(check).toContain('call annotate_still again with frameId E1')
  expect(text(4)).toContain('already annotated')
  expect(rendered).toHaveLength(1)

  expect(result.text).toBe('[▶](citation:E2)')
  expect(result.citations).toEqual([expect.objectContaining({ id: 'E2', kind: 'visual', videoId: video.id, startMs: 1000, label: 'The collar grip', annotations: marks })])
  db.addMessage(session.id, 'assistant', result.text, result.citations)
  expect(db.messages(session.id).at(-1)!.citations[0].annotations).toEqual(marks)
})
