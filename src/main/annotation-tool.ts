import { tool, type ToolOutputImage, type ToolOutputText } from '@openai/agents'
import { z } from 'zod'
import type { AppDatabase } from './database'
import { extractAnalysisFrame } from './media'
import type { TranscriptToolOptions } from './transcript-tools'
import type { Citation } from '../shared/types'
import { stillAnnotationsSchema, type StillAnnotation } from '../shared/still-annotations'

/** Draws the marks onto the JPEG so the model can check where they landed. */
export type AnnotatedFrameRenderer = (jpeg: Buffer, annotations: StillAnnotation[]) => Promise<Buffer | null>

interface AnnotationToolOptions {
  database: Pick<AppDatabase, 'getVideo'>
  /** A still retrieved earlier in this answer, by its frame ID. */
  frameEvidence: (id: string) => Citation | undefined
  addAnnotatedStill: (frame: Citation, annotations: StillAnnotation[]) => string
  render?: AnnotatedFrameRenderer
  extractFrame?: typeof extractAnalysisFrame
  trace: TranscriptToolOptions['trace']
  onStatus: (text: string) => void
}

export const ANNOTATION_LIMIT = 6

const markName = (mark: StillAnnotation, index: number) => {
  const shape = mark.type === 'circle' ? 'ring' : mark.type === 'label' ? 'text label' : mark.type
  const name = mark.type === 'label' ? mark.text : mark.label
  return `${index + 1}. ${shape}${name ? ` "${name}"` : ''}`
}

/** What the analyst must check before showing an annotated still. */
export function checkPrompt(id: string, frameId: string, annotations: StillAnnotation[], remaining: number): string {
  const lines = [
    `Check ${id} above before you show it. For each mark, look at what is actually under it in the image:`,
    ...annotations.map(markName),
    'A ring must have its target inside it, not background or the other athlete. An arrowhead must touch its target. A label must name what its mark shows.',
  ]
  lines.push(remaining
    ? `If any mark misses or is ambiguous, call annotate_still again with frameId ${frameId} and corrected coordinates, check that result the same way, and show only the last still that passes. If every mark is on target, show ${id}.`
    : `No corrections are left. Show ${id} only if its marks are on target; otherwise show the plain frame ${frameId} and describe the detail in words.`)
  return lines.join('\n')
}

export function annotateStillTool({ database, frameEvidence, addAnnotatedStill, render, extractFrame = extractAnalysisFrame, trace, onStatus }: AnnotationToolOptions) {
  let remaining = ANNOTATION_LIMIT
  return tool({
    name: 'annotate_still',
    description: 'Draw arrows, rings, boxes and short labels over a still you retrieved with inspect_visual_range, to point at a grip, contact point, foot or body position. Pass that frame ID and the marks. Coordinates are fractions of the frame: x from 0 (left edge) to 1 (right edge), y from 0 (top edge) to 1 (bottom edge). The result is a new still ID and, when available, the annotated image: check that every mark sits on the intended detail. If one misses, call again on the same frame ID with corrected coordinates and show only the corrected still. Show it with [clip:E#|Short heading] like any other still.',
    parameters: z.object({
      frameId: z.string().describe('A frame ID returned by inspect_visual_range in this answer, such as E3.'),
      annotations: stillAnnotationsSchema,
    }),
    execute: async (input) => {
      const content: Array<ToolOutputText | ToolOutputImage> = []
      const summary = await trace('annotate_still', input, async () => {
        const frame = frameEvidence(input.frameId)
        if (!frame || frame.kind !== 'visual') return 'That ID is not a still from inspect_visual_range in this answer.'
        if (frame.annotations?.length) return 'That still is already annotated. Annotate the original frame ID instead.'
        if (!remaining) return 'The annotation limit for this answer has been reached. Show the best annotated still so far.'
        remaining--
        onStatus('Marking up a still')
        const id = addAnnotatedStill(frame, input.annotations)
        content.push({ type: 'text', text: `Annotated still ${id}.` })
        const video = database.getVideo(frame.videoId)
        const jpeg = video && render ? await extractFrame(video.sourcePath, frame.startMs) : null
        const drawn = jpeg && render ? await render(jpeg, input.annotations).catch(() => null) : null
        if (drawn) {
          content.push({ type: 'image', image: `data:image/jpeg;base64,${drawn.toString('base64')}`, detail: 'high' })
          // Seeing the marks is not enough on its own: the model tends to accept
          // its first attempt. Ask for an explicit check of each mark.
          content.push({ type: 'text', text: checkPrompt(id, input.frameId, input.annotations, remaining) })
        } else content.push({ type: 'text', text: 'A preview of the marks could not be drawn; the still will still show them in chat.' })
        return content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
      })
      return content.length ? content : [{ type: 'text', text: summary }]
    },
  })
}
