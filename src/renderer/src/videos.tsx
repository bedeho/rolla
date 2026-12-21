import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  CloudOff,
  EyeOff,
  Film,
  ImageOff,
  ImagePlus,
  LayoutGrid,
  List,
  Languages,
  LoaderCircle,
  MoreHorizontal,
  Play,
  RefreshCw,
  Search,
  ShoppingBag,
  Star,
  Tag,
  Tags,
  Trash2,
  Upload,
} from "lucide-react";
import type {
  FolderImportJob,
  FolderImportPreview,
  Instructional,
  ProcessingLogEntry,
  Video,
} from "../../shared/types";
import { mediaUrl } from "../../shared/media-url";
import { displayTitle } from "../../shared/instructional-title";
import { LabelEditor, LabelsPage, SelectedLabels } from "./labels";
import { useLabelFilter, type LabelState } from "./label-state";
import { LibraryRail, LibraryRailSkeleton, type LibraryView } from "./library-browse";
import {
  buildShelves,
  LIBRARY_AREA_SORTS,
  LIBRARY_GROUPS,
  LIBRARY_SORTS,
  runtimeLabel,
  sortEntries,
  type LibraryAreaSort,
  type LibraryEntry,
  type LibraryGroupBy,
  type LibrarySort,
} from "../../shared/library-view";
import { FanaticsPanel } from "./fanatics-panel";
import { AddInstructionalButton, YouTubeDownloads, YouTubePanel } from "./youtube-panel";
import { useSettledImports } from "./youtube-imports";
import type { YouTubeImport, YouTubeSource } from "../../shared/youtube";
import { reuseShallowEqualArray } from "./ui-helpers";
import { SampleButton } from "./setup-checklist";
import { clearWatched, setInstructionalFavourite, useFavouriteInstructionals, useWatched } from "./watch-progress";
import { watchedPercent } from "../../shared/watch-ranges";
import { notifyError, useDelayedFlag, useLastDefined, usePresence } from "./feedback";
import { ErrorNotice, LoadingRegion, Skeleton } from "./feedback-ui";

type LibraryPhase = "processing" | "ready" | "attention" | "empty";
type LibraryLayout = "grid" | "list";
const INSTRUCTIONAL_PAGE_SIZE = 24;
// Cards are at least this wide, and this far apart; see .instructional-grid.
const CARD_MIN_WIDTH = 150;
const CARD_GAP = 20;
// Rows a shelf shows in list layout before "Show all".
const LIST_SHELF_ROWS = 5;
const LIBRARY_PREFERENCES_KEY = "rolla-library-view";
// Technique-area shelves keep a sort of their own, which starts as the most relevant first.
const libraryPreferences = (): { groupBy: LibraryGroupBy; sort: LibrarySort; areaSort: LibraryAreaSort; layout: LibraryLayout } => {
  const fallback = { groupBy: "instructor" as LibraryGroupBy, sort: "title" as LibrarySort, areaSort: "relevance" as LibraryAreaSort, layout: "grid" as LibraryLayout };
  try {
    const saved = JSON.parse(window.localStorage.getItem(LIBRARY_PREFERENCES_KEY) ?? "{}") as Record<string, unknown>;
    return {
      groupBy: LIBRARY_GROUPS.find((item) => item.id === saved.groupBy)?.id ?? fallback.groupBy,
      sort: LIBRARY_SORTS.find((item) => item.id === saved.sort)?.id ?? fallback.sort,
      areaSort: LIBRARY_AREA_SORTS.find((item) => item.id === saved.areaSort)?.id ?? fallback.areaSort,
      layout: saved.layout === "list" ? "list" : "grid",
    };
  } catch {
    return fallback;
  }
};
const instructionalPhase = (videos: Video[]): LibraryPhase => {
  if (!videos.length) return "empty";
  if (
    videos.some((video) =>
      ["warning", "failed", "cancelled"].includes(video.stage),
    )
  )
    return "attention";
  if (videos.every((video) => video.stage === "ready")) return "ready";
  return "processing";
};

export function Videos({
  grouped,
  addInstructional,
  reload,
  importRequested,
  onImportRequestHandled,
  onTrySample,
  samplePending,
  sampleError,
  labels,
  labelFilter,
  onLabelFilterChange,
  onWatch,
  labelCount,
  libraryLoaded = true,
  youtubeImports: currentImports,
}: {
  grouped: Array<Instructional & { videos: Video[] }>;
  addInstructional: (title: string) => Promise<Instructional>;
  reload: () => Promise<void>;
  // Set by the first-run checklist: open the choice of sources as soon as this
  // page shows, then clear it so returning to the page doesn't reopen it.
  importRequested: boolean;
  onImportRequestHandled: () => void;
  onTrySample: () => void;
  samplePending: boolean;
  sampleError: string;
  labels: LabelState;
  labelFilter: string[];
  onLabelFilterChange: (next: string[]) => void;
  /** Open an instructional in its watch tab. */
  onWatch: (instructionalId: string) => void;
  /** How many labels the Labels tab lists at first, for its count. */
  labelCount: number;
  /** False until the library's first listing arrives: placeholders show instead of the empty state. */
  libraryLoaded?: boolean;
  /** Downloads from YouTube that are running or need attention. */
  youtubeImports: YouTubeImport[];
}): ReactElement {
  const [dragging, setDragging] = useState(false);
  // The page's two tabs: the instructionals themselves, or the labels they are sorted by.
  const [tab, setTab] = useState<"library" | "labels">("library");
  // The instructional whose labels are being edited.
  const [editingLabels, setEditingLabels] = useState<string | null>(null);
  const [fanaticsOpen, setFanaticsOpen] = useState(false);
  // The choice of where an instructional comes from, and the YouTube dialog it can lead to.
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [emptySourcesOpen, setEmptySourcesOpen] = useState(false);
  const [youtubeSource, setYoutubeSource] = useState<YouTubeSource | null>(null);
  const youtubeImports = useSettledImports(currentImports, reload);
  const downloadByInstructional = useMemo(() => new Map(youtubeImports.map((item) => [item.instructionalId, item])), [youtubeImports]);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<LibraryView>("all");
  // The technique area filter: a category id.
  const [area, setArea] = useState<string | null>(null);
  const [preferences, setPreferences] = useState(libraryPreferences);
  const { groupBy, sort, areaSort, layout } = preferences;
  const prefer = (change: Partial<typeof preferences>) =>
    setPreferences((current) => {
      const next = { ...current, ...change };
      window.localStorage.setItem(LIBRARY_PREFERENCES_KEY, JSON.stringify(next));
      return next;
    });
  const [expandedShelves, setExpandedShelves] = useState<Set<string>>(() => new Set());
  // How many cards fit in a row: collapsed shelves show exactly one.
  const [columns, setColumns] = useState(5);
  const mainRef = useRef<HTMLDivElement>(null);
  const [visibleInstructionals, setVisibleInstructionals] = useState(
    INSTRUCTIONAL_PAGE_SIZE,
  );
  const paginationSentinelRef = useRef<HTMLDivElement>(null);
  const [logs, setLogs] = useState<ProcessingLogEntry[]>([]);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [logsError, setLogsError] = useState<unknown>(null);
  const [logsRetrying, setLogsRetrying] = useState(false);
  // Asks the log effect below for a fresh copy; a no-op until it has started.
  const refreshLogs = useRef<() => void>(() => undefined);
  const [nameDialog, setNameDialog] = useState<{
    title: string;
    paths: string[];
    coverPaths: string[];
    coverPath: string | null;
    /** Set once the instructional exists, so trying again after a failed import doesn't make a second one. */
    createdId?: string;
  } | null>(null);
  const [pendingLooseMedia, setPendingLooseMedia] =
    useState<typeof nameDialog>(null);
  const [folderDialog, setFolderDialog] = useState<Array<
    FolderImportPreview & { selected: boolean }
  > | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  // How many items are being looked through before the import dialogs open.
  const [reviewing, setReviewing] = useState<number | null>(null);
  // Bumped to drop the answer of a review the user cancelled.
  const reviewRun = useRef(0);
  const [importError, setImportError] = useState<{ title: string; error: unknown; retry?: () => void } | null>(null);
  const [pausedImports, setPausedImports] = useState<FolderImportJob[]>([]);
  const [resumingImports, setResumingImports] = useState(false);
  // Import changes seen before the first list arrived, which are newer than it.
  const importChanges = useRef(new Map<string, FolderImportJob>());
  const loadPausedImports = useCallback(async () => {
    try {
      const initial = await window.rolla.library.imports();
      const jobs = new Map(initial.map((job) => [job.id, job]));
      for (const [id, job] of importChanges.current) jobs.set(id, job);
      setPausedImports([...jobs.values()].filter((job) => job.status === "paused"));
    } catch (error) {
      setImportError({
        title: "Couldn’t check for paused imports",
        error,
        retry: () => {
          setImportError(null);
          void loadPausedImports();
        },
      });
    }
  }, []);
  useEffect(() => {
    const unsubscribe = window.rolla.library.onImport((job) => {
      importChanges.current.set(job.id, job);
      setPausedImports((current) => {
        const matches = current.some((item) => item.id === job.id);
        if (!matches && job.status !== "paused") return current;
        const others = current.filter((item) => item.id !== job.id);
        return job.status === "paused" ? [...others, job] : others;
      });
    });
    void loadPausedImports();
    return unsubscribe;
  }, [loadPausedImports]);
  const refreshLibrary = useCallback(() => {
    void reload().catch((error) => notifyError("Couldn’t refresh the library", error));
  }, [reload]);
  // The processing log, refreshed as videos move through processing.
  useEffect(() => {
    let disposed = false;
    let refreshTimer: number | undefined;
    let refreshRunning = false;
    let refreshQueued = false;
    const scheduleRefresh = () => {
      refreshQueued = true;
      if (refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        refreshQueued = false;
        void refresh();
      }, 200);
    };
    const refresh = async () => {
      if (refreshRunning) {
        refreshQueued = true;
        return;
      }
      refreshRunning = true;
      try {
        const nextLogs = await window.rolla.library.logs();
        if (!disposed) {
          setLogs((current) => reuseShallowEqualArray(current, nextLogs));
          setLogsError(null);
        }
      } catch (error) {
        // The last log stays on screen; the failure shows beside it in the Processing view.
        if (!disposed) setLogsError(error);
      } finally {
        refreshRunning = false;
        if (!disposed) {
          setLogsLoaded(true);
          setLogsRetrying(false);
        }
        if (refreshQueued && !disposed) scheduleRefresh();
      }
    };
    void refresh();
    refreshLogs.current = scheduleRefresh;
    const progress = window.rolla.library.onProgress(scheduleRefresh);
    const events = window.rolla.library.onJobEvent(scheduleRefresh);
    return () => {
      disposed = true;
      refreshLogs.current = () => undefined;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      progress();
      events();
    };
  }, []);
  const phaseByInstructional = useMemo(() => {
    const phases = new Map<string, LibraryPhase>();
    for (const item of grouped) {
      const phase = instructionalPhase(item.videos);
      const download = downloadByInstructional.get(item.id);
      // Still downloading counts as being processed, even before its first video is there.
      phases.set(item.id, download && download.state !== "finished" && phase !== "attention" ? "processing" : phase);
    }
    return phases;
  }, [grouped, downloadByInstructional]);
  const favourites = useFavouriteInstructionals();
  const favouriteCount = useMemo(() => grouped.filter((item) => favourites.has(item.id)).length, [grouped, favourites]);
  const statusCounts = useMemo(() => {
    const counts = { processing: 0, ready: 0, attention: 0, empty: 0 };
    for (const itemPhase of phaseByInstructional.values())
      counts[itemPhase] += 1;
    return counts;
  }, [phaseByInstructional]);
  // What ordering and grouping read of each instructional.
  const entryById = useMemo(() => {
    const entries = new Map<string, LibraryEntry>();
    for (const item of grouped)
      entries.set(item.id, {
        id: item.id,
        title: displayTitle(item.title).title,
        createdAt: item.createdAt,
        runtimeMs: item.videos.reduce((total, video) => total + (video.durationMs ?? 0), 0),
        labels: (labels.applied.get(item.id) ?? []).flatMap((assignment) => {
          const label = labels.byId.get(assignment.labelId);
          return label ? [{ id: label.id, kind: label.kind, name: label.name, category: label.category, score: assignment.score }] : [];
        }),
      });
    return entries;
  }, [grouped, labels.applied, labels.byId]);
  const itemById = useMemo(() => new Map(grouped.map((item) => [item.id, item])), [grouped]);
  // View and search, before labels: the rail counts within these.
  const searchedGrouped = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return grouped.filter(
      (item) =>
        (view === "all" || view === "recent" || (view === "favourites" ? favourites.has(item.id) : phaseByInstructional.get(item.id) === view)) &&
        (!term ||
          item.title.toLocaleLowerCase().includes(term) ||
          item.videos.some((video) =>
            `${video.title} ${video.sourcePath}`
              .toLocaleLowerCase()
              .includes(term),
          ) ||
          (labels.applied.get(item.id) ?? []).some((assignment) =>
            labels.byId.get(assignment.labelId)?.name.toLocaleLowerCase().includes(term),
          )),
    );
  }, [grouped, view, favourites, phaseByInstructional, query, labels.applied, labels.byId]);
  const passesLabels = useLabelFilter(labels, labelFilter);
  const filteredGrouped = useMemo(
    () =>
      searchedGrouped.filter(
        (item) =>
          passesLabels(item.id) &&
          (!area || (entryById.get(item.id)?.labels ?? []).some((label) => label.kind === "technique" && label.category === area)),
      ),
    [searchedGrouped, passesLabels, area, entryById],
  );
  const searchedIds = useMemo(() => searchedGrouped.map((item) => item.id), [searchedGrouped]);
  const toggleLabelFilter = (labelId: string) =>
    onLabelFilterChange(labelFilter.includes(labelId) ? labelFilter.filter((id) => id !== labelId) : [...labelFilter, labelId]);
  // "Recently added" is the whole list, newest first, whatever the saved order and grouping.
  const byArea = groupBy === "area" && view !== "recent";
  const activeSort: LibraryAreaSort = view === "recent" ? "recent" : byArea ? areaSort : sort;
  const sortedEntries = useMemo(
    () => sortEntries(filteredGrouped.flatMap((item) => entryById.get(item.id) ?? []), activeSort),
    [filteredGrouped, entryById, activeSort],
  );
  const shelves = useMemo(
    () => (view === "all" && !query.trim() ? buildShelves(sortedEntries, groupBy, labels.library?.categories ?? [], activeSort === "relevance") : []),
    [view, query, sortedEntries, groupBy, labels.library, activeSort],
  );
  // One shelf is no grouping: list it whole.
  const shelved = shelves.length > 1;
  const newest = useMemo(
    () => (shelved && !labelFilter.length && !area && activeSort !== "recent" ? sortEntries(sortedEntries, "recent") : []),
    [shelved, labelFilter, area, activeSort, sortedEntries],
  );
  const shelfLimit = layout === "list" ? LIST_SHELF_ROWS : columns;
  const displayedEntries = useMemo(
    () => (shelved ? [] : sortedEntries.slice(0, visibleInstructionals)),
    [shelved, sortedEntries, visibleInstructionals],
  );
  useEffect(() => {
    setVisibleInstructionals(INSTRUCTIONAL_PAGE_SIZE);
  }, [view, query, labelFilter, area, activeSort, groupBy]);
  useEffect(() => {
    setExpandedShelves(new Set());
  }, [groupBy]);
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const measure = () => {
      const style = getComputedStyle(main);
      const width = main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setColumns(Math.max(1, Math.floor((width + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const sentinel = paginationSentinelRef.current;
    if (!sentinel || displayedEntries.length >= sortedEntries.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleInstructionals((count) =>
          Math.min(count + INSTRUCTIONAL_PAGE_SIZE, sortedEntries.length),
        );
      },
      { rootMargin: "320px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [displayedEntries.length, sortedEntries.length]);
  const importPaths = async (paths: string[]) => {
    if (!paths.length) return;
    const run = ++reviewRun.current;
    setImportError(null);
    setImporting("Reviewing selected media…");
    setReviewing(paths.length);
    try {
      const folders = await window.rolla.library.previewFolders(paths);
      const media = await window.rolla.library.inspectFiles(paths);
      if (run !== reviewRun.current) return;
      const looseMedia = media.videoPaths.length
        ? {
            title:
              media.videoPaths[0]
                .split(/[\\/]/)
                .pop()
                ?.replace(/\.[^.]+$/, "") || "New instructional",
            paths: media.videoPaths,
            coverPaths: media.imagePaths,
            coverPath: media.coverPath,
          }
        : null;
      if (folders.length) {
        setPendingLooseMedia(looseMedia);
        setFolderDialog(
          folders.map((folder) => ({ ...folder, selected: true })),
        );
        return;
      }
      if (!looseMedia) {
        setImportError({
          title: "No videos to add",
          error: "No decodable video files were found in the selected items.",
        });
        return;
      }
      setNameDialog(looseMedia);
    } catch (error) {
      if (run === reviewRun.current) setImportError({ title: "Couldn’t review the selected media", error });
    } finally {
      if (run === reviewRun.current) {
        setImporting(null);
        setReviewing(null);
      }
    }
  };
  // The folders keep being read in the main process; their answer is dropped when it comes.
  const cancelReview = () => {
    reviewRun.current += 1;
    setImporting(null);
    setReviewing(null);
  };
  const chooseImportItems = async () => {
    try {
      const paths = await window.rolla.library.chooseImportItems();
      if (paths.length) await importPaths(paths);
    } catch (error) {
      setImportError({ title: "Couldn’t open the file picker", error });
    }
  };
  useEffect(() => {
    if (!importRequested) return;
    onImportRequestHandled();
    setSourcesOpen(true);
  }, [importRequested]);
  const confirmFolders = async () => {
    if (!folderDialog) return;
    const selected = folderDialog
      .filter((folder) => folder.selected && folder.title.trim())
      .map((folder) => ({ folder: folder.folder, title: folder.title.trim() }));
    if (!selected.length) return;
    setImportError(null);
    setImporting("Adding instructional videos…");
    try {
      await window.rolla.library.queueFolders(selected);
    } catch (error) {
      setImportError({ title: "Couldn’t add the folders", error });
      return;
    } finally {
      setImporting(null);
    }
    setFolderDialog(null);
    if (pendingLooseMedia) setNameDialog(pendingLooseMedia);
    setPendingLooseMedia(null);
    // The folders are queued: the library and log catch up in the background.
    refreshLibrary();
    refreshLogs.current();
  };
  const confirmName = async () => {
    if (!nameDialog?.title.trim()) return;
    setImportError(null);
    setImporting("Adding instructional videos…");
    let createdId = nameDialog.createdId;
    try {
      if (!createdId) {
        const instructional = nameDialog.coverPath
          ? await window.rolla.library.createInstructional(
              nameDialog.title.trim(),
              nameDialog.coverPath,
            )
          : await addInstructional(nameDialog.title.trim());
        createdId = instructional.id;
        setNameDialog((current) => current && { ...current, createdId });
      }
      if (nameDialog.paths.length)
        await window.rolla.library.importFiles(createdId, nameDialog.paths);
    } catch (error) {
      setImportError({
        title: createdId ? "Couldn’t add the videos to it" : "Couldn’t create the instructional",
        error,
      });
      return;
    } finally {
      setImporting(null);
    }
    setNameDialog(null);
    refreshLibrary();
    refreshLogs.current();
  };
  const resumeImports = async () => {
    setResumingImports(true);
    try {
      await window.rolla.library.resumeImports();
    } catch (error) {
      setImportError({ title: "Couldn’t retry the paused imports", error });
    } finally {
      setResumingImports(false);
    }
  };
  // The import dialogs share one backdrop, so moving from one to the next swaps the card
  // instead of fading the whole screen out and in again. Reading the selected items only
  // gets a dialog when it takes a moment.
  const reviewShown = useDelayedFlag(reviewing !== null, 300);
  const importKind = folderDialog ? "folders" : nameDialog ? "name" : reviewing !== null && reviewShown ? "review" : null;
  const importModal = usePresence(importKind !== null);
  const shownImportKind = useLastDefined(importKind);
  const shownFolders = useLastDefined(folderDialog);
  const shownName = useLastDefined(nameDialog);
  const shownReviewCount = useLastDefined(reviewing) ?? 1;
  const fanatics = usePresence(fanaticsOpen);
  const youtube = usePresence(youtubeSource !== null);
  const shownYoutubeSource = useLastDefined(youtubeSource);
  const importErrorNotice = importError && (
    <ErrorNotice compact className="import-notice" title={importError.title} error={importError.error} onRetry={importError.retry}>
      {!importKind && (
        <button type="button" className="import-notice-dismiss" onClick={() => setImportError(null)}>
          Dismiss
        </button>
      )}
    </ErrorNotice>
  );
  // Instructionals already listed mean the listing has arrived, whatever the flag says.
  const libraryPending = !libraryLoaded && !grouped.length;
  const skeletonCount = layout === "list" ? 8 : Math.min(columns * 2, 12);
  return (
    <section
      className={`videos-page${dragging ? " dragging" : ""}`}
      onDragOver={(event) => {
        // Files from outside the app; the rail's own drags are not an import.
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(false);
        void importPaths(
          Array.from(event.dataTransfer.files)
            .map((file) => window.rolla.files.path(file))
            .filter(Boolean),
        );
      }}
    >
      {grouped.length > 0 && (
        <LibraryRail
          labels={labels}
          scope={searchedIds}
          total={grouped.length}
          favouriteCount={favouriteCount}
          statusCounts={statusCounts}
          view={view}
          onView={(next) => { setView(next); setTab("library"); }}
          selected={labelFilter}
          onToggleLabel={(labelId) => { toggleLabelFilter(labelId); setTab("library"); }}
          area={area}
          onArea={(next) => { setArea(next); setTab("library"); }}
          onReset={() => {
            setTab("library");
            setView("all");
            setArea(null);
            onLabelFilterChange([]);
          }}
        />
      )}
      {libraryPending && <LibraryRailSkeleton />}
      <div className="library-main" ref={mainRef} style={{ "--library-columns": columns } as CSSProperties}>
      <div className="library-head">
        <div>
          <h1>Instructionals</h1>
          {grouped.length > 0 && <LibrarySummary grouped={grouped} />}
          {libraryPending && <Skeleton className="library-summary-skeleton" width={280} height={13} />}
        </div>
        <button
          className="import-media"
          onClick={() => setFanaticsOpen(true)}
          title="Add instructionals you bought on BJJ Fanatics"
        >
          <ShoppingBag size={17} /> Synchronize Your BJJ Fanatics Account
        </button>
        <AddInstructionalButton
          className="import-media primary"
          busy={Boolean(importing)}
          open={sourcesOpen}
          onOpenChange={setSourcesOpen}
          onLocal={() => void chooseImportItems()}
          onYouTube={setYoutubeSource}
        />
      </div>
      {youtube.mounted && shownYoutubeSource && (
        <YouTubePanel
          presence={youtube.state}
          source={shownYoutubeSource}
          onSource={setYoutubeSource}
          onClose={() => setYoutubeSource(null)}
          onAdded={refreshLibrary}
        />
      )}
      {fanatics.mounted && (
        <FanaticsPanel
          presence={fanatics.state}
          onClose={() => setFanaticsOpen(false)}
          onLibraryChanged={refreshLibrary}
        />
      )}
      <div className="library-tabs" role="tablist" aria-label="Instructionals page">
        <button type="button" role="tab" aria-selected={tab === "library"} className={tab === "library" ? "selected" : ""} onClick={() => setTab("library")}>
          <LayoutGrid size={16} /> Library{" "}
          {!libraryPending ? <span className="library-tab-count">{grouped.length}</span> : <Skeleton width={26} height={17} radius={999} />}
        </button>
        <button type="button" role="tab" aria-selected={tab === "labels"} className={tab === "labels" ? "selected" : ""} onClick={() => setTab("labels")}>
          <Tags size={16} /> Labels <span className="library-tab-count">{labelCount}</span>
        </button>
      </div>
      {tab === "labels" && (
        <div className="library-tab-panel" key="labels">
          <LabelsPage
            embedded
            state={labels}
            onShowInstructionals={(labelId) => {
              onLabelFilterChange([labelId]);
              setTab("library");
            }}
          />
        </div>
      )}
      {tab === "library" && (<div className="library-tab-panel" key="library">
      {grouped.length > 0 && (
        <div className="library-list-controls">
          <label className="instructional-search">
            <Search size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search titles, instructors and techniques"
              aria-label="Search instructionals"
            />
          </label>
          {filteredGrouped.length !== grouped.length && (
            <span className="library-count" aria-live="polite">
              {filteredGrouped.length} of {grouped.length}
            </span>
          )}
          <div className="library-view-controls">
          <label className="library-pick">
            <span>Group</span>
            <select
              value={view === "recent" ? "none" : groupBy}
              disabled={view === "recent"}
              onChange={(event) => prefer({ groupBy: event.target.value as LibraryGroupBy })}
            >
              {LIBRARY_GROUPS.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <ChevronDown size={14} />
          </label>
          <label className="library-pick">
            <span>Sort</span>
            <select
              value={activeSort}
              disabled={view === "recent"}
              onChange={(event) =>
                prefer(byArea ? { areaSort: event.target.value as LibraryAreaSort } : { sort: event.target.value as LibrarySort })
              }
            >
              {(byArea ? LIBRARY_AREA_SORTS : LIBRARY_SORTS).map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <ChevronDown size={14} />
          </label>
          <div className="library-layout" role="group" aria-label="Layout">
            <button type="button" className={layout === "grid" ? "selected" : ""} aria-pressed={layout === "grid"} aria-label="Grid" title="Grid" onClick={() => prefer({ layout: "grid" })}>
              <LayoutGrid size={16} />
            </button>
            <button type="button" className={layout === "list" ? "selected" : ""} aria-pressed={layout === "list"} aria-label="List" title="List" onClick={() => prefer({ layout: "list" })}>
              <List size={16} />
            </button>
          </div>
          </div>
        </div>
      )}
      <SelectedLabels state={labels} selected={labelFilter} onChange={onLabelFilterChange} />
      {!importKind && importErrorNotice}
      <YouTubeDownloads imports={youtubeImports} onChanged={refreshLibrary} />
      {pausedImports.length > 0 && (
        <div className="import-error import-paused" role="status">
          {pausedImports.map((job) => (
            <p key={job.id}><strong>{job.title}</strong> — {job.error || "Import paused."}</p>
          ))}
          <button type="button" onClick={() => void resumeImports()} disabled={resumingImports} aria-busy={resumingImports}>
            {resumingImports && <LoaderCircle className="spin" size={14} />}
            {resumingImports ? "Retrying…" : "Retry paused imports"}
          </button>
        </div>
      )}
      {libraryPending && (
        <LoadingRegion label="Loading your library…" className="library-skeleton">
          <div className={layout === "list" ? "instructional-list" : "instructional-grid"}>
            {Array.from({ length: skeletonCount }, (_, index) => <InstructionalSkeleton key={index} row={layout === "list"} />)}
          </div>
        </LoadingRegion>
      )}
      {!libraryPending && !grouped.length && (
        <div className="drop-empty rise-in">
          <Upload size={42} />
          <h2>Add your first instructional</h2>
          <p>Add videos, folders or a YouTube playlist, or drop files anywhere on this page.</p>
          <div className="drop-empty-actions">
            <AddInstructionalButton
              className="new"
              busy={Boolean(importing)}
              open={emptySourcesOpen}
              onOpenChange={setEmptySourcesOpen}
              onLocal={() => void chooseImportItems()}
              onYouTube={setYoutubeSource}
            />
            <button
              type="button"
              className="setup-secondary"
              onClick={() => setFanaticsOpen(true)}
            >
              <ShoppingBag size={17} /> Synchronize Your BJJ Fanatics Account
            </button>
            <SampleButton pending={samplePending} onClick={onTrySample} />
          </div>
          {sampleError && (
            <p className="setup-error" role="alert">
              {sampleError}
            </p>
          )}
        </div>
      )}
      {grouped.length > 0 && !filteredGrouped.length && (view === "favourites" && !favouriteCount ? (
        <div className="drop-empty search-empty fade-in">
          <Star size={42} />
          <h2>No favourites yet</h2>
          <p>Star an instructional to keep it here.</p>
        </div>
      ) : (
        <div className="drop-empty search-empty fade-in">
          <Search size={42} />
          <h2>No matching instructionals</h2>
          <p>Try another search, or fewer filters.</p>
        </div>
      ))}
      {(() => {
        const card = (id: string, subline: "instructor" | "techniques") => {
          const item = itemById.get(id);
          if (!item) return null;
          return (
            <InstructionalCard
              key={id}
              item={item}
              download={downloadByInstructional.get(id) ?? null}
              layout={layout}
              subline={subline}
              onWatch={() => onWatch(id)}
              onChanged={refreshLibrary}
              labels={labels}
              onEditLabels={() => setEditingLabels(id)}
              onAdd={() => window.rolla.library.addVideos(id).then(refreshLibrary)}
              onDelete={() => window.rolla.library.deleteInstructional(id)}
            />
          );
        };
        const listClass = layout === "list" ? "instructional-list" : "instructional-grid";
        // Filtered to one instructor, every card would repeat the name.
        const oneInstructor = labelFilter.filter((id) => labels.byId.get(id)?.kind === "instructor").length === 1;
        if (!shelved)
          return (
            <div className={`${listClass} library-flat`}>
              {displayedEntries.map((entry) => card(entry.id, oneInstructor ? "techniques" : "instructor"))}
            </div>
          );
        return (
          <>
            {newest.length > shelfLimit && (
              <section className="library-shelf" aria-label="Recently added">
                <div className="library-shelf-head">
                  <h2>Recently added</h2>
                  <button type="button" onClick={() => setView("recent")}>
                    Show all <ChevronRight size={15} />
                  </button>
                </div>
                <div className={listClass}>
                  {newest.slice(0, shelfLimit).map((entry) => card(entry.id, "instructor"))}
                </div>
              </section>
            )}
            {shelves.map((shelf) => {
              const open = expandedShelves.has(shelf.id);
              const runtime = shelf.items.reduce((total, id) => total + (entryById.get(id)?.runtimeMs ?? 0), 0);
              return (
                <section className="library-shelf" key={shelf.id} aria-label={shelf.name}>
                  <div className="library-shelf-head">
                    <h2>{shelf.name}</h2>
                    <span>
                      {shelf.items.length} instructional{shelf.items.length === 1 ? "" : "s"}
                      {runtime >= 3_600_000 ? ` · ${Math.round(runtime / 3_600_000)}h` : ""}
                    </span>
                    {shelf.items.length > shelfLimit && (
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() =>
                          setExpandedShelves((current) => {
                            const next = new Set(current);
                            if (open) next.delete(shelf.id);
                            else next.add(shelf.id);
                            return next;
                          })
                        }
                      >
                        {open ? "Show fewer" : `Show all ${shelf.items.length}`}
                        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </button>
                    )}
                  </div>
                  <div className={listClass}>
                    {(open ? shelf.items : shelf.items.slice(0, shelfLimit)).map((id) =>
                      card(id, groupBy === "instructor" && shelf.id !== "other" ? "techniques" : "instructor"),
                    )}
                  </div>
                </section>
              );
            })}
          </>
        );
      })()}
      {!shelved && displayedEntries.length < sortedEntries.length && (
        <div
          ref={paginationSentinelRef}
          className="instructional-pagination"
          aria-live="polite"
        >
          Showing {displayedEntries.length} of {sortedEntries.length}
        </div>
      )}
      {view === "processing" && logsError !== null && (
        <ErrorNotice
          compact
          className="processing-log-notice"
          title="Couldn’t load the processing activity"
          error={logsError}
          retrying={logsRetrying}
          onRetry={() => {
            setLogsRetrying(true);
            refreshLogs.current();
          }}
        />
      )}
      {view === "processing" && !logsLoaded && (
        <LoadingRegion label="Loading processing activity…" className="processing-log-loading">
          <Skeleton height={38} radius={9} />
        </LoadingRegion>
      )}
      {view === "processing" && logs.length > 0 && (
        <details className="processing-log fade-in">
          <summary>Processing activity</summary>
          {logs.slice(0, 8).map((entry, index) => (
            <div key={`${entry.at}-${index}`}>
              <time>{entry.at}</time>
              {entry.message}
            </div>
          ))}
        </details>
      )}
      </div>)}
      {tab === "library" && editingLabels && (() => {
        const item = grouped.find((entry) => entry.id === editingLabels);
        return item ? <LabelEditor instructionalId={item.id} title={item.title} state={labels} onClose={() => setEditingLabels(null)} /> : null;
      })()}
      {importModal.mounted && (
        <div className="modal-backdrop import-backdrop" role="presentation" data-presence={importModal.state}>
          {shownImportKind === "review" && (
            <div className="modal folder-import-modal import-review" key="review" role="dialog" aria-label="Reviewing selected media">
              <Upload />
              <h2>Reviewing selected media…</h2>
              <p>Looking through what you chose for videos, folders and cover images.</p>
              <LoadingRegion label="Reviewing selected media…" className="folder-import-list" delay={0}>
                {Array.from({ length: Math.min(shownReviewCount, 5) }, (_, index) => (
                  <div className="folder-import-row import-review-row" key={index}>
                    <Skeleton width={16} height={16} radius={4} />
                    <Skeleton width={74} height={50} radius={5} />
                    <span className="folder-import-details">
                      <Skeleton height={38} radius={8} />
                      <Skeleton width="45%" height={10} />
                    </span>
                  </div>
                ))}
              </LoadingRegion>
              <div className="folder-import-actions">
                <button type="button" onClick={cancelReview}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {shownImportKind === "name" && shownName && (
            <form
              className="modal"
              key="name"
              onSubmit={(event) => {
                event.preventDefault();
                void confirmName();
              }}
            >
              <button
                type="button"
                className="close"
                onClick={() => {
                  setNameDialog(null);
                  setImportError(null);
                }}
              >
                ×
              </button>
              <Upload />
              <h2>Name instructional</h2>
              <p>
                {shownName.paths.length
                  ? `${shownName.paths.length} dropped videos will be added to this instructional.`
                  : "Create an empty instructional, then add videos."}
              </p>
              <input
                autoFocus
                value={shownName.title}
                onChange={(event) =>
                  setNameDialog(
                    (current) =>
                      current && { ...current, title: event.target.value },
                  )
                }
                placeholder="e.g. Guard Passing Fundamentals"
              />
              {shownName.coverPaths.length > 1 && (
                <label className="cover-picker">
                  Choose the instructional cover image
                  <select
                    value={shownName.coverPath ?? ""}
                    onChange={(event) =>
                      setNameDialog(
                        (current) =>
                          current && {
                            ...current,
                            coverPath: event.target.value || null,
                          },
                      )
                    }
                  >
                    <option value="">No cover image</option>
                    {shownName.coverPaths.map((path) => (
                      <option key={path} value={path}>
                        {path.split(/[\\/]/).pop()}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {importErrorNotice}
              <button type="submit" className="new" disabled={Boolean(importing)} aria-busy={Boolean(importing)}>
                {importing && <LoaderCircle className="spin" size={16} />}
                {importing ? "Adding…" : "Create instructional"}
              </button>
            </form>
          )}
          {shownImportKind === "folders" && shownFolders && (
            <form
              className="modal folder-import-modal"
              key="folders"
              onSubmit={(event) => {
                event.preventDefault();
                void confirmFolders();
              }}
            >
              <button
                type="button"
                className="close"
                onClick={() => {
                  setFolderDialog(null);
                  setPendingLooseMedia(null);
                  setImportError(null);
                }}
              >
                ×
              </button>
              <Upload />
              <h2>Import folders as instructionals</h2>
              <p>
                Review the detected folders before adding them. They will scan and
                validate safely in the background.
              </p>
              <div className="folder-import-list stagger-in">
                {shownFolders.map((folder, index) => (
                  <label
                    className={
                      folder.selected
                        ? "folder-import-row"
                        : "folder-import-row unchecked"
                    }
                    key={folder.folder}
                  >
                    <input
                      type="checkbox"
                      checked={folder.selected}
                      onChange={(event) =>
                        setFolderDialog(
                          (current) =>
                            current?.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, selected: event.target.checked }
                                : item,
                            ) ?? null,
                        )
                      }
                      aria-label={`Import ${folder.title}`}
                    />
                    {folder.coverPath ? (
                      <img src={mediaUrl(folder.coverPath)} alt="" />
                    ) : (
                      <div className="folder-cover-placeholder">
                        <Film />
                      </div>
                    )}
                    <span className="folder-import-details">
                      <input
                        value={folder.title}
                        onChange={(event) =>
                          setFolderDialog(
                            (current) =>
                              current?.map((item, itemIndex) =>
                                itemIndex === index
                                  ? { ...item, title: event.target.value }
                                  : item,
                              ) ?? null,
                          )
                        }
                        aria-label="Instructional name"
                      />
                      <small>
                        {folder.videoCount === null
                          ? "Video count will be checked in the background"
                          : `${folder.videoCount} validated ${folder.videoCount === 1 ? "video" : "videos"}`}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
              {importErrorNotice}
              <div className="folder-import-actions">
                <button
                  type="button"
                  onClick={() => {
                    setFolderDialog(null);
                    setPendingLooseMedia(null);
                    setImportError(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="new"
                  aria-busy={Boolean(importing)}
                  disabled={
                    Boolean(importing) ||
                    !shownFolders.some(
                      (folder) => folder.selected && folder.title.trim(),
                    )
                  }
                >
                  {importing && <LoaderCircle className="spin" size={16} />}
                  {importing
                    ? "Queueing…"
                    : `Add selected (${shownFolders.filter((folder) => folder.selected && folder.title.trim()).length})`}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
      </div>
    </section>
  );
}

/** The library in one line, under the page title. */
function LibrarySummary({ grouped }: { grouped: Array<Instructional & { videos: Video[] }> }): ReactElement {
  const videos = grouped.flatMap((item) => item.videos);
  const ready = videos.filter((video) => video.stage === "ready").length;
  const runtime = videos.reduce((total, video) => total + (video.durationMs ?? 0), 0);
  const parts = [
    `${grouped.length.toLocaleString()} instructional${grouped.length === 1 ? "" : "s"}`,
    `${videos.length.toLocaleString()} video${videos.length === 1 ? "" : "s"}`,
    runtime >= 3_600_000 ? `${Math.round(runtime / 3_600_000).toLocaleString()} hours` : runtime ? runtimeLabel(runtime) : null,
    !videos.length ? null : ready === videos.length ? "all ready to analyse" : `${ready.toLocaleString()} of ${videos.length.toLocaleString()} ready to analyse`,
  ].filter(Boolean);
  return <p className="library-summary">{parts.join(" · ")}</p>;
}
/** A gray card (or row) in the shape of an instructional, while the library is read. */
function InstructionalSkeleton({ row }: { row: boolean }): ReactElement {
  if (row)
    return (
      <div className="instructional row instructional-skeleton" aria-hidden="true">
        <Skeleton className="instructional-skeleton-cover" height="auto" radius={6} />
        <Skeleton width="72%" height={13} />
        <Skeleton width="60%" height={11} />
        <Skeleton width="80%" height={11} />
        <Skeleton width="70%" height={10} />
      </div>
    );
  return (
    <div className="instructional instructional-skeleton" aria-hidden="true">
      <Skeleton className="instructional-skeleton-cover" height="auto" radius={10} />
      <Skeleton width="86%" height={14} style={{ marginTop: 11 }} />
      <Skeleton width="58%" height={11} style={{ marginTop: 8 }} />
      <Skeleton width="42%" height={10} style={{ marginTop: 8 }} />
    </div>
  );
}
const chipStage: Partial<Record<Video["stage"], string>> = {
  queued: "Queued",
  waiting_for_source: "Downloading",
  inspecting: "Inspecting",
  extracting_subtitles: "Reading subtitles",
  extracting_audio: "Preparing audio",
  transcribing: "Transcribing",
  indexing: "Indexing",
};
function InstructionalCard({
  item,
  download,
  onWatch,
  onAdd,
  onDelete,
  onChanged,
  labels,
  onEditLabels,
  layout,
  subline,
}: {
  item: Instructional & { videos: Video[] };
  /** Its videos are coming from YouTube. */
  download: YouTubeImport | null;
  onWatch: () => void;
  /** Picks videos and adds them; rejects when that fails. */
  onAdd: () => Promise<unknown>;
  /** Asks, then deletes; true when it was deleted. */
  onDelete: () => Promise<boolean>;
  onChanged: () => void;
  labels: LabelState;
  onEditLabels: () => void;
  layout: LibraryLayout;
  /** The card's second line. A shelf that already names the instructor shows techniques instead. */
  subline: "instructor" | "techniques";
}): ReactElement {
  // A cover whose file can't be loaded falls back to the placeholder.
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const [landscape, setLandscape] = useState(false);
  const [coverVersion, setCoverVersion] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = usePresence(menuOpen, 120);
  const menuRef = useRef<HTMLDivElement>(null);
  // An action from the menu is running: the menu button spins until it is done.
  const [pending, setPending] = useState(false);
  // Deleted: fades out before the list closes the gap.
  const [removing, setRemoving] = useState(false);
  const cover =
    item.coverThumbnailPath && item.coverThumbnailPath !== failedCover
      ? item.coverThumbnailPath
      : null;
  const coverSrc = cover ? `${mediaUrl(cover)}${coverVersion ? `?v=${coverVersion}` : ""}` : null;
  // The cover shimmers until its picture has loaded, then fades in.
  const [loadedCover, setLoadedCover] = useState<string | null>(null);
  const coverLoading = coverSrc !== null && loadedCover !== coverSrc;
  const labelAssignments = labels.applied.get(item.id) ?? [];
  const parsed = useMemo(() => displayTitle(item.title), [item.title]);
  const title = parsed.title;
  // The title names the instructor most often; otherwise an instructor label does.
  const instructor = parsed.instructor ?? (labelAssignments
    .map((assignment) => labels.byId.get(assignment.labelId))
    .filter((label) => label?.kind === "instructor")
    .map((label) => label!.name)
    .join(" & ") || null);
  const count = item.videos.length;
  const ready = item.videos.filter((video) => video.stage === "ready").length;
  const processingVideos = item.videos.filter(
    (video) =>
      !["ready", "warning", "failed", "cancelled"].includes(video.stage),
  );
  // Videos whose processing failed, ended with a warning, or was cancelled: the ones retry runs again.
  const problemVideos = item.videos.filter((video) =>
    ["warning", "failed", "cancelled"].includes(video.stage),
  );
  const problem = problemVideos.length;
  const missing = item.videos.filter(
    (video) => video.availability !== "available",
  ).length;
  const transcribed = item.videos.some((video) => video.transcriptOrigin);
  const duration = item.videos.reduce(
    (total, video) => total + (video.durationMs ?? 0),
    0,
  );
  // How much of it has been watched in the player, over the length of all its videos.
  const watched = watchedPercent(item.videos, useWatched());
  const favourite = useFavouriteInstructionals().has(item.id);
  const progress = count
    ? item.videos.reduce(
        (total, video) =>
          total + (video.stage === "ready" ? 100 : video.progress),
        0,
      ) / count
    : 0;
  // One chip at most: what needs you first, then work in progress, then offline files.
  const chip = problem
    ? { kind: "attention", icon: <AlertTriangle aria-hidden="true" />, label: `${problem} need${problem === 1 ? "s" : ""} attention` }
    : download?.state === "stopped"
      ? { kind: "attention", icon: <AlertTriangle aria-hidden="true" />, label: "Download stopped" }
    : download?.state === "waiting"
      ? { kind: "offline", icon: <CloudOff aria-hidden="true" />, label: "Waiting for YouTube" }
    : download && download.state !== "finished"
      ? { kind: "processing", icon: <LoaderCircle aria-hidden="true" />, label: `Downloading ${Math.min(download.done + 1, download.total)}/${download.total}` }
    : processingVideos.length
      ? { kind: "processing", icon: <LoaderCircle aria-hidden="true" />, label: `${chipStage[processingVideos.find((video) => video.stage !== "queued")?.stage ?? "queued"] ?? "Processing"} ${ready}/${count}` }
      : missing
        ? { kind: "offline", icon: <CloudOff aria-hidden="true" />, label: `${missing} file${missing === 1 ? "" : "s"} offline` }
        : null;
  // Labels come strongest first: the two techniques the instructional is most about.
  const techniques = labelAssignments
    .map((assignment) => labels.byId.get(assignment.labelId))
    .filter((label) => label?.kind === "technique")
    .slice(0, 2)
    .map((label) => label!.name)
    .join(" · ");
  const row = layout === "list";
  // Before its first video arrives there is nothing to play, but its cover already shows.
  const arriving = !count && download !== null && download.state !== "finished";
  const sub = row ? instructor : subline === "techniques" ? techniques || instructor : instructor || techniques;
  const chipNode = chip && (
    <span key={chip.kind} className={`instructional-chip ${chip.kind}`}>
      {chip.icon}
      {chip.label}
    </span>
  );
  const meta = [
    `${count} video${count === 1 ? "" : "s"}`,
    duration ? runtimeLabel(duration) : null,
    // On a card the cover says it; a row's cover is too small to.
    row && watched ? `${watched}% watched` : null,
  ].filter(Boolean).join(" · ");

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  const menuAction = (action: () => void) => () => { setMenuOpen(false); action(); };
  // Runs one card action at a time; a failure is reported, since the menu that started it has closed.
  const run = (failure: string, action: () => Promise<unknown>) => () => {
    if (pending) return;
    setPending(true);
    void action()
      .catch((error) => notifyError(failure, error))
      .finally(() => setPending(false));
  };
  const add = run("Couldn’t add the videos", onAdd);
  const remove = run("Couldn’t delete the instructional", async () => {
    if (!(await onDelete())) return;
    setRemoving(true);
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    onChanged();
  });
  const changeCover = run("Couldn’t change the cover", async () => {
    if (!(await window.rolla.library.setCover(item.id))) return;
    setFailedCover(null);
    setCoverVersion(Date.now());
    onChanged();
  });
  const retryProblems = run("Couldn’t retry the failed videos", async () => {
    await Promise.all(problemVideos.map((video) => window.rolla.library.retry(video.id)));
    onChanged();
  });
  const refreshTranscripts = run("Couldn’t refresh the transcripts", async () => {
    await window.rolla.library.refreshTerminology(item.id);
    onChanged();
  });
  return (
    <section
      className={`instructional${row ? " row" : ""}${menuOpen ? " menu-open" : ""}${pending ? " pending" : ""}${removing ? " removing" : ""}`}
      aria-label={item.title}
      aria-busy={pending}
    >
      {count || arriving ? (
        <div className={`instructional-cover-frame${landscape ? " landscape" : ""}${coverLoading ? " cover-loading" : ""}${arriving ? " arriving" : ""}`} onClick={count ? onWatch : undefined} title={count ? `Watch ${item.title}` : `${item.title} is downloading from YouTube`}>
          {coverSrc ? (
            <img
              className={`instructional-cover${coverLoading ? "" : " loaded"}`}
              src={coverSrc}
              alt=""
              loading="lazy"
              decoding="async"
              onLoad={(event) => {
                setLandscape(event.currentTarget.naturalWidth > event.currentTarget.naturalHeight);
                setLoadedCover(coverSrc);
              }}
              onError={() => setFailedCover(cover)}
            />
          ) : (
            <div className="instructional-cover placeholder" role="img" aria-label={`No cover image for ${item.title}`}>
              <strong>{title}</strong>
              <span><ImageOff aria-hidden="true" /> No cover image</span>
            </div>
          )}
          {!row && chipNode}
          {processingVideos.length === 0 && watched > 0 && (
            <div className="instructional-watched" role="progressbar" aria-label={`Watched ${watched}% of ${item.title}`} aria-valuenow={watched} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${watched}%` }} />
            </div>
          )}
          {processingVideos.length === 0 && watched > 0 && !row && (
            <span className="instructional-watched-label" aria-hidden="true">{watched === 100 ? "Watched" : `${watched}% watched`}</span>
          )}
          {processingVideos.length > 0 && (
            <div className="instructional-progress" role="progressbar" aria-label={`Processing progress for ${item.title}`} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${progress}%` }} />
            </div>
          )}
          {/* Clicking anywhere on the cover plays it; this only says so. */}
          {count > 0 && (
            <div className="instructional-hover" aria-hidden="true">
              <span className="instructional-play"><Play /></span>
            </div>
          )}
        </div>
      ) : (
        <div className="instructional-cover-frame empty">
          <p>No videos yet</p>
          <button className="primary" onClick={add} disabled={pending}>
            {pending ? <LoaderCircle className="spin" size={15} /> : <Upload size={15} />} Add videos
          </button>
        </div>
      )}
      <button
        className={`instructional-favourite${favourite ? " on" : ""}`}
        aria-pressed={favourite}
        aria-label={`Favourite: ${item.title}`}
        title={favourite ? "Remove from favourites" : "Add to favourites"}
        onClick={() => setInstructionalFavourite(item.id, !favourite)}
      >
        <Star size={16} fill={favourite ? "currentColor" : "none"} />
      </button>
      <div className="instructional-menu" ref={menuRef}>
        <button
          className="instructional-menu-button"
          aria-label={`More actions for ${item.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={pending}
          onClick={() => setMenuOpen((value) => !value)}
        >
          {pending ? <LoaderCircle className="spin" size={17} /> : <MoreHorizontal size={17} />}
        </button>
        {menu.mounted && (
          <div className="instructional-menu-list" role="menu" data-presence={menu.state}>
            <button role="menuitem" onClick={menuAction(add)}>
              <Upload size={15} /> Add videos
            </button>
            <button role="menuitem" onClick={menuAction(changeCover)}>
              <ImagePlus size={15} /> Change cover
            </button>
            <button role="menuitem" onClick={menuAction(onEditLabels)}>
              <Tag size={15} /> Edit labels
            </button>
            {problem > 0 && (
              <button
                role="menuitem"
                title="Process these videos again from the start"
                onClick={menuAction(retryProblems)}
              >
                <RefreshCw size={15} /> Retry {problem} failed video{problem === 1 ? "" : "s"}
              </button>
            )}
            {transcribed && (
              <button
                role="menuitem"
                title="Transcribe this instructional's local Whisper videos again with the current BJJ terminology prompt; embedded subtitles are reindexed"
                onClick={menuAction(refreshTranscripts)}
              >
                <Languages size={15} /> Refresh transcripts
              </button>
            )}
            {watched > 0 && (
              <button role="menuitem" title="Forget what you have watched of it, so it shows 0% watched" onClick={menuAction(() => clearWatched(item.id, item.videos.map((video) => video.id)))}>
                <EyeOff size={15} /> Mark as unwatched
              </button>
            )}
            <hr />
            <button role="menuitem" className="danger" onClick={menuAction(remove)}>
              <Trash2 size={15} /> Delete instructional
            </button>
          </div>
        )}
      </div>
      <button className="instructional-name" title={item.title} onClick={count ? onWatch : arriving ? undefined : add}>
        {title}
      </button>
      <p className="instructional-sub" title={sub ?? undefined}>{sub}</p>
      {row && <p className="instructional-techniques" title={techniques}>{techniques}</p>}
      <p className="instructional-meta" title={meta}>{meta}</p>
      {row && (
        <div className="instructional-row-actions">
          {chipNode}
          {!count && !arriving && (
            <button className="primary" onClick={add} disabled={pending}>
              {pending ? <LoaderCircle className="spin" size={14} /> : <Upload size={14} />} Add videos
            </button>
          )}
        </div>
      )}
    </section>
  );
}
