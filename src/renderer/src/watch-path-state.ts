import { useMemo } from "react";
import type { Video, VideoChapter } from "../../shared/types";
import type { VideoNames } from "../../shared/video-names";
import type { QuizSegmentResult, WatchQuizVideo } from "../../shared/watch-quiz";
import { rangeCoverage } from "../../shared/watch-ranges";
import { hasPath, isDone, partAt, partIdea, partResults, watchPath, type PartResult, type PathGroup, type PathPart } from "../../shared/watch-path";
import { chapterProgressNow, markKey, useChapterProgress } from "./watch-progress";
import { useQuizSegments } from "./watch-quiz-store";

/** What the pieces in watch-path.tsx show: an instructional's parts, and how they went. */
export interface WatchPath {
  groups: PathGroup[];
  /** Whether there is anything to show: not for a single video without chapters. */
  shown: boolean;
  segments: readonly QuizSegmentResult[];
  results: ReadonlyMap<string, PartResult>;
  done(part: PathPart): boolean;
  at(videoId: string | null, positionMs: number): PathPart | null;
  /** What a part is about, in a few words, or "". */
  idea(part: PathPart): string;
}

/** `wanted`: in full screen, where it shows. How its questions went is asked for only then. */
export function useWatchPath(instructionalId: string, videos: Video[], byVideo: Map<string, VideoChapter[]>, sections: VideoNames["sections"], quizVideo: WatchQuizVideo | null, wanted: boolean): WatchPath {
  // A video whose file is gone can't be next, or be finished.
  const playable = useMemo(() => videos.filter((video) => video.availability === "available"), [videos]);
  const videoIds = useMemo(() => videos.map((video) => video.id), [videos]);
  useChapterProgress(instructionalId, videoIds);
  const segments = useQuizSegments(instructionalId, videoIds, wanted);
  const groups = useMemo(() => {
    const sectionOf = new Map(sections.flatMap((section) => section.videoIds.map((id) => [id, section.title] as const)));
    return watchPath(playable.map((video) => {
      const chapters = byVideo.get(video.id) ?? [];
      return { id: video.id, name: video.title, label: chapters[0]?.volumeLabel ?? null, durationMs: video.durationMs, chapters, section: sectionOf.get(video.id) ?? null };
    }));
  }, [playable, byVideo, sections]);
  const results = useMemo(() => partResults(groups, segments), [groups, segments]);
  const ideas = useMemo(() => [...(quizVideo?.questions ?? []).map((question) => ({ videoId: question.videoId, startMs: question.segmentStartMs, concept: question.concept })), ...segments], [quizVideo, segments]);
  return {
    groups, segments, results, shown: hasPath(groups),
    done: (part) => {
      const { ranges, marks } = chapterProgressNow();
      return isDone(part.endMs ? rangeCoverage(ranges[part.videoId] ?? [], part.startMs, part.endMs) : 0, marks[markKey(part.videoId, part.startMs)]?.viewed);
    },
    at: (videoId, positionMs) => (videoId ? partAt(groups, videoId, positionMs) : null),
    idea: (part) => partIdea(part, ideas),
  };
}
