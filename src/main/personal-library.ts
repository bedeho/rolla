// What the library looks like to the person watching it: where each instructional was left off, and
// which others are like what they watched lately. For the Home view of the Instructionals page; a
// phone's Home starts from the same places (phone-rpc.ts).
import type { AppDatabase } from './database'
import type { LabelLibrary } from '../shared/labels'
import type { PersonalLibrary, ResumePlace, Video, WatchPlace } from '../shared/types'
import { suggest, suggestionIndex, type SuggestionIndex, type SuggestionSource } from '../shared/suggestions'
import { lastWatched, resumePoint, STARTED_MS, watchStatus } from '../shared/watch-next'

/** A place that still fits the instructional's videos, or null. */
export function placeIn(place: WatchPlace | null | undefined, videoIds: ReadonlySet<string>): WatchPlace | null {
  return place && videoIds.has(place.videoId) ? place : null
}

/** Where to carry on in an instructional, with its chapter so a card can say so. */
function resumeIn(db: AppDatabase, videos: Video[], place: WatchPlace | null): ResumePlace | null {
  const point = resumePoint(videos, place)
  const index = point ? videos.findIndex(video => video.id === point.videoId) : -1
  if (!point || index < 0) return null
  const chapters = db.videoChapters(point.videoId)
  return {
    ...point, durationMs: videos[index].durationMs, number: index + 1,
    chapter: chapters.findLast(chapter => chapter.startMs <= point.positionMs)?.title ?? null,
  }
}

/**
 * What was on screen where someone left off. A video opens with titles and greetings, so early in
 * one there is none, and the cover is shown; without a cover, it is a picture from a little further in.
 */
function stillAt(db: AppDatabase, resume: ResumePlace | null, hasCover: boolean): string | null {
  if (!resume || (hasCover && resume.positionMs < STARTED_MS)) return null
  return db.frameBefore(resume.videoId, Math.max(resume.positionMs, STARTED_MS))
}

/** How far every instructional with videos has been watched, on any device, by its id. */
export function watchProgress(db: AppDatabase) {
  const watched = db.watchedByVideo()
  const places = db.watchPlaces()
  const lastWatchedAt = db.lastWatchedByInstructional()
  const byInstructional = new Map<string, Video[]>()
  for (const video of db.listVideosInChapterOrder()) {
    const videos = byInstructional.get(video.instructionalId)
    if (videos) videos.push(video)
    else byInstructional.set(video.instructionalId, [video])
  }
  return new Map([...byInstructional].map(([id, videos]) => {
    const place = placeIn(places[id], new Set(videos.map(video => video.id)))
    return [id, {
      videoCount: videos.length,
      durationMs: videos.reduce((total, video) => total + (video.durationMs ?? 0), 0),
      watchedMs: videos.reduce((total, video) => total + (watched[video.id] ?? 0), 0),
      place, resume: resumeIn(db, videos, place), lastWatchedAt: lastWatchedAt[id] ?? null,
    }]
  }))
}

export class PersonalLibraryReader {
  private index: { version: string; value: SuggestionIndex } | null = null

  constructor(private readonly db: AppDatabase, private readonly labels: () => LabelLibrary) {}

  read(): PersonalLibrary {
    const progress = [...watchProgress(this.db)].map(([id, item]) => ({ id, ...item }))
    const covered = new Set(this.db.listInstructionals().filter(item => item.coverThumbnailPath).map(item => item.id))
    const watched = progress.filter(item => lastWatched(item) > 0).map(item => ({ ...item, still: stillAt(this.db, item.resume, covered.has(item.id)) }))
    // Partly watched long ago, before Rolla kept places, is not new either.
    const candidates = progress.filter(item => lastWatched(item) === 0 && watchStatus(item) === 'new').map(item => item.id)
    const suggested = watched.length && candidates.length
      ? suggest(this.currentIndex(), watched.map(item => ({ id: item.id, lastWatchedAt: lastWatched(item), watchedMs: item.watchedMs })), candidates)
      : []
    return { watched, suggested }
  }

  /** The index of what each instructional is about, made again once the library or its labels changed. */
  private currentIndex(): SuggestionIndex {
    const version = this.db.labelsVersion()
    if (this.index?.version !== version) this.index = { version, value: suggestionIndex(this.sources()) }
    return this.index.value
  }

  private sources(): SuggestionSource[] {
    const { labels, assignments } = this.labels()
    const known = new Map(labels.map(label => [label.id, label]))
    const applied = new Map<string, SuggestionSource['labels']>()
    for (const { instructionalId, labelId, status, score } of assignments) {
      const label = known.get(labelId)
      if (status === 'rejected' || !label) continue
      const list = applied.get(instructionalId) ?? []
      list.push({ id: label.id, kind: label.kind, name: label.name, category: label.category, score })
      applied.set(instructionalId, list)
    }
    return this.db.labelSources().map(source => ({
      id: source.instructionalId, title: source.title, labels: applied.get(source.instructionalId) ?? [],
      videoTitles: source.videos.map(video => video.title), chapterTitles: source.chapterTitles,
    }))
  }
}
