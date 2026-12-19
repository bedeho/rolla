import {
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
import { LibraryRail, type LibraryView } from "./library-browse";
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
import { reuseShallowEqualArray } from "./ui-helpers";
import { SampleButton } from "./setup-checklist";
import { clearWatched, useWatched } from "./watch-progress";
import { watchedPercent } from "../../shared/watch-ranges";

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
}: {
  grouped: Array<Instructional & { videos: Video[] }>;
  addInstructional: (title: string) => Promise<Instructional>;
  reload: () => Promise<void>;
  // Set by the first-run checklist: open the import picker as soon as this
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
}): ReactElement {
  const [dragging, setDragging] = useState(false);
  // The page's two tabs: the instructionals themselves, or the labels they are sorted by.
  const [tab, setTab] = useState<"library" | "labels">("library");
  // The instructional whose labels are being edited.
  const [editingLabels, setEditingLabels] = useState<string | null>(null);
  const [fanaticsOpen, setFanaticsOpen] = useState(false);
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
  const [nameDialog, setNameDialog] = useState<{
    title: string;
    paths: string[];
    coverPaths: string[];
    coverPath: string | null;
  } | null>(null);
  const [pendingLooseMedia, setPendingLooseMedia] =
    useState<typeof nameDialog>(null);
  const [folderDialog, setFolderDialog] = useState<Array<
    FolderImportPreview & { selected: boolean }
  > | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pausedImports, setPausedImports] = useState<FolderImportJob[]>([]);
  useEffect(() => {
    let disposed = false;
    const changes = new Map<string, FolderImportJob>();
    const unsubscribe = window.rolla.library.onImport((job) => {
      changes.set(job.id, job);
      setPausedImports((current) => {
        const matches = current.some((item) => item.id === job.id);
        if (!matches && job.status !== "paused") return current;
        const others = current.filter((item) => item.id !== job.id);
        return job.status === "paused" ? [...others, job] : others;
      });
    });
    void window.rolla.library.imports().then((initial) => {
      if (disposed) return;
      const jobs = new Map(initial.map((job) => [job.id, job]));
      for (const [id, job] of changes) jobs.set(id, job);
      setPausedImports([...jobs.values()].filter((job) => job.status === "paused"));
    }).catch((error) => { if (!disposed) setImportError(String(error)); });
    return () => { disposed = true; unsubscribe(); };
  }, []);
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
        if (!disposed) setLogs((current) => reuseShallowEqualArray(current, nextLogs));
      } catch (error) {
        if (!disposed) setImportError(String(error));
      } finally {
        refreshRunning = false;
        if (refreshQueued && !disposed) scheduleRefresh();
      }
    };
    void refresh();
    const progress = window.rolla.library.onProgress(scheduleRefresh);
    const events = window.rolla.library.onJobEvent(scheduleRefresh);
    return () => {
      disposed = true;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      progress();
      events();
    };
  }, []);
  const phaseByInstructional = useMemo(() => {
    const phases = new Map<string, LibraryPhase>();
    for (const item of grouped)
      phases.set(item.id, instructionalPhase(item.videos));
    return phases;
  }, [grouped]);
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
        (view === "all" || view === "recent" || phaseByInstructional.get(item.id) === view) &&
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
  }, [grouped, view, phaseByInstructional, query, labels.applied, labels.byId]);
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
    setImportError(null);
    setImporting("Reviewing selected media…");
    try {
      if (!paths.length) return;
      const folders = await window.rolla.library.previewFolders(paths);
      const media = await window.rolla.library.inspectFiles(paths);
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
      if (!looseMedia)
        throw new Error(
          "No decodable video files were found in the selected items.",
        );
      setNameDialog(looseMedia);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(null);
    }
  };
  const chooseImportItems = async () => {
    const paths = await window.rolla.library.chooseImportItems();
    if (paths.length) await importPaths(paths);
  };
  useEffect(() => {
    if (!importRequested) return;
    onImportRequestHandled();
    void chooseImportItems();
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
      setFolderDialog(null);
      if (pendingLooseMedia) setNameDialog(pendingLooseMedia);
      setPendingLooseMedia(null);
      await reload();
      setLogs(await window.rolla.library.logs());
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(null);
    }
  };
  const confirmName = async () => {
    if (!nameDialog?.title.trim()) return;
    setImportError(null);
    setImporting("Adding instructional videos…");
    try {
      const instructional = nameDialog.coverPath
        ? await window.rolla.library.createInstructional(
            nameDialog.title.trim(),
            nameDialog.coverPath,
          )
        : await addInstructional(nameDialog.title.trim());
      if (nameDialog.paths.length)
        await window.rolla.library.importFiles(
          instructional.id,
          nameDialog.paths,
        );
      setNameDialog(null);
      await reload();
      setLogs(await window.rolla.library.logs());
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(null);
    }
  };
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
      <div className="library-main" ref={mainRef} style={{ "--library-columns": columns } as CSSProperties}>
      <div className="library-head">
        <div>
          <h1>Instructionals</h1>
          {grouped.length > 0 && <LibrarySummary grouped={grouped} />}
        </div>
        <button
          className="import-media"
          onClick={() => setFanaticsOpen(true)}
          title="Add instructionals you bought on BJJ Fanatics"
        >
          <ShoppingBag size={17} /> Synchronize Your BJJ Fanatics Account
        </button>
        <button
          className="import-media primary"
          onClick={() => void chooseImportItems()}
          disabled={Boolean(importing)}
        >
          {importing ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <Upload size={17} />
          )}{" "}
          Add instructional
        </button>
      </div>
      {fanaticsOpen && (
        <FanaticsPanel
          onClose={() => setFanaticsOpen(false)}
          onLibraryChanged={() => void reload()}
        />
      )}
      <div className="library-tabs" role="tablist" aria-label="Instructionals page">
        <button type="button" role="tab" aria-selected={tab === "library"} className={tab === "library" ? "selected" : ""} onClick={() => setTab("library")}>
          <LayoutGrid size={16} /> Library <span className="library-tab-count">{grouped.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "labels"} className={tab === "labels" ? "selected" : ""} onClick={() => setTab("labels")}>
          <Tags size={16} /> Labels <span className="library-tab-count">{labelCount}</span>
        </button>
      </div>
      {tab === "labels" && (
        <LabelsPage
          embedded
          state={labels}
          onShowInstructionals={(labelId) => {
            onLabelFilterChange([labelId]);
            setTab("library");
          }}
        />
      )}
      {tab === "library" && (<>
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
      {importError && (
        <p className="import-error" role="alert">
          {importError}
        </p>
      )}
      {pausedImports.length > 0 && (
        <div className="import-error" role="status">
          {pausedImports.map((job) => (
            <p key={job.id}><strong>{job.title}</strong> — {job.error || "Import paused."}</p>
          ))}
          <button type="button" onClick={() => void window.rolla.library.resumeImports().catch((error) => setImportError(String(error)))}>
            Retry paused imports
          </button>
        </div>
      )}
      {!grouped.length && (
        <div className="drop-empty">
          <Upload size={42} />
          <h2>Add your first instructional</h2>
          <p>Add videos or folders, or drop them anywhere on this page.</p>
          <div className="drop-empty-actions">
            <button
              className="new"
              type="button"
              onClick={() => void chooseImportItems()}
              disabled={Boolean(importing)}
            >
              <Upload size={17} /> Add instructional
            </button>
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
      {grouped.length > 0 && !filteredGrouped.length && (
        <div className="drop-empty search-empty">
          <Search size={42} />
          <h2>No matching instructionals</h2>
          <p>Try another search, or fewer filters.</p>
        </div>
      )}
      {editingLabels && (() => {
        const item = grouped.find((entry) => entry.id === editingLabels);
        return item ? <LabelEditor instructionalId={item.id} title={item.title} state={labels} onClose={() => setEditingLabels(null)} /> : null;
      })()}
      {(() => {
        const card = (id: string, subline: "instructor" | "techniques") => {
          const item = itemById.get(id);
          if (!item) return null;
          return (
            <InstructionalCard
              key={id}
              item={item}
              layout={layout}
              subline={subline}
              onWatch={() => onWatch(id)}
              onChanged={() => void reload()}
              labels={labels}
              onEditLabels={() => setEditingLabels(id)}
              onAdd={() =>
                void window.rolla.library.addVideos(id).then(reload)
              }
              onDelete={() =>
                void window.rolla.library
                  .deleteInstructional(id)
                  .then((deleted) => {
                    if (deleted) void reload();
                  })
              }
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
      {view === "processing" && logs.length > 0 && (
        <details className="processing-log">
          <summary>Processing activity</summary>
          {logs.slice(0, 8).map((entry, index) => (
            <div key={`${entry.at}-${index}`}>
              <time>{entry.at}</time>
              {entry.message}
            </div>
          ))}
        </details>
      )}
      </>)}
      {nameDialog && (
        <div className="modal-backdrop">
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault();
              void confirmName();
            }}
          >
            <button
              type="button"
              className="close"
              onClick={() => setNameDialog(null)}
            >
              ×
            </button>
            <Upload />
            <h2>Name instructional</h2>
            <p>
              {nameDialog.paths.length
                ? `${nameDialog.paths.length} dropped videos will be added to this instructional.`
                : "Create an empty instructional, then add videos."}
            </p>
            <input
              autoFocus
              value={nameDialog.title}
              onChange={(event) =>
                setNameDialog(
                  (current) =>
                    current && { ...current, title: event.target.value },
                )
              }
              placeholder="e.g. Guard Passing Fundamentals"
            />
            {nameDialog.coverPaths.length > 1 && (
              <label className="cover-picker">
                Choose the instructional cover image
                <select
                  value={nameDialog.coverPath ?? ""}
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
                  {nameDialog.coverPaths.map((path) => (
                    <option key={path} value={path}>
                      {path.split(/[\\/]/).pop()}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="submit" className="new">
              {importing ? "Adding…" : "Create instructional"}
            </button>
          </form>
        </div>
      )}
      {folderDialog && (
        <div className="modal-backdrop" role="presentation">
          <form
            className="modal folder-import-modal"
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
            <div className="folder-import-list">
              {folderDialog.map((folder, index) => (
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
            <div className="folder-import-actions">
              <button
                type="button"
                onClick={() => {
                  setFolderDialog(null);
                  setPendingLooseMedia(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="new"
                disabled={
                  Boolean(importing) ||
                  !folderDialog.some(
                    (folder) => folder.selected && folder.title.trim(),
                  )
                }
              >
                {importing
                  ? "Queueing…"
                  : `Add selected (${folderDialog.filter((folder) => folder.selected && folder.title.trim()).length})`}
              </button>
            </div>
          </form>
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
  onWatch: () => void;
  onAdd: () => void;
  onDelete: () => void;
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
  const menuRef = useRef<HTMLDivElement>(null);
  const cover =
    item.coverThumbnailPath && item.coverThumbnailPath !== failedCover
      ? item.coverThumbnailPath
      : null;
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
  const sub = row ? instructor : subline === "techniques" ? techniques || instructor : instructor || techniques;
  const chipNode = chip && (
    <span className={`instructional-chip ${chip.kind}`}>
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
  const changeCover = () =>
    void window.rolla.library.setCover(item.id).then((changed) => {
      if (!changed) return;
      setFailedCover(null);
      setCoverVersion(Date.now());
      onChanged();
    });
  return (
    <section className={`instructional${row ? " row" : ""}${menuOpen ? " menu-open" : ""}`} aria-label={item.title}>
      {count ? (
        <div className={`instructional-cover-frame${landscape ? " landscape" : ""}`} onClick={onWatch} title={`Watch ${item.title}`}>
          {cover ? (
            <img
              className="instructional-cover"
              src={`${mediaUrl(cover)}${coverVersion ? `?v=${coverVersion}` : ""}`}
              alt=""
              loading="lazy"
              decoding="async"
              onLoad={(event) => setLandscape(event.currentTarget.naturalWidth > event.currentTarget.naturalHeight)}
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
          <div className="instructional-hover" aria-hidden="true">
            <span className="instructional-play"><Play /></span>
          </div>
        </div>
      ) : (
        <div className="instructional-cover-frame empty">
          <p>No videos yet</p>
          <button className="primary" onClick={onAdd}>
            <Upload size={15} /> Add videos
          </button>
        </div>
      )}
      <div className="instructional-menu" ref={menuRef}>
        <button
          className="instructional-menu-button"
          aria-label={`More actions for ${item.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((value) => !value)}
        >
          <MoreHorizontal size={17} />
        </button>
        {menuOpen && (
          <div className="instructional-menu-list" role="menu">
            <button role="menuitem" onClick={menuAction(onAdd)}>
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
                onClick={menuAction(() => void Promise.all(problemVideos.map((video) => window.rolla.library.retry(video.id))).then(onChanged))}
              >
                <RefreshCw size={15} /> Retry {problem} failed video{problem === 1 ? "" : "s"}
              </button>
            )}
            {transcribed && (
              <button
                role="menuitem"
                title="Transcribe this instructional's local Whisper videos again with the current BJJ terminology prompt; embedded subtitles are reindexed"
                onClick={menuAction(() => void window.rolla.library.refreshTerminology(item.id).then(onChanged))}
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
            <button role="menuitem" className="danger" onClick={menuAction(onDelete)}>
              <Trash2 size={15} /> Delete instructional
            </button>
          </div>
        )}
      </div>
      <button className="instructional-name" title={item.title} onClick={count ? onWatch : onAdd}>
        {title}
      </button>
      <p className="instructional-sub" title={sub ?? undefined}>{sub}</p>
      {row && <p className="instructional-techniques" title={techniques}>{techniques}</p>}
      <p className="instructional-meta" title={meta}>{meta}</p>
      {row && (
        <div className="instructional-row-actions">
          {chipNode}
          {!count && (
            <button className="primary" onClick={onAdd}>
              <Upload size={14} /> Add videos
            </button>
          )}
        </div>
      )}
    </section>
  );
}
