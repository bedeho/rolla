import { defineTool } from './agent-tools'
import { z } from 'zod'
import type { AppDatabase } from './database'
import type { TranscriptCatalogueItem, TranscriptSegment } from '../shared/types'
import { resolveRef, shortIds } from './source-ids'
import { chapterMarks, formatMinutes, groupPassages, passageTag, type ChapterMark } from './transcript-blocks'

type Trace = <T>(name: string, args: unknown, fn: () => T | Promise<T>) => Promise<T>

export interface TranscriptToolOptions {
  database: AppDatabase
  instructionalIds?: string[]
  includeVisualSources?: boolean
  addEvidence: (segment: TranscriptSegment) => string
  trace: Trace
  onStatus?: (value: string) => void
}

interface Part { videoId: string; instructionalId: string; instructional: string; title: string; durationMs: number | null; words: number | null }

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const MAX_CHAPTERS_PER_PART = 40
// Lower case, with punctuation and dashes as single spaces, so 'Giles' matches 'Lachlan Giles – Guard'.
const plain = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

/** Short IDs for every video and instructional, unique across the whole library. */
export function sourceAliases(database: Pick<AppDatabase, 'videoIds' | 'listInstructionals'>) {
  return { videos: shortIds(database.videoIds()), instructionals: shortIds(database.listInstructionals().map(item => item.id)) }
}

// The research agents read the library through these tools as plain text, not
// JSON: instructionals first, then the parts and chapters of chosen ones, then
// search hits and passages. Every ID they see is a short ID (source-ids.ts).
export function transcriptTools(options: TranscriptToolOptions) {
  const { database } = options
  const catalogue = () => database.transcriptCatalogue(options.instructionalIds)
  const inScope = (instructionalId: string) => !options.instructionalIds?.length || options.instructionalIds.includes(instructionalId)
  const parts = (sources: TranscriptCatalogueItem[]): Part[] => {
    const transcribed: Part[] = sources.map(source => ({ videoId: source.videoId, instructionalId: source.instructionalId, instructional: source.instructional, title: source.title, durationMs: source.durationMs, words: source.transcriptWords }))
    if (!options.includeVisualSources) return transcribed
    const ids = new Set(sources.map(source => source.videoId))
    const titles = new Map(database.listInstructionals().map(item => [item.id, item.title]))
    const visualOnly = database.listVideos()
      .filter(video => !ids.has(video.id) && video.availability === 'available' && inScope(video.instructionalId) && titles.has(video.instructionalId))
      .map(video => ({ videoId: video.id, instructionalId: video.instructionalId, instructional: titles.get(video.instructionalId)!, title: video.title, durationMs: video.durationMs, words: null }))
    return [...transcribed, ...visualOnly]
  }
  const chaptersByVideo = (instructionalId: string) => {
    const byVideo = new Map<string, ChapterMark[]>()
    for (const chapter of database.instructionalChapters(instructionalId)) byVideo.set(chapter.videoId, [...(byVideo.get(chapter.videoId) ?? []), chapter])
    return new Map([...byVideo].map(([videoId, chapters]) => [videoId, chapterMarks(chapters)]))
  }
  const partLine = (part: Pick<Part, 'videoId' | 'title' | 'instructional' | 'instructionalId'>, aliases: ReturnType<typeof sourceAliases>) =>
    `${aliases.videos.get(part.videoId) ?? part.videoId} "${part.title}" · ${part.instructional} (${aliases.instructionals.get(part.instructionalId) ?? part.instructionalId})`

  const search = async (input: { query: string; videoIds?: string[]; instructionalIds?: string[]; matchMode?: 'fts'|'regex'; ranked?: boolean; cursor?: string | null; pageSize?: number }) => {
    options.onStatus?.('Searching transcript parts')
    const sources = catalogue()
    try {
      return await options.trace('search_transcript', input, () => {
        const videoIds = sources.map(source => source.videoId)
        const instructionalIds = [...new Set(sources.map(source => source.instructionalId))]
        const requestedVideos = new Set((input.videoIds ?? []).map(ref => resolveRef(ref, videoIds) ?? (() => { throw new Error(`This part has no transcript in this catalogue: ${ref}`) })()))
        const requestedInstructionals = new Set((input.instructionalIds ?? []).map(ref => resolveRef(ref, instructionalIds) ?? (() => { throw new Error(`This instructional has no transcript in this catalogue: ${ref}`) })()))
        const scoped = requestedVideos.size || requestedInstructionals.size
          ? sources.filter(source => requestedVideos.has(source.videoId) || requestedInstructionals.has(source.instructionalId))
          : sources
        const ranked = input.ranked && !input.cursor && (input.matchMode ?? 'fts') === 'fts'
        const page = ranked
          ? { hits: database.searchTranscriptRanked(scoped.map(source => source.videoId), input.query, input.pageSize ?? 12), nextCursor: null }
          : database.searchTranscriptPage(scoped.map(source => source.videoId), input.query, input.cursor ?? null, input.pageSize ?? 12, input.matchMode ?? 'fts')
        const aliases = sourceAliases(database)
        const sourceByVideo = new Map(sources.map(source => [source.videoId, source]))
        // Group hits under their part, keeping the parts in the order of their first hit.
        const groups = new Map<string, TranscriptSegment[]>()
        for (const hit of page.hits) groups.set(hit.videoId, [...(groups.get(hit.videoId) ?? []), hit])
        const lines = [page.hits.length
          ? `${page.hits.length} ${page.hits.length === 1 ? 'hit' : 'hits'}${ranked ? ', most relevant first' : ', in part and time order'}. Times in ms; each hit is one transcript line.`
          : 'No hits on this page.']
        for (const [videoId, hits] of groups) {
          const source = sourceByVideo.get(videoId)
          lines.push(source ? partLine(source, aliases) : aliases.videos.get(videoId) ?? videoId)
          for (const hit of hits) lines.push(`  ${passageTag(options.addEvidence(hit), hit)} ${hit.text.trim()}`)
        }
        if (page.nextCursor) lines.push(`More hits may follow: repeat the search with cursor "${page.nextCursor}".`)
        return lines.join('\n')
      })
    } catch (error) {
      return `Search failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  return [
    defineTool({
      name: 'list_instructionals',
      description: options.includeVisualSources
        ? 'List the instructionals in the library with their short IDs, part counts and running time, including parts without a transcript that can only be searched visually. Optionally filter by a word or phrase from the title, such as an instructor\'s surname. Call list_parts next for the parts and chapters of the instructionals that matter.'
        : 'List the instructionals with ready transcripts, with their short IDs, part counts and running time. Optionally filter by a word or phrase from the title, such as an instructor\'s surname. Call list_parts next for the parts and chapters of the instructionals that matter.',
      parameters: z.object({ titleContains: z.string().max(120).nullable().optional() }),
      execute: (input) => {
        options.onStatus?.('Cataloguing instructionals')
        return options.trace('list_instructionals', input, () => {
          const aliases = sourceAliases(database)
          const filter = plain(input.titleContains ?? '').trim()
          const summary = new Map<string, { title: string; parts: number; untranscribed: number; durationMs: number }>()
          for (const part of parts(catalogue())) {
            const item = summary.get(part.instructionalId) ?? { title: part.instructional, parts: 0, untranscribed: 0, durationMs: 0 }
            item.parts += 1; if (part.words === null) item.untranscribed += 1; item.durationMs += part.durationMs ?? 0
            summary.set(part.instructionalId, item)
          }
          const rows = [...summary].filter(([, item]) => !filter || plain(item.title).includes(` ${filter}`))
            .sort(([, a], [, b]) => natural.compare(a.title, b.title))
          if (!rows.length) return filter ? `No instructional title contains "${input.titleContains}". Call list_instructionals without a filter to see them all.` : 'There are no instructionals ready for research yet.'
          return [
            `${rows.length} instructional${rows.length === 1 ? '' : 's'}${filter ? ` matching "${input.titleContains}"` : ''}. Columns: id | title | parts | running time.`,
            ...rows.map(([id, item]) => `${aliases.instructionals.get(id) ?? id} | ${item.title} | ${item.parts} part${item.parts === 1 ? '' : 's'}${item.untranscribed ? `, ${item.untranscribed} without transcript` : ''} | ${formatMinutes(item.durationMs)}`),
          ].join('\n')
        })
      }
    }),
    defineTool({
      name: 'list_parts',
      description: 'List the parts (videos) of one or more instructionals in natural order, with each part\'s short ID, length, transcript size and, when known, its chapters as "startMs title". Use the chapters to choose where to read.',
      parameters: z.object({ instructionalIds: z.array(z.string()).min(1).max(8) }),
      execute: (input) => {
        options.onStatus?.('Listing instructional parts')
        return options.trace('list_parts', input, () => {
          const aliases = sourceAliases(database)
          const all = parts(catalogue())
          const known = [...new Set(all.map(part => part.instructionalId))]
          const lines: string[] = ['Times in ms.']
          for (const ref of input.instructionalIds) {
            const id = resolveRef(ref, known)
            if (!id) { lines.push(`${ref}: not an instructional in this catalogue. Use an id from list_instructionals.`); continue }
            const own = all.filter(part => part.instructionalId === id).sort((a, b) => natural.compare(a.title, b.title) || natural.compare(a.videoId, b.videoId))
            const chapters = chaptersByVideo(id)
            lines.push(`${own[0].instructional} (${aliases.instructionals.get(id) ?? id}): ${own.length} part${own.length === 1 ? '' : 's'}. Columns: id | title | length | transcript.`)
            for (const part of own) {
              lines.push(`${aliases.videos.get(part.videoId) ?? part.videoId} | ${part.title} | ${formatMinutes(part.durationMs)} | ${part.words === null ? 'no transcript; locate moments with browse_storyboard' : `${part.words.toLocaleString('en')} words`}`)
              const marks = chapters.get(part.videoId) ?? []
              if (marks.length) lines.push(`  chapters: ${marks.slice(0, MAX_CHAPTERS_PER_PART).map(mark => `${mark.startMs} ${mark.title.trim()}`).join('; ')}${marks.length > MAX_CHAPTERS_PER_PART ? `; and ${marks.length - MAX_CHAPTERS_PER_PART} more` : ''}`)
            }
          }
          return lines.join('\n')
        })
      }
    }),
    defineTool({
      name: 'search_transcript',
      description: 'Search transcript lines. Hits are grouped under their part as [evidence ID startMs-endMs] text. By default, full-text search supports words, quoted phrases, AND, OR, NOT, and parentheses. Set ranked: true for a first broad discovery search: it returns relevance-ranked, source-diverse hits and cannot be paged. Otherwise results are paged in stable part/time order. Set matchMode to regex for case-insensitive RE2 regular expressions; RE2 rejects lookarounds and backreferences. Optionally target videoIds (part IDs), instructionalIds, or both (their union); no targets searches the whole library. Scope regex searches to a few instructionals or parts: one over more than 20,000 lines is refused. Reuse a cursor only with the same query, mode, and source scope.',
      parameters: z.object({ query: z.string().min(1).max(240), videoIds: z.array(z.string()).min(1).max(128).optional(), instructionalIds: z.array(z.string()).min(1).max(128).optional(), matchMode: z.enum(['fts', 'regex']).optional(), ranked: z.boolean().optional(), cursor: z.string().nullable().optional(), pageSize: z.number().int().min(1).max(48).optional() }),
      execute: search
    }),
    defineTool({
      name: 'read_transcript',
      description: 'Read a part\'s transcript in order, as passages of up to about 30 seconds, each tagged [evidence ID startMs-endMs], with chapter headings where the part has chapters. Start at startMs (a hit or chapter start), optionally stop at endMs, or pass cursor to continue exactly where the prior read ended. A cursor means more text remains; it is not an error or a completeness judgment.',
      parameters: z.object({ videoId: z.string(), startMs: z.number().nonnegative().optional(), endMs: z.number().nonnegative().nullable().optional(), cursor: z.string().nullable().optional(), maxCharacters: z.number().int().min(500).max(16_000).optional() }),
      execute: async (input) => {
        const videoId = database.resolveVideoRef(input.videoId)
        const source = videoId ? catalogue().find(item => item.videoId === videoId) : undefined
        if (!videoId || !source) return 'This part has no transcript in this catalogue. Use a part id from list_parts or a search hit.'
        options.onStatus?.(`Reading ${source.title}`)
        try {
          return await options.trace('read_transcript', input, () => {
            const page = database.readTranscriptPage(videoId, input)
            const aliases = sourceAliases(database)
            const lines = [`${partLine(source, aliases)}. Times in ms.`]
            if (!page.segments.length) lines.push('No transcript text in this range.')
            for (const passage of groupPassages(page.segments, chaptersByVideo(source.instructionalId).get(videoId) ?? [])) {
              if (passage.newChapter && passage.chapter) lines.push(`§ ${passage.chapter.title.trim()} (chapter from ${passage.chapter.startMs})`)
              lines.push(`${passageTag(options.addEvidence(passage.segment), passage.segment)} ${passage.segment.text}`)
            }
            lines.push(page.nextCursor ? `More text follows: read again with cursor "${page.nextCursor}".` : input.endMs == null ? 'End of this part.' : 'End of the requested range.')
            return lines.join('\n')
          })
        } catch (error) {
          return `Reading failed: ${error instanceof Error ? error.message : String(error)}`
        }
      }
    })
  ]
}
