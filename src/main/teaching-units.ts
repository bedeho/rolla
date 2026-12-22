// An instructional's transcripts as the stretches a flow chart is read from: its chapters, or for a
// video without chapters, pieces of a readable length cut at pauses.
import { chapterMarks, groupPassages, type ChapterMark } from './transcript-blocks'
import type { TranscriptSegment } from '../shared/types'
import type { TeachingUnit } from './flow-chart-maker'

/** Short enough that a line points at one moment, long enough to hold a sentence. */
const LINE_LIMITS = { maxSpanMs: 12_000, maxCharacters: 240, maxGapMs: 3_000 }
const PIECE_CHARACTERS = 4_500

export interface TaughtVideo { title: string; segments: TranscriptSegment[]; chapters: ChapterMark[] }

export function teachingUnits(videos: TaughtVideo[]): TeachingUnit[] {
  return videos.flatMap(video => {
    const passages = groupPassages(video.segments, video.chapters, LINE_LIMITS)
    const lineOf = ({ segment }: (typeof passages)[number]) => ({ videoId: segment.videoId, startMs: segment.startMs, endMs: segment.endMs, text: segment.text })
    if (chapterMarks(video.chapters).length) {
      const units: TeachingUnit[] = []
      for (const passage of passages) {
        if (passage.newChapter || !units.length) units.push({ title: passage.chapter?.title.trim() || `The opening of ${video.title}`, video: video.title, chapter: Boolean(passage.chapter), lines: [] })
        units[units.length - 1].lines.push(lineOf(passage))
      }
      return units
    }
    const pieces: TeachingUnit['lines'][] = []; let size = Infinity
    for (const passage of passages) {
      if (size >= PIECE_CHARACTERS) { pieces.push([]); size = 0 }
      pieces[pieces.length - 1].push(lineOf(passage)); size += passage.segment.text.length
    }
    return pieces.map((lines, index) => ({ title: pieces.length > 1 ? `${video.title}, piece ${index + 1}` : video.title, video: video.title, chapter: false, lines }))
  })
}
