// The state of making an instructional's chapters, for its Watch page (chapter-maker-panel.tsx shows it).
import { useEffect, useRef, useState } from "react";
import type { Video } from "../../shared/types";
import { chaptersDone, type ChapterMaking } from "../../shared/chapter-maker";

/** Where making an instructional's chapters stands, kept current. `onMade` is called when chapters may have been added. */
export function useChapterMaking(instructionalId: string, videos: Video[], onMade: () => unknown): ChapterMaking | null {
  const [making, setMaking] = useState<ChapterMaking | null>(null);
  const changes = useRef(0);
  useEffect(() => window.rolla.chapters.onMaking((next) => {
    if (next.instructionalId !== instructionalId) return;
    changes.current++;
    setMaking(next);
  }), [instructionalId]);
  // A video that has been transcribed since can be offered too.
  const transcribed = videos.filter((video) => video.stage === "ready" || video.stage === "warning").length;
  useEffect(() => {
    let live = true;
    const before = changes.current;
    window.rolla.chapters.opened(instructionalId).then(
      // A change that came meanwhile is newer than this answer.
      (first) => { if (live && changes.current === before) setMaking(first); },
      (error: unknown) => console.warn("Checking for videos without chapters failed", error),
    );
    return () => { live = false; };
  }, [instructionalId, transcribed]);

  const made = useRef(onMade);
  made.current = onMade;
  // Finished videos leave the list when the whole run is over, which also changes what can still be offered.
  const saved = making ? `${chaptersDone(making)}/${making.videos.length}/${making.offer.videos}` : null;
  const last = useRef<string | null>(null);
  // The first state counts as a change too: a quick run may be over before the page has seen it begin.
  useEffect(() => {
    if (saved !== null && saved !== last.current) void made.current();
    last.current = saved;
  }, [saved]);
  return making;
}
