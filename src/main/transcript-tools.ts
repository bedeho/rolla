import { tool } from '@openai/agents'
import { z } from 'zod'
import type { AppDatabase } from './database'
import type { TranscriptSegment } from '../shared/types'

type Trace = <T>(name: string, args: unknown, fn: () => T | Promise<T>) => Promise<T>

export interface TranscriptToolOptions {
  database: AppDatabase
  instructionalIds?: string[]
  includeVisualSources?: boolean
  addEvidence: (segment: TranscriptSegment) => string
  trace: Trace
  onStatus?: (value: string) => void
}

export function transcriptTools(options: TranscriptToolOptions) {
  const catalogue = () => options.database.transcriptCatalogue(options.instructionalIds)
  const result = (segment: TranscriptSegment) => ({
    evidenceId: options.addEvidence(segment), videoId: segment.videoId,
    startMs: segment.startMs, endMs: segment.endMs, text: segment.text
  })
  const search = async (input: { query: string; videoIds?: string[]; instructionalIds?: string[]; matchMode?: 'fts'|'regex'; ranked?: boolean; cursor?: string | null; pageSize?: number }) => {
    options.onStatus?.('Searching transcript parts')
    const sources = catalogue()
    try {
      return await options.trace('search_transcript', input, () => {
        const requestedVideos = new Set(input.videoIds ?? [])
        const requestedInstructionals = new Set(input.instructionalIds ?? [])
        const sourceByVideo = new Map(sources.map(source => [source.videoId, source]))
        const instructionalIds = new Set(sources.map(source => source.instructionalId))
        for (const videoId of requestedVideos) if (!sourceByVideo.has(videoId)) throw new Error(`The requested video is not in this transcript catalogue: ${videoId}`)
        for (const instructionalId of requestedInstructionals) if (!instructionalIds.has(instructionalId)) throw new Error(`The requested instructional is not in this transcript catalogue: ${instructionalId}`)
        const scoped = requestedVideos.size || requestedInstructionals.size
          ? sources.filter(source => requestedVideos.has(source.videoId) || requestedInstructionals.has(source.instructionalId))
          : sources
        if (input.ranked && !input.cursor && (input.matchMode ?? 'fts') === 'fts') return { hits: options.database.searchTranscriptRanked(scoped.map(source => source.videoId), input.query, input.pageSize ?? 12).map(result), nextCursor: null }
        const page = options.database.searchTranscriptPage(scoped.map(source => source.videoId), input.query, input.cursor ?? null, input.pageSize ?? 12, input.matchMode ?? 'fts')
        return { hits: page.hits.map(result), nextCursor: page.nextCursor }
      })
    } catch (error) {
      return { hits: [], nextCursor: null, error: error instanceof Error ? error.message : String(error) }
    }
  }
  return [
    tool({
      name: 'source_catalogue',
      description: options.includeVisualSources
        ? 'List ready transcripts and videos available for visual inspection only. Use this to identify the instructional and lesson for a question.'
        : 'List every ready local transcript available for this analysis, in stable instructional and natural part order. Use this before extensive reading or when choosing a source.',
      parameters: z.object({}),
      execute: () => {
        options.onStatus?.('Cataloguing instructional parts')
        return options.trace('source_catalogue', {}, () => {
          const sources = catalogue()
          if (!options.includeVisualSources) return { sources }
          const transcribed = new Set(sources.map(source => source.videoId))
          const titles = new Map(options.database.listInstructionals().map(item => [item.id, item.title]))
          const visualOnlySources = options.database.listVideos()
            .filter(video => !transcribed.has(video.id) && video.availability === 'available' && (!options.instructionalIds?.length || options.instructionalIds.includes(video.instructionalId)))
            .map(video => ({ videoId: video.id, title: video.title, instructional: titles.get(video.instructionalId), durationMs: video.durationMs }))
          return { sources, visualOnlySources }
        })
      }
    }),
    tool({
      name: 'search_transcript',
      description: 'Search local transcript segments. By default, full-text search supports words, quoted phrases, AND, OR, NOT, and parentheses. Set ranked: true for a first broad discovery search: it returns relevance-ranked, source-diverse hits and cannot be paged. Otherwise results are paged in stable part/time order. Set matchMode to regex for case-insensitive RE2 regular expressions; RE2 rejects lookarounds and backreferences. Optionally target videoIds, instructionalIds, or both (their union); IDs must come from source_catalogue and no targets searches all available sources. Reuse a cursor only with the same query, mode, and source scope.',
      parameters: z.object({ query: z.string().min(1).max(240), videoIds: z.array(z.string()).min(1).max(128).optional(), instructionalIds: z.array(z.string()).min(1).max(128).optional(), matchMode: z.enum(['fts', 'regex']).optional(), ranked: z.boolean().optional(), cursor: z.string().nullable().optional(), pageSize: z.number().int().min(1).max(48).optional() }),
      execute: search
    }),
    tool({
      name: 'read_transcript',
      description: 'Read ordered transcript text from a video. Start at startMs, optionally stop at endMs, or pass nextCursor to continue exactly where the prior read ended. The returned nextCursor means more text remains; it is not an error or a completeness judgment.',
      parameters: z.object({ videoId: z.string(), startMs: z.number().nonnegative().optional(), endMs: z.number().nonnegative().nullable().optional(), cursor: z.string().nullable().optional(), maxCharacters: z.number().int().min(500).max(16_000).optional() }),
      execute: async (input) => {
        const source = catalogue().find(item => item.videoId === input.videoId)
        if (!source) return { segments: [], nextCursor: null, error: 'The video is not in this transcript catalogue.' }
        options.onStatus?.(`Reading ${source.title}`)
        try {
          return await options.trace('read_transcript', input, () => {
            const page = options.database.readTranscriptPage(input.videoId, input)
            return { segments: page.segments.map(result), nextCursor: page.nextCursor }
          })
        } catch (error) {
          return { segments: [], nextCursor: null, error: error instanceof Error ? error.message : String(error) }
        }
      }
    })
  ]
}
