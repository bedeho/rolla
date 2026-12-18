// Turns transcript rows into compact text for the research agents.
//
// Whisper segments are short (about 4.5 s and 64 characters each). Sent one JSON
// object per segment, three quarters of every read was IDs, field names and
// timestamps. Here consecutive segments become passages of up to about 30 s,
// split at pauses and chapter starts, each tagged once with its evidence ID and
// time range.
import type { TranscriptSegment } from '../shared/types'

export interface ChapterMark { title: string; startMs: number }
export interface TranscriptPassage { segment: TranscriptSegment; chapter: ChapterMark | null; newChapter: boolean }

export const PASSAGE_LIMITS = { maxSpanMs: 30_000, maxCharacters: 600, maxGapMs: 3_000 }
// Chapter marks come from product pages and land a little after the words that open the chapter.
const CHAPTER_TOLERANCE_MS = 1_000

const chapterAt = (chapters: ChapterMark[], startMs: number) => {
  let found: ChapterMark | null = null
  for (const chapter of chapters) if (chapter.startMs <= startMs + CHAPTER_TOLERANCE_MS) found = chapter
  return found
}

/** One video's chapters in time order, without the duplicates two sources can give. */
export function chapterMarks(chapters: ChapterMark[]): ChapterMark[] {
  const sorted = [...chapters].sort((a, b) => a.startMs - b.startMs)
  return sorted.filter((chapter, index) => !sorted.slice(0, index).some(prior => Math.abs(prior.startMs - chapter.startMs) < CHAPTER_TOLERANCE_MS && prior.title.trim().toLowerCase() === chapter.title.trim().toLowerCase()))
}

/** Merge consecutive segments of one video, in time order, into passages. */
export function groupPassages(segments: TranscriptSegment[], chapters: ChapterMark[] = [], limits = PASSAGE_LIMITS): TranscriptPassage[] {
  const marks = chapterMarks(chapters)
  const passages: TranscriptPassage[] = []
  let current: TranscriptSegment[] = []; let chapter: ChapterMark | null = null; let previousChapter: ChapterMark | null | undefined
  const flush = () => {
    if (!current.length) return
    const first = current[0]; const last = current[current.length - 1]
    const text = current.map(segment => segment.text.trim()).filter(Boolean).join(' ')
    passages.push({ segment: { ...first, endMs: Math.max(last.endMs, first.endMs), text }, chapter, newChapter: chapter !== previousChapter })
    previousChapter = chapter; current = []
  }
  for (const segment of segments) {
    const segmentChapter = chapterAt(marks, segment.startMs)
    if (current.length) {
      const first = current[0]; const last = current[current.length - 1]
      const characters = current.reduce((sum, item) => sum + item.text.length, 0)
      if (segmentChapter !== chapter || segment.videoId !== first.videoId || segment.startMs - last.endMs > limits.maxGapMs
        || segment.endMs - first.startMs > limits.maxSpanMs || characters + segment.text.length > limits.maxCharacters) flush()
    }
    if (!current.length) chapter = segmentChapter
    current.push(segment)
  }
  flush()
  return passages
}

export const passageTag = (evidenceId: string, segment: Pick<TranscriptSegment, 'startMs' | 'endMs'>) => `[${evidenceId} ${Math.round(segment.startMs)}-${Math.round(segment.endMs)}]`

export function formatMinutes(durationMs: number | null | undefined): string {
  if (!durationMs) return 'length unknown'
  const minutes = durationMs / 60_000
  return minutes >= 90 ? `${(minutes / 60).toFixed(1)} h` : `${Math.max(1, Math.round(minutes))} min`
}
