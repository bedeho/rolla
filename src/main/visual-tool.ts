import { tool, type ToolOutputImage, type ToolOutputText } from '@openai/agents'
import { z } from 'zod'
import type { AppDatabase } from './database'
import { extractAnalysisFrame } from './media'
import type { TranscriptToolOptions } from './transcript-tools'

interface VisualToolOptions {
  database: Pick<AppDatabase, 'getVideo'>
  addFrameEvidence: (videoId: string, timestampMs: number) => string
  trace: TranscriptToolOptions['trace']
  onStatus: (text: string) => void
}

export function inspectVisualRangeTool({ database, addFrameEvidence, trace, onStatus }: VisualToolOptions) {
  let framesRemaining = 12
  return tool({
    name: 'inspect_visual_range',
    description: 'View JPEG stills at the start, middle and end of a relevant video passage. Use a videoId from the catalogue and times in milliseconds. For one still, give the same start and end. Each image follows its timestamp and clip ID. You can request a narrower interval for a closer look.',
    parameters: z.object({ videoId: z.string(), startMs: z.number().int().nonnegative(), endMs: z.number().int().nonnegative() }),
    execute: async (input) => {
      const { videoId, startMs, endMs } = input
      const content: Array<ToolOutputText | ToolOutputImage> = []
      // Record only the summary in the local tool audit. The SDK receives the
      // image parts themselves and encodes them as Responses API image inputs.
      const summary = await trace('inspect_visual_range', input, async () => {
        const video = database.getVideo(videoId)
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
          const id = addFrameEvidence(videoId, timestampMs)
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
