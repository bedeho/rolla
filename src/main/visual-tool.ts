import { readFile } from 'node:fs/promises'
import { tool, type ToolOutputImage, type ToolOutputText } from '@openai/agents'
import { z } from 'zod'
import type { AppDatabase } from './database'
import { extractAnalysisFrame } from './media'
import type { TranscriptToolOptions } from './transcript-tools'

interface VisualToolOptions {
  database: Pick<AppDatabase, 'getVideo' | 'resolveVideoRef'>
  addFrameEvidence: (videoId: string, timestampMs: number) => string
  trace: TranscriptToolOptions['trace']
  onStatus: (text: string) => void
}

export function inspectVisualRangeTool({ database, addFrameEvidence, trace, onStatus }: VisualToolOptions) {
  let framesRemaining = 12
  return tool({
    name: 'inspect_visual_range',
    description: 'Inspect a detail the transcript leaves unclear or retrieve a still the reader wants to see. Supply a part id (videoId) and the start and end in milliseconds. Each JPEG follows its own frame ID and timestamp. Return [clip:E#|Short heading] with that frame ID to display the image as the answer or beside an explanation. Equal start and end times request a single still. Narrow the interval for a closer look.',
    parameters: z.object({ videoId: z.string(), startMs: z.number().int().nonnegative(), endMs: z.number().int().nonnegative() }),
    execute: async (input) => {
      const { videoId, startMs, endMs } = input
      const content: Array<ToolOutputText | ToolOutputImage> = []
      // Record only the summary in the local tool audit. The SDK receives the
      // image parts themselves and encodes them as Responses API image inputs.
      const summary = await trace('inspect_visual_range', input, async () => {
        const video = findVideo(database, videoId)
        if (!video) return 'That video is not in the instructional library.'
        if (endMs < startMs) return 'The end of the passage must be at or after its start.'
        if (video.durationMs !== null && startMs >= video.durationMs) return 'The passage starts outside this video.'
        if (!framesRemaining) return 'The still-frame limit for this answer has been reached.'
        const end = Math.min(endMs, video.durationMs === null ? endMs : video.durationMs - 1)
        const times = [...new Set([startMs, startMs + Math.round((end - startMs) / 2), end])]
        const selected = times.slice(0, framesRemaining)
        // Reserve before decoding because the SDK can run tool calls concurrently.
        framesRemaining -= selected.length
        onStatus(`Inspecting still frames from ${video.title}`)
        for (const timestampMs of selected) {
          const jpeg = await extractAnalysisFrame(video.sourcePath, timestampMs)
          if (!jpeg) {
            content.push({ type: 'text', text: `No frame could be decoded at ${timestampMs} ms.` })
            continue
          }
          const id = addFrameEvidence(video.id, timestampMs)
          const label = `${id} · ${timestampMs} ms`
          content.push({ type: 'text', text: label }, { type: 'image', image: `data:image/jpeg;base64,${jpeg.toString('base64')}`, detail: 'high' })
        }
        if (selected.length < times.length) content.push({ type: 'text', text: 'The still-frame limit for this answer has been reached.' })
        return content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
      })
      return content.length ? content : [{ type: 'text', text: summary }]
    },
  })
}

interface StoryboardToolOptions {
  database: Pick<AppDatabase, 'getVideo' | 'resolveVideoRef' | 'visualFrames'>
  trace: TranscriptToolOptions['trace']
  onStatus: (text: string) => void
}

export const STORYBOARD_FRAMES_PER_CALL = 16
export const STORYBOARD_FRAMES_PER_ANSWER = 48
const STORYBOARD_MIN_SPACING_MS = 500
const STORYBOARD_MAX_SIDE = 512

/** Evenly spaced sample times at the centre of each slice of the range. */
export function storyboardTimes(startMs: number, endMs: number, limit: number): number[] {
  const count = Math.max(1, Math.min(limit, Math.floor((endMs - startMs) / STORYBOARD_MIN_SPACING_MS)))
  const spacing = (endMs - startMs) / count
  return [...new Set(Array.from({ length: count }, (_, i) => Math.round(startMs + (i + 0.5) * spacing)))]
}

// Coarse-to-fine visual search. Thumbnails are cheap low-detail images, so the
// agent can scan a whole part, narrow to a candidate range and then call
// inspect_visual_range for full-resolution stills it can show the reader.
export function browseStoryboardTool({ database, trace, onStatus }: StoryboardToolOptions) {
  let framesRemaining = STORYBOARD_FRAMES_PER_ANSWER
  return tool({
    name: 'browse_storyboard',
    description: `Find where something happens on screen. Returns up to ${STORYBOARD_FRAMES_PER_CALL} small, low-detail thumbnails spread evenly across a part (videoId), each after its timestamp. Omit startMs and endMs to scan the whole video, then pass a narrower range around a candidate to sample it more densely. Thumbnails are for locating moments only: they cannot be shown to the reader and are too small for grips or hand positions. Call inspect_visual_range on the located moment before describing a detail or showing it.`,
    parameters: z.object({ videoId: z.string(), startMs: z.number().int().nonnegative().optional(), endMs: z.number().int().nonnegative().optional() }),
    execute: async (input) => {
      const content: Array<ToolOutputText | ToolOutputImage> = []
      const summary = await trace('browse_storyboard', input, async () => {
        const video = findVideo(database, input.videoId)
        if (!video) return 'That video is not in the instructional library.'
        const lastMs = video.durationMs === null ? null : Math.max(0, video.durationMs - 1)
        const startMs = input.startMs ?? 0
        const requestedEnd = input.endMs ?? lastMs
        if (requestedEnd === null) return 'This video has no known length yet. Pass both startMs and endMs.'
        if (lastMs !== null && startMs > lastMs) return 'The range starts outside this video.'
        if (requestedEnd < startMs) return 'The end of the range must be at or after its start.'
        if (!framesRemaining) return 'The storyboard limit for this answer has been reached. Inspect a located moment with inspect_visual_range instead.'
        const endMs = lastMs === null ? requestedEnd : Math.min(requestedEnd, lastMs)
        const wanted = storyboardTimes(startMs, endMs, STORYBOARD_FRAMES_PER_CALL)
        const selected = wanted.slice(0, framesRemaining)
        // Reserve before decoding because the SDK can run tool calls concurrently.
        framesRemaining -= selected.length
        onStatus(`Browsing the storyboard of ${video.title}`)

        // Reuse thumbnails generated at import when one lies close to a sample
        // time; decode the rest on demand. Each stored frame is used once.
        const tolerance = selected.length > 1 ? (selected[1] - selected[0]) / 4 : (endMs - startMs) / 2
        const stored = database.visualFrames(video.id, Math.max(0, startMs - tolerance), endMs + tolerance, 500)
        const used = new Set<string>()
        const frames = await mapLimit(selected, 4, async (target) => {
          const nearest = stored
            .filter(frame => !used.has(frame.id) && Math.abs(frame.timestampMs - target) <= tolerance)
            .sort((a, b) => Math.abs(a.timestampMs - target) - Math.abs(b.timestampMs - target))[0]
          if (nearest) {
            used.add(nearest.id)
            const jpeg = await readFile(nearest.path).catch(() => null)
            if (jpeg?.length) return { timestampMs: nearest.timestampMs, jpeg }
          }
          return { timestampMs: target, jpeg: await extractAnalysisFrame(video.sourcePath, target, STORYBOARD_MAX_SIDE) }
        })
        frames.sort((a, b) => a.timestampMs - b.timestampMs)
        for (const { timestampMs, jpeg } of frames) {
          if (!jpeg) {
            content.push({ type: 'text', text: `No thumbnail could be decoded at ${timestampMs} ms.` })
            continue
          }
          content.push({ type: 'text', text: `Storyboard · ${timestampMs} ms` }, { type: 'image', image: `data:image/jpeg;base64,${jpeg.toString('base64')}`, detail: 'low' })
        }
        if (selected.length < wanted.length) content.push({ type: 'text', text: 'The storyboard limit for this answer has been reached.' })
        return content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
      })
      return content.length ? content : [{ type: 'text', text: summary }]
    },
  })
}

/** A video by full ID or by the short ID the research tools show. */
function findVideo(database: Pick<AppDatabase, 'getVideo' | 'resolveVideoRef'>, ref: string) {
  const id = database.resolveVideoRef(ref)
  return id ? database.getVideo(id) : undefined
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await fn(items[index]) }
  }))
  return results
}
