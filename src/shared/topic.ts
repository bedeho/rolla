// Where the topic of a moment in a video starts and ends, as far as anything says: its chapters.
import { chapterEnds } from './watch-ranges'

/** A stretch of a video about one thing. `next` is the topic after it, or null for the video's last. */
export interface Topic { title: string; startMs: number; endMs: number | null; next: string | null }

/** A chapter counts as started this much early: a moment is seldom exactly on its first frame. */
const EARLY_MS = 500
/** Playback moves less than this between two updates; anything longer was a jump. */
const STEP_MS = 3_000

/** The topic a moment belongs to, or null when the video has no chapters or none has started yet. */
export function topicAt(chapters: Array<{ title: string; startMs: number }>, atMs: number, durationMs: number | null | undefined): Topic | null {
  const index = chapters.findLastIndex(chapter => chapter.startMs <= atMs + EARLY_MS)
  if (index < 0) return null
  const ends = chapterEnds(chapters.map(chapter => chapter.startMs), durationMs)
  return { title: chapters[index].title, startMs: chapters[index].startMs, endMs: ends[index], next: chapters[index + 1]?.title ?? null }
}

/**
 * Whether playing on from one place to the next went past the end of a topic. Jumping over it is
 * the viewer's own choice, and the last topic ends with the video, so neither counts.
 */
export function reachedTopicEnd(topic: Topic | null, fromMs: number, toMs: number): boolean {
  return topic !== null && topic.next !== null && topic.endMs !== null
    && fromMs < topic.endMs && toMs >= topic.endMs && toMs - fromMs < STEP_MS
}
