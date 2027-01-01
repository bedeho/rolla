import type { Citation } from './types'

// Subtitle files split a continuous explanation into short rows. Treat nearby
// transcript rows as one source passage so an answer does not become a wall of
// nearly identical playback controls.
export const CITATION_JOIN_GAP_MS = 12_000

export interface ConsolidatedCitations {
  citations: Citation[]
  citationById: Map<string, Citation>
}

export function consolidateCitations(input: Citation[], gapMs = CITATION_JOIN_GAP_MS): ConsolidatedCitations {
  type IndexedCitation = { citation: Citation; index: number }
  const grouped = new Map<string, IndexedCitation[]>()
  for (const [index, citation] of input.entries()) {
    // A visual frame is an intentional point-in-time reference, unlike a
    // transcript subtitle row, and must remain individually addressable.
    const key = citation.kind === 'visual' ? `visual:${index}` : `transcript:${citation.videoId}`
    const entries = grouped.get(key) ?? []
    entries.push({ citation, index })
    grouped.set(key, entries)
  }

  const merged: Array<{ citation: Citation; aliases: string[]; index: number }> = []
  for (const entries of grouped.values()) {
    entries.sort((a, b) => a.citation.startMs - b.citation.startMs || a.index - b.index)
    let cluster: IndexedCitation[] = []
    const flush = () => {
      if (!cluster.length) return
      const first = cluster[0].citation
      const excerpts = [...new Set(cluster.map(item => item.citation.excerpt.trim()).filter(Boolean))]
      merged.push({
        citation: {
          ...first,
          startMs: Math.min(...cluster.map(item => item.citation.startMs)),
          endMs: Math.max(...cluster.map(item => item.citation.endMs)),
          excerpt: excerpts.join(' ').slice(0, 900),
          label: cluster.map(item => item.citation.label).find(Boolean),
        },
        aliases: cluster.flatMap(item => item.citation.id ? [item.citation.id] : []),
        index: Math.min(...cluster.map(item => item.index)),
      })
      cluster = []
    }
    for (const entry of entries) {
      const previous = cluster[cluster.length - 1]
      if (previous && entry.citation.startMs > previous.citation.endMs + gapMs) flush()
      cluster.push(entry)
    }
    flush()
  }

  merged.sort((a, b) => a.index - b.index)
  const citationById = new Map<string, Citation>()
  for (const item of merged) for (const id of item.aliases) citationById.set(id, item.citation)
  return { citations: merged.map(item => item.citation), citationById }
}

export function canonicalizeCitationLinks(text: string, citationById: Map<string, Citation>): string {
  const canonical = text.replace(/\[▶\]\(citation:([^)]+)\)/g, (match, id: string) => {
    const citation = citationById.get(id)
    return citation?.id ? `[▶](citation:${citation.id})` : match
  })
  // A model often places several evidence markers together. Once nearby
  // subtitle rows point to the same merged passage, retain one control. The line the run
  // starts on is kept: clips written below a list are not part of its last point.
  return canonical.replace(/(\s*)\[▶\]\(citation:[^)]+\)(?:\s*\[▶\]\(citation:[^)]+\))+/g, (run: string, before: string) => {
    const ids = [...run.matchAll(/citation:([^)]+)/g)].map(match => match[1])
    const lines = before.split('\n').length - 1
    return `${lines ? '\n'.repeat(Math.min(lines, 2)) : ' '}${[...new Set(ids)].map(id => `[▶](citation:${id})`).join(' ')}`
  })
}

/** The address of a clip that is still being written: its card shows a placeholder until the answer is saved. */
export const PENDING_CLIP = 'pending-clip:'

/**
 * An answer as it should be shown while it is still being written. Its markers are raw until it
 * is saved: a finished clip marker becomes a link the chat draws as a loading clip card, card and
 * follow-up markers wait for the saved answer, and a marker cut off at the end of the text so far
 * is held back until the rest of it arrives.
 */
export function streamingAnswerText(text: string): string {
  return text
    .replace(/\[(?:instructional|store|ask|chart):[^\]\n]*\]/g, '')
    .replace(/\[(?:clip|evidence):[A-Za-z0-9_-]+(?:\|([^\]\n]*))?\]/g, (_, caption?: string) => `[${(caption ?? '').replace(/[\\[\]]/g, ' ').trim() || 'Clip'}](${PENDING_CLIP})`)
    .replace(/\[[^\]\n]*$/, '')
}
