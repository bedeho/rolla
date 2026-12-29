// What Rolla is working on in the background, gathered for the whole window: the Processing drawer lists
// it, and what comes to need you is announced whatever page is open.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChartMaking } from "../../shared/agent-chart";
import type { FanaticsDownload } from "../../shared/bjjfanatics";
import { justFinished, type ChapterMaking } from "../../shared/chapter-maker";
import { displayTitle } from "../../shared/instructional-title";
import type { FolderImportJob, Instructional, Video } from "../../shared/types";
import { buildActivity, isArriving, type Activity, type ActivityAction } from "../../shared/activity";
import { notifyError, showToast } from "./feedback";
import { useSettledImports, useYouTubeImports } from "./youtube-imports";

type Library = Array<Instructional & { videos: Video[] }>;

/** A list the main process gives once and then sends changes to. Changes seen before it are newer than it. */
function useLiveList<T>(load: () => Promise<T[]>, listen: (receive: (item: T) => void) => () => void, idOf: (item: T) => string, failure: string): T[] {
  const [items, setItems] = useState<ReadonlyMap<string, T>>(new Map());
  useEffect(() => {
    let current = true;
    const unsubscribe = listen((item) => setItems((before) => new Map(before).set(idOf(item), item)));
    const read = () => {
      load().then(
        (first) => { if (current) setItems((before) => new Map([...first.map((item) => [idOf(item), item] as const), ...before])); },
        (error) => { if (current) notifyError(failure, error, { label: "Try again", onAction: read }); },
      );
    };
    read();
    return () => { current = false; unsubscribe(); };
  }, []);
  return useMemo(() => [...items.values()], [items]);
}

export function useActivity(grouped: Library, reload: () => Promise<unknown>, onShow: () => void): { activity: Activity; library: Library; arriving: number } {
  const youtube = useSettledImports(useYouTubeImports(onShow), reload);
  const folders = useLiveList<FolderImportJob>(() => window.rolla.library.imports(), (receive) => window.rolla.library.onImport(receive), (job) => job.id, "Couldn’t check for folder imports");
  const fanatics = useLiveList<FanaticsDownload>(() => window.rolla.fanatics.downloads(), (receive) => window.rolla.fanatics.onDownload(receive), (download) => download.productId, "Couldn’t check the BJJ Fanatics downloads");
  const chapters = useLiveList<ChapterMaking>(() => window.rolla.chapters.makingAll(), (receive) => window.rolla.chapters.onMaking(receive), (making) => making.instructionalId, "Couldn’t check which chapters are being made");
  const charts = useLiveList<ChartMaking>(() => window.rolla.chartMaker.makingAll(), (receive) => window.rolla.chartMaker.onMaking(receive), (making) => making.instructionalId, "Couldn’t check which flow charts are being made");
  const activity = useMemo(() => buildActivity({ instructionals: grouped, youtube, folders, fanatics, chapters, charts }), [grouped, youtube, folders, fanatics, chapters, charts]);
  // Said wherever the person is by then: it can take a while, and a finished run leaves the list.
  const titles = useRef(grouped);
  titles.current = grouped;
  useEffect(() => {
    const last = new Map<string, ChapterMaking>();
    return window.rolla.chapters.onMaking((making) => {
      const before = last.get(making.instructionalId);
      last.set(making.instructionalId, making);
      if (!before || !justFinished(before, making)) return;
      const title = titles.current.find((item) => item.id === making.instructionalId)?.title;
      showToast("success", "Chapters are ready", { detail: title ? displayTitle(title).title : undefined });
    });
  }, []);
  useEffect(() => window.rolla.chartMaker.onMaking((making) => {
    if (!making.made) return;
    const title = titles.current.find((item) => item.id === making.instructionalId)?.title;
    showToast("success", "The flow chart is ready", { detail: title ? displayTitle(title).title : undefined });
  }), []);
  // The library is for what can be watched: an instructional joins it with its first video.
  const library = useMemo(() => grouped.filter((item) => !isArriving(item, youtube, folders)), [grouped, youtube, folders]);
  return { activity, library, arriving: grouped.length - library.length };
}

const perform = (action: ActivityAction): Promise<unknown> => {
  switch (action.do) {
    case "retry-youtube": return window.rolla.youtube.retry(action.id);
    case "cancel-youtube": return window.rolla.youtube.cancel(action.id);
    case "dismiss-youtube": return window.rolla.youtube.dismiss(action.id);
    case "cancel-fanatics": return window.rolla.fanatics.cancel(action.id);
    case "retry-import": return window.rolla.library.resumeImports(action.id);
    case "resume-chapters": return window.rolla.chapters.resume(action.id);
    case "stop-chapters": return window.rolla.chapters.stop(action.id);
    case "resume-chart": return window.rolla.chartMaker.resume(action.id);
    case "stop-chart": return window.rolla.chartMaker.stop(action.id);
    case "delete-instructional": return window.rolla.library.deleteInstructional(action.id);
    case "retry-videos": return Promise.all(action.ids.map((id) => window.rolla.library.retry(id)));
    // It was already asked for once, so the check for a copy in the library isn't made again.
    case "retry-fanatics": return window.rolla.fanatics.startImport(action.id, true).then((result) => { if (!result.ok) throw new Error(result.error.message); });
  }
};

/** Carries out a row's buttons, one at a time for each row. */
export function useActivityActions(reload: () => Promise<unknown>): { busy: ReadonlySet<string>; run: (rowId: string, action: ActivityAction, failure: string) => void } {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const running = useRef(new Set<string>());
  const latest = useRef(reload);
  latest.current = reload;
  const run = useCallback((rowId: string, action: ActivityAction, failure: string) => {
    if (running.current.has(rowId)) return;
    running.current.add(rowId);
    setBusy(new Set(running.current));
    void perform(action)
      .then(() => latest.current())
      .catch((error) => notifyError(failure, error))
      .finally(() => { running.current.delete(rowId); setBusy(new Set(running.current)); });
  }, []);
  return { busy, run };
}
