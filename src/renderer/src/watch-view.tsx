import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type MouseEvent as ReactMouseEvent, type MutableRefObject, type ReactElement, type SetStateAction } from "react";
import {
  AlertTriangle, ArrowLeft, Captions, CaptionsOff, ChevronRight, ChevronsDownUp, ChevronsUpDown, CirclePause, Cloud, CloudDownload, Film, GraduationCap, Keyboard, ListVideo, LoaderCircle,
  Maximize, Minimize, MonitorPlay, PanelRightOpen, Pause, PictureInPicture2, Play, RectangleHorizontal, RotateCcw, RotateCw, Search, Settings, SkipBack, SkipForward,
  SquarePlus, Star, Volume1, Volume2, VolumeX, X,
  MessageSquare,
  Workflow,
} from "lucide-react";
import type { ChapterMark, Instructional, Video, VideoChapter, VideoFileState, WatchContext, WatchPlace } from "../../shared/types";
import { chapterEnds, rangeCoverage, VIEWED_SHARE, type WatchRange } from "../../shared/watch-ranges";
import { mediaUrl, playbackUrl } from "../../shared/media-url";
import { cloudService, GENERIC_CLOUD } from "../../shared/cloud-storage";
import { displayTitle } from "../../shared/instructional-title";
import { nameVideos, type VideoNames } from "../../shared/video-names";
import { closeTab, openTab, type TabState } from "../../shared/watch-tabs";
import { WatchConversation, type WatchChatSettings } from "./watch-conversation";
import { chartKey } from "./agent-chart/remembered";
import { useChartMaking } from "./chart-making";
import { ChartTabContext } from "./chart-tab";
import { WatchFlowcharts } from "./watch-flowcharts";
import { ChapterMakerPanel, type ChapterAccess } from "./chapter-maker-panel";
import { useChapterMaking } from "./chapter-making";
import { MADE_CHAPTERS, type ChapterMaking } from "../../shared/chapter-maker";
import { cueAt, PLAYBACK_RATES, PLAYER_SHORTCUTS, playerCommand, rateLabel, stepRate, type Cue, type SubtitleSize } from "../../shared/player";
import { filterTerms, highlightParts, matchesTerms } from "../../shared/chapter-filter";
import { newerSharedPlace, resumePlace, samePlace } from "../../shared/watch-session";
import { markKey, recordWatched, setChapterMark, useChapterProgress } from "./watch-progress";
import { notifyError, useDelayedFlag, usePresence, useResource } from "./feedback";
import { ErrorNotice, LoadingRegion, Skeleton } from "./feedback-ui";
import { adoptSharedPlace, lastPlace, loadClips, loadSharedPlaces, onSharedPlace, savePlace, saveClips, sharedPlace } from "./watch-session";
import { usePlayerPreference, useSetting } from "./player-preferences";
import { reachedTopicEnd, topicAt } from "../../shared/topic";
import { TimelineTip } from "./timeline-preview";
import { useTimelinePreview } from "./use-timeline-preview";
import { TopicEnd } from "./topic-end";
import { PlayFlash } from "./play-flash";
import { QuizScheduler, quizNeedsAttention, quizPicturesText, quizStatusText, quizStuckLabel, rewatchMs, shuffledChoices, WATCH_QUIZ_MODE_LABELS, type WatchQuizQuestion } from "../../shared/watch-quiz";
import { QuizCard, QuizOptions, QuizPicturesOption, QuizResultsPanel } from "./watch-quiz";
import { canAsk, useQuizSetting, useQuizVideo, type AskedQuestion } from "./watch-quiz-store";
import { endsIn, isEnding, NEXT_NOTICE_MS, partAfter, partKey, pathFinish, type PathFinish, type PathPart } from "../../shared/watch-path";
import { NextUp, PathFinished, PathList, PathPlates, QuizProgress } from "./watch-path";
import { useWatchPath } from "./watch-path-state";
import "./watch-view.css";

const clock = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
};
// The stream refuses a start at or past the end of the file.
const END_MARGIN_MS = 250;

/** The chapter playing at `positionMs`: the last one that has started. */
function currentChapterIndex(chapters: Array<{ startMs: number }>, positionMs: number): number {
  let index = -1;
  for (let i = 0; i < chapters.length; i++) if (chapters[i].startMs <= positionMs + 500) index = i;
  return index;
}

export type OpenInstructional = Instructional & { videos: Video[] };
/** Where a part is in the instructional: a video and a time in it. */
type Place = { videoId: string | null; positionMs: number };
/** A place to open from elsewhere in the app, such as a clip in a chat. A new key is a new request. */
export type WatchRequest = { key: number; videoId: string; positionMs: number };
/** A clip open in an instructional. One restored from the last session waits to be played. */
type Part = Place & {
  id: string;
  restored?: boolean;
  /** The moment of a chart it was opened at: it pauses once where that moment's topic ends. */
  moment?: { videoId: string; atMs: number };
};

let partCount = 0;
const newPart = (place: Place, restored = false): Part => ({ id: `part-${++partCount}`, ...place, restored });

/**
 * Where a phone left the instructional, when that is newer than where this window did and still
 * fits it (a finished volume goes on to the next), or null.
 */
function phonePlace(instructionalId: string, videos: Video[]): { place: Place; shared: WatchPlace } | null {
  const shared = sharedPlace(instructionalId);
  const place = resumePlace(newerSharedPlace(lastPlace(instructionalId), shared), videos);
  return place && shared ? { place, shared } : null;
}

/**
 * The clips an instructional opens with: those open when the app last closed, or else one at
 * the place it was left, or else one at the start. When it was watched on a phone since, the clip
 * in front goes on from where the phone stopped.
 */
function startingParts(instructionalId: string, videos: Video[]): { parts: Part[]; active: number; fromPhone: { place: Place; shared: WatchPlace } | null } {
  const fromPhone = phonePlace(instructionalId, videos);
  const saved = loadClips(instructionalId);
  if (saved) {
    const fits = saved.clips.map((clip) => (clip.videoId && videos.some((video) => video.id === clip.videoId) ? newPart(clip, true) : null));
    const parts = fits.filter((part): part is Part => part !== null);
    if (parts.length) {
      const active = Math.max(0, parts.indexOf(fits[saved.active] ?? parts[0]));
      if (fromPhone) parts[active] = newPart(fromPhone.place, true);
      return { parts, active, fromPhone };
    }
  }
  const place = fromPhone?.place ?? resumePlace(lastPlace(instructionalId), videos) ?? { videoId: firstPlayable(videos), positionMs: 0 };
  return { parts: [newPart(place)], active: 0, fromPhone };
}
const firstPlayable = (videos: Video[]) => videos.find((video) => video.availability === "available")?.id ?? null;
/** How long a closing tab takes to fold away before it is removed; matches watch-view.css. */
const TAB_EXIT_MS = 160;
/** Open a moment in a new tab: a ⌘- or Ctrl-click, or a middle click. */
const wantsNewPart = (event: MouseEvent) => event.metaKey || event.ctrlKey || event.button === 1;

function chaptersByVideo(chapters: VideoChapter[] | null): Map<string, VideoChapter[]> {
  const map = new Map<string, VideoChapter[]>();
  for (const chapter of chapters ?? []) map.set(chapter.videoId, [...(map.get(chapter.videoId) ?? []), chapter]);
  for (const list of map.values()) list.sort((a, b) => a.startMs - b.startMs);
  return map;
}

/**
 * The top of the Watch page: every open instructional as a tab. Clicking one brings it to the
 * front; closing one stops its players. With many open, the row scrolls sideways, and the
 * tab in front is kept in view.
 */
export function InstructionalTabStrip({ items, active, onSelect, onClose, onBrowse, back }: {
  items: OpenInstructional[];
  active: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onBrowse: () => void;
  /** The page a clip was left from, to go back to as it was. */
  back?: { label: string; onBack: () => void };
}): ReactElement {
  const strip = useRef<HTMLDivElement | null>(null);
  // Tabs being closed fold away first, so the row closes up instead of jumping.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = (id: string) => {
    if (leaving.has(id)) return;
    setLeaving((current) => new Set(current).add(id));
    window.setTimeout(() => {
      setLeaving((current) => { const next = new Set(current); next.delete(id); return next; });
      closeRef.current(id);
    }, TAB_EXIT_MS);
  };
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>(".instructional-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, items.length]);
  if (!items.length) {
    return (
      <div className="watch-empty-page">
        <MonitorPlay size={28} aria-hidden="true" />
        <strong>Nothing open to watch</strong>
        <span>Open an instructional from the Instructionals page and it plays here, in a tab of its own. Keep as many open as you like.</span>
        <button onClick={onBrowse}><Film size={15} /> Browse instructionals</button>
      </div>
    );
  }
  return (
    <div
      ref={strip}
      className="instructional-tabs"
      role="tablist"
      aria-label="Open instructionals"
      // A mouse wheel scrolls the row sideways.
      onWheel={(event) => { if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY; }}
    >
      {back && (
        <button className="watch-back" onClick={back.onBack} title={`${back.label}, as you left it`}>
          <ArrowLeft size={14} aria-hidden="true" /> {back.label}
        </button>
      )}
      {items.map((item) => {
        const selected = item.id === active;
        const name = displayTitle(item.title).title;
        return (
          <div key={item.id} className={`instructional-tab${selected ? " selected" : ""}${leaving.has(item.id) ? " leaving" : ""}`} title={item.title}>
            <button
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(item.id)}
              onAuxClick={(event) => { if (event.button === 1) close(item.id); }}
            >
              {item.coverThumbnailPath ? <img src={mediaUrl(item.coverThumbnailPath)} alt="" /> : <Film aria-hidden="true" />}
              <span>{name}</span>
            </button>
            <button className="instructional-tab-close" aria-label={`Close ${name}`} title="Close tab" onClick={() => close(item.id)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** What the outline can ask of the player in front. */
type PlayerControl = { play: (videoId: string, positionMs: number) => void; pause: () => void };
/** What the panel beside the player shows. */
type Side = "outline" | "flowcharts" | "conversation";

// The outline's width: dragged on the line between it and the player, and kept between sessions.
const OUTLINE_WIDTH = 440;
const OUTLINE_MIN = 260;
// The outline never takes more than this share of the page.
const OUTLINE_MAX_SHARE = 0.6;

/**
 * One instructional's tab. Its outline of volumes and chapters runs down the right; beside it,
 * the clips open in it, each a player at its own place in the instructional. Only the clip in
 * front plays; the others remember where they were and pick up there when brought back.
 */
export function InstructionalWatch({ instructional, videos, active, request, chat, onLibrary }: { instructional: Instructional; videos: Video[]; active: boolean; request?: WatchRequest | null; chat: WatchChatSettings; onLibrary: () => void }): ReactElement {
  const outline = useResource(() => window.rolla.chapters.forInstructional(instructional.id), [instructional.id]);
  // Chapters being made for its long videos: each video's show up as soon as they are saved.
  const making = useChapterMaking(instructional.id, videos, outline.reload);
  // Null while the chapters are on their way. When they can't be read, the outline lists the videos alone.
  const chapters = outline.data ?? (outline.error ? [] : null);
  const [start] = useState(() => startingParts(instructional.id, videos));
  const [parts, setParts] = useState<Part[]>(start.parts);
  const [tabs, setTabs] = useState<TabState>(() => ({ tabs: start.parts.map((part) => part.id), active: start.parts[start.active].id }));
  // Which files are on this Mac and which are still only in cloud storage.
  const [fileStates, setFileStates] = useState<Record<string, VideoFileState>>({});
  const [wide, setWide] = useSetting("wide", false);
  const [outlineWidth, setOutlineWidth] = useSetting("outlineWidth", OUTLINE_WIDTH);
  // The exact place of each part, updated as it plays without re-rendering.
  const places = useRef(new Map<string, Place>());
  const control = useRef<PlayerControl | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  // The conversation is made the first time its tab is opened, and then stays as it is behind the outline.
  const [side, setSide] = useState<Side>("outline");
  const [sideTools, setSideTools] = useState<HTMLElement | null>(null);
  const [conversationOpened, setConversationOpened] = useState(false);
  const showSide = (next: Side) => {
    if (next === "conversation") {
      setConversationOpened(true);
      // Reading and typing with the video running on beside it would lose the place.
      if (side !== "conversation") control.current?.pause();
    }
    if (next === "flowcharts") setChartsOpened(true);
    setSide(next);
  };
  // Its flow charts, and the one covering the window.
  const charts = useResource(() => window.rolla.chartMaker.charts(instructional.id), [instructional.id]);
  const chartMaking = useChartMaking(instructional.id, videos.map((video) => `${video.id} ${video.stage} ${video.transcriptOrigin ?? ""}`).join());
  const reloadCharts = charts.reload;
  useEffect(() => { if (chartMaking?.made) void reloadCharts(); }, [chartMaking, reloadCharts]);
  // Drawn the first time the tab is opened, and then kept behind the others.
  const [chartsOpened, setChartsOpened] = useState(false);
  const [openChart, setOpenChart] = useState<string | null>(null);
  const showChart = (chartId: string) => {
    control.current?.pause();
    showSide("flowcharts");
    setOpenChart(chartId);
  };
  // A chart's card in the conversation opens it here, unless it was deleted from the list.
  const showChartOf = (key: string): boolean => {
    const chart = charts.data?.find((item) => chartKey(item.shown.chart) === key);
    if (chart) showChart(chart.id);
    return chart !== undefined;
  };

  // Learn which volumes are still in cloud storage, so the outline can say so. A failure here only
  // costs the outline its cloud marks: the player checks its own volume and reports a failure there.
  useEffect(() => {
    let live = true;
    window.rolla.media.fileStates(videos.map((item) => item.id))
      .then((states) => { if (live) setFileStates((previous) => ({ ...previous, ...states })); })
      .catch((error: unknown) => console.warn("Checking where the video files are failed", error));
    return () => { live = false; };
  }, [videos]);

  const byVideo = useMemo(() => chaptersByVideo(chapters), [chapters]);
  // File names made readable, for showing only: the titles in the library stay as they are.
  const naming = useMemo(() => nameVideos(videos), [videos]);
  const named = useMemo(() => videos.map((video) => ({ ...video, title: naming.names.get(video.id) ?? video.title })), [videos, naming]);
  const volumeLabel = (videoId: string | null) => {
    const index = videos.findIndex((video) => video.id === videoId);
    return (videoId && byVideo.get(videoId)?.[0]?.volumeLabel) || (index >= 0 ? `Video ${index + 1}` : "No video");
  };
  const partName = (part: Place) => {
    const list = (part.videoId && byVideo.get(part.videoId)) || [];
    return list[currentChapterIndex(list, part.positionMs)]?.title ?? named.find((video) => video.id === part.videoId)?.title ?? volumeLabel(part.videoId);
  };

  const front = tabs.active ?? tabs.tabs[0];
  const frontPart = parts.find((part) => part.id === front) ?? parts[0];
  const openPart = (place: Place) => {
    const part = newPart(place);
    setParts((current) => [...current, part]);
    setTabs((current) => openTab(current, part.id));
  };
  // A closing clip folds away before it goes, like the instructional tabs above it.
  const [leavingParts, setLeavingParts] = useState<ReadonlySet<string>>(() => new Set());
  const closePart = (id: string) => {
    // One clip always stays open, even when two are closed in quick succession.
    if (leavingParts.has(id) || parts.length - leavingParts.size <= 1) return;
    setLeavingParts((current) => new Set(current).add(id));
    window.setTimeout(() => {
      setLeavingParts((current) => { const next = new Set(current); next.delete(id); return next; });
      places.current.delete(id);
      setParts((current) => current.filter((part) => part.id !== id));
      setTabs((current) => closeTab(current, id));
    }, TAB_EXIT_MS);
  };
  // The tab label and the outline follow the part from chapter to chapter, so re-render only when the chapter changes.
  const onPlace = useCallback((id: string, place: Place) => {
    places.current.set(id, place);
    setParts((current) => {
      const part = current.find((item) => item.id === id);
      if (!part) return current;
      const list = (place.videoId && byVideo.get(place.videoId)) || [];
      const same = part.videoId === place.videoId && currentChapterIndex(list, part.positionMs) === currentChapterIndex(list, place.positionMs);
      return same ? current : current.map((item) => (item.id === id ? { ...item, ...place } : item));
    });
  }, [byVideo]);
  const resume = places.current.get(frontPart.id) ?? frontPart;
  // A clip asked for from the conversation opens as a tab of its own. Asked for again, the tab it
  // already has comes back to the front, wherever it has been played to since.
  const clipTabs = useRef(new Map<string, string>());
  const openClip = useCallback((videoId: string, positionMs: number, momentMs?: number) => {
    const key = `${videoId}:${Math.round(positionMs)}`;
    const open = clipTabs.current.get(key);
    if (open && latest.current.parts.some((part) => part.id === open)) { setTabs((current) => openTab(current, open)); return; }
    const part: Part = { ...newPart({ videoId, positionMs: Math.max(0, Math.round(positionMs)) }), moment: momentMs === undefined ? undefined : { videoId, atMs: momentMs } };
    clipTabs.current.set(key, part.id);
    setParts((current) => [...current, part]);
    setTabs((current) => openTab(current, part.id));
  }, []);
  const frontId = frontPart.id;
  const watchPlace = useCallback((): WatchContext | null => {
    const place = places.current.get(frontId) ?? latest.current.parts.find((part) => part.id === frontId);
    return place?.videoId ? { videoId: place.videoId, positionMs: Math.round(place.positionMs) } : null;
  }, [frontId]);
  // Clips that have played this session start playing when brought back; restored ones wait.
  const started = useRef(new Set<string>());
  // A place asked for from elsewhere opens in a clip of its own, so the clips already open keep
  // their places. A tab opened just for it, whose one clip has not played, goes there instead.
  const handledRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!request || handledRequest.current === request.key) return;
    handledRequest.current = request.key;
    if (!videos.some((video) => video.id === request.videoId)) return;
    const place = { videoId: request.videoId, positionMs: Math.max(0, Math.round(request.positionMs)) };
    const only = parts.length === 1 ? parts[0] : null;
    if (only && !only.restored && !started.current.has(only.id)) {
      const part = newPart(place);
      places.current.delete(only.id);
      setParts([part]);
      setTabs({ tabs: [part.id], active: part.id });
    } else openPart(place);
  });

  // Keep the clips and where each one is, so they are all back the next time the app opens. The
  // place of the clip in front is shared with phones, when it moves.
  const latest = useRef({ parts, front: frontPart.id, videos });
  latest.current = { parts, front: frontPart.id, videos };
  const shared = useRef<Place>(start.parts[start.active]);
  const saveTimer = useRef<number | undefined>(undefined);
  const save = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    const { parts: list, front: id } = latest.current;
    const clips = list.map((part) => { const place = places.current.get(part.id) ?? part; return { videoId: place.videoId, positionMs: Math.round(place.positionMs) }; });
    const active = Math.max(0, list.findIndex((part) => part.id === id));
    saveClips(instructional.id, clips, active);
    const front = clips[active];
    if (front?.videoId && !samePlace(front, shared.current)) {
      shared.current = front;
      savePlace(instructional.id, { videoId: front.videoId, positionMs: front.positionMs });
    }
  }, [instructional.id]);
  // Watched on a phone since this window last played the clip in front: move it to where the phone
  // stopped, waiting to be played. Checked when the shared places first arrive and whenever a phone
  // moves this instructional's place, but never once the clip has played here, so a phone can't
  // pull the picture away from under someone watching (or paused) here.
  useEffect(() => {
    // Opened at the phone's place: it is this window's own place now too, so it isn't taken for a newer one again.
    if (start.fromPhone) adoptSharedPlace(instructional.id, start.fromPhone.place, start.fromPhone.shared);
    const follow = () => {
      const { parts: list, front: id, videos: current } = latest.current;
      const part = list.find((item) => item.id === id);
      if (!part || started.current.has(id)) return;
      const fromPhone = phonePlace(instructional.id, current);
      if (!fromPhone) return;
      const { place } = fromPhone;
      adoptSharedPlace(instructional.id, place, fromPhone.shared);
      const moved = newPart(place, part.restored);
      shared.current = place;
      places.current.delete(id);
      setParts((now) => now.map((item) => (item.id === id ? moved : item)));
      setTabs((now) => ({ tabs: now.tabs.map((tab) => (tab === id ? moved.id : tab)), active: moved.id }));
    };
    void loadSharedPlaces().then(follow);
    return onSharedPlace((changed) => { if (changed === null || changed === instructional.id) follow(); });
  }, [instructional.id, start.fromPhone]);
  useEffect(save, [parts, frontPart.id, save]);
  useEffect(() => {
    window.addEventListener("beforeunload", save);
    return () => { window.removeEventListener("beforeunload", save); window.clearTimeout(saveTimer.current); };
  }, [save]);
  const placeChanged = (id: string, place: Place) => {
    onPlace(id, place);
    saveTimer.current ??= window.setTimeout(save, 2000);
  };

  return (
    <div className="watch-view" hidden={!active} aria-label={`Watch ${instructional.title}`}>
      <div ref={body} className={`watch-body${wide ? " wide" : ""}`} style={{ "--outline-width": `${outlineWidth}px` } as CSSProperties}>
        <div className="watch-main">
          <header className="watch-header">
            <div className="watch-parts" role="tablist" aria-label={`Clips of ${instructional.title} open`}>
              {parts.map((part) => {
                const selected = part.id === frontPart.id;
                return (
                  <div key={part.id} className={`watch-part${selected ? " selected" : ""}${leavingParts.has(part.id) ? " leaving" : ""}`} title={`${volumeLabel(part.videoId)} · ${partName(part)}`}>
                    <button
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setTabs((current) => openTab(current, part.id))}
                      onAuxClick={(event) => { if (event.button === 1 && parts.length > 1) closePart(part.id); }}
                    >
                      <small>{volumeLabel(part.videoId)}</small>
                      <span>{partName(part)}</span>
                    </button>
                    {parts.length > 1 && (
                      <button className="watch-part-close" aria-label="Close this tab" title="Close tab" onClick={() => closePart(part.id)}>
                        <X size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </header>
          {active && (
            <WatchPlayer
              key={frontPart.id}
              instructionalId={instructional.id}
              videos={named}
              byVideo={byVideo}
              sections={naming.sections}
              initial={resume}
              moment={frontPart.moment}
              fileStates={fileStates}
              setFileStates={setFileStates}
              wide={wide}
              onWide={setWide}
              control={control}
              autoPlay={!frontPart.restored || started.current.has(frontPart.id)}
              onStarted={() => started.current.add(frontPart.id)}
              onPlace={(place) => placeChanged(frontPart.id, place)}
              onOpenPart={openPart}
              onLibrary={onLibrary}
            />
          )}
        </div>
        {!wide && <OutlineSplitter body={body} width={outlineWidth} onResize={setOutlineWidth} />}
        <div className="watch-side" hidden={wide}>
          <div className="watch-side-tabs">
            <div role="tablist" aria-label="Beside the player">
              <button role="tab" aria-selected={side === "outline"} className={side === "outline" ? "selected" : ""} onClick={() => showSide("outline")}>
                <ListVideo size={14} /> Outline
              </button>
              <button role="tab" aria-selected={side === "flowcharts"} className={side === "flowcharts" ? "selected" : ""} onClick={() => showSide("flowcharts")}>
                {chartMaking?.state === "working" ? <LoaderCircle className="spin" size={14} /> : <Workflow size={14} />} Flowcharts
              </button>
              <button role="tab" aria-selected={side === "conversation"} className={side === "conversation" ? "selected" : ""} onClick={() => showSide("conversation")} title="Ask about this instructional. Pauses the video.">
                <MessageSquare size={14} /> Conversation
              </button>
            </div>
            <div className="watch-side-tools" ref={setSideTools} />
          </div>
        <WatchOutline
          instructionalId={instructional.id}
          hidden={wide || side !== "outline"}
          active={active}
          videos={videos}
          naming={naming}
          chapters={chapters}
          chaptersError={outline.data ? null : outline.error}
          onRetryChapters={() => void outline.reload()}
          making={making}
          access={chat.access}
          byVideo={byVideo}
          place={frontPart}
          fileStates={fileStates}
          onPlay={(videoId, positionMs) => control.current?.play(videoId, positionMs)}
          onOpenPart={openPart}
        />
          {chartsOpened && (
            <WatchFlowcharts
              charts={charts}
              hidden={wide || side !== "flowcharts"}
              making={chartMaking}
              access={chat.access}
              open={openChart}
              onOpen={showChart}
              onClose={() => setOpenChart(null)}
            />
          )}
          {conversationOpened && (
            <ChartTabContext.Provider value={showChartOf}><WatchConversation
              instructional={instructional}
              videos={videos}
              hidden={side !== "conversation"}
              tools={sideTools}
              settings={chat}
              place={watchPlace}
              onOpenClip={openClip}
            /></ChartTabContext.Provider>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The line between the player and the outline. Dragging it sets the outline's width; a double
 * click puts it back. The width follows the pointer through a style property and is saved when
 * the drag ends, so the player is not re-rendered on every move.
 */
function OutlineSplitter({ body, width, onResize }: { body: MutableRefObject<HTMLDivElement | null>; width: number; onResize: (width: number) => void }): ReactElement {
  const dragging = useRef<number | null>(null);
  const fit = (next: number) => {
    const total = body.current?.getBoundingClientRect().width ?? 0;
    return Math.round(Math.max(OUTLINE_MIN, Math.min(next, total ? total * OUTLINE_MAX_SHARE : next)));
  };
  return (
    <div
      className="watch-splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the outline"
      aria-valuenow={width}
      aria-valuemin={OUTLINE_MIN}
      tabIndex={0}
      title="Drag to resize the outline. Double-click to reset."
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragging.current = width;
        body.current?.classList.add("resizing");
      }}
      onPointerMove={(event) => {
        const box = body.current?.getBoundingClientRect();
        if (dragging.current === null || !box) return;
        dragging.current = fit(box.right - event.clientX);
        body.current?.style.setProperty("--outline-width", `${dragging.current}px`);
      }}
      onPointerUp={() => {
        if (dragging.current !== null) onResize(dragging.current);
        dragging.current = null;
        body.current?.classList.remove("resizing");
      }}
      onLostPointerCapture={() => { dragging.current = null; body.current?.classList.remove("resizing"); }}
      onDoubleClick={() => onResize(OUTLINE_WIDTH)}
      onKeyDown={(event) => {
        // The outline is on the right, so the left arrow widens it.
        const by = event.key === "ArrowLeft" ? 24 : event.key === "ArrowRight" ? -24 : 0;
        if (!by) return;
        event.preventDefault();
        onResize(fit(width + by));
      }}
    />
  );
}

/** With more videos than this and no chapters, finding one by its name is worth a filter. */
const FILTER_VIDEOS_FROM = 9;

/**
 * The instructional's outline: its videos, under the headings of the sections they come in when
 * there are any (src/shared/video-names.ts). Each volume opens and closes its chapter list, and a
 * filter at the top narrows every list to the chapters whose titles hold the words typed. Clicking a
 * chapter plays it in the clip in front; its + button, or a ⌘-click, opens it in a new clip.
 */
function WatchOutline({ instructionalId, hidden, active, videos, naming, chapters, chaptersError, onRetryChapters, making, access, byVideo, place, fileStates, onPlay, onOpenPart }: {
  instructionalId: string;
  hidden: boolean;
  active: boolean;
  videos: Video[];
  /** What to call each video, and the sections they fall into. */
  naming: VideoNames;
  chapters: VideoChapter[] | null;
  /** Why the chapters could not be read, if they could not. */
  chaptersError: unknown;
  onRetryChapters: () => void;
  /** Making chapters for the long videos that have none. Null until it is known. */
  making: ChapterMaking | null;
  access: ChapterAccess;
  byVideo: Map<string, VideoChapter[]>;
  place: Place;
  fileStates: Record<string, VideoFileState>;
  onPlay: (videoId: string, positionMs: number) => void;
  onOpenPart: (place: Place) => void;
}): ReactElement {
  const videoId = place.videoId;
  // Volumes whose chapter lists are open. The playing one opens by itself.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(videoId ? [videoId] : []));
  const [query, setQuery] = useState("");
  const [onlyFavourites, setOnlyFavourites] = useState(false);
  const { ranges, marks } = useChapterProgress(instructionalId, videos.map((video) => video.id));
  const tip = useOverflowTip();
  const box = useRef<HTMLElement | null>(null);
  const activeRow = useRef<HTMLElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const videoChapters = (videoId && byVideo.get(videoId)) || [];
  const current = currentChapterIndex(videoChapters, place.positionMs);
  const terms = useMemo(() => filterTerms(query), [query]);
  const filtering = terms.length > 0 || onlyFavourites;
  const favourite = (id: string, startMs: number) => marks[markKey(id, startMs)]?.favourite ?? false;
  const chapterCount = chapters?.length ?? 0;
  const source = byVideo.values().next().value?.[0]?.sourceUrl ?? null;
  const madeByAi = chapters?.some((chapter) => chapter.source === MADE_CHAPTERS) ?? false;
  const inTheMaking = new Map(making?.videos.map((item) => [item.videoId, item.status] as const));
  const nameOf = (item: Video) => naming.names.get(item.id) ?? item.title;
  const sectioned = naming.sections.some((section) => section.title !== null);
  // Sections are known by their first video. The one with the playing video opens by itself.
  const playingSection = naming.sections.find((section) => videoId && section.videoIds.includes(videoId))?.videoIds[0] ?? null;
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(playingSection ? [playingSection] : []));

  // Open the playing volume's chapters, and its section, when playback reaches it.
  useEffect(() => {
    if (videoId) setExpanded((open) => (open.has(videoId) ? open : new Set(open).add(videoId)));
  }, [videoId]);
  useEffect(() => {
    if (playingSection) setOpenSections((open) => (open.has(playingSection) ? open : new Set(open).add(playingSection)));
  }, [playingSection]);
  // Keep the playing chapter in view as playback moves through the outline.
  useEffect(() => {
    const row = activeRow.current;
    const list = box.current;
    if (!row || !list || filtering) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTo({ top: top - list.clientHeight / 3, behavior: "smooth" });
  }, [videoId, current, expanded, openSections, filtering, hidden]);
  // "/" jumps to the filter, as in most players and browsers.
  useEffect(() => {
    if (!active || hidden) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || isTypingTarget(event.target)) return;
      event.preventDefault();
      field.current?.focus();
      field.current?.select();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [active, hidden]);

  const toggleVolume = (id: string) => setExpanded((open) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const withChapters = videos.filter((item) => (byVideo.get(item.id)?.length ?? 0) > 0);
  const headings = naming.sections.filter((section) => section.title !== null).map((section) => section.videoIds[0]);
  const allOpen = withChapters.every((item) => expanded.has(item.id)) && headings.every((id) => openSections.has(id));
  const toggleSection = (id: string) => setOpenSections((open) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const sectionTitle = new Map(naming.sections.flatMap((section) => section.videoIds.map((id) => [id, section.title] as const)));
  // What the filter leaves: each volume with the chapters that match, or the volume itself when it has no chapters and its name matches.
  const shown = videos.map((item, i) => {
    const name = nameOf(item);
    const label = byVideo.get(item.id)?.[0]?.volumeLabel ?? name;
    const number = i + 1;
    const list = byVideo.get(item.id) ?? [];
    const status = chapterStatus(item, list, ranges[item.id], marks);
    if (!filtering) return { item, name, label, number, list, visible: list, show: true, status };
    const visible = list.filter((chapter) => matchesTerms(terms, chapter.title, label) && (!onlyFavourites || favourite(item.id, chapter.startMs)));
    const show = visible.length > 0 || (!list.length && matchesTerms(terms, label, item.title, sectionTitle.get(item.id) ?? "") && (!onlyFavourites || favourite(item.id, 0)));
    return { item, name, label, number, list, visible, show, status };
  });
  const entries = new Map(shown.map((entry) => [entry.item.id, entry]));
  const matchCount = shown.reduce((sum, entry) => sum + (entry.show ? Math.max(entry.visible.length, entry.list.length ? 0 : 1) : 0), 0);
  const firstMatch = shown.find((entry) => entry.show && entry.item.availability === "available");
  const mark = (text: string) => highlightParts(text, terms).map((part, i) => (part.match ? <mark key={i}>{part.text}</mark> : part.text));

  const row = (entry: (typeof shown)[number]) => {
    const { item, name, label, number, list, visible, show, status } = entry;
    if (!show) return null;
    const playing = item.id === videoId;
    const unavailable = item.availability !== "available";
    const open = filtering ? visible.length > 0 : list.length > 0 && expanded.has(item.id);
    const play = (event: ReactMouseEvent) => (wantsNewPart(event.nativeEvent) ? onOpenPart({ videoId: item.id, positionMs: 0 }) : onPlay(item.id, 0));
    const nowPlaying = playing && !open && videoChapters[current] ? videoChapters[current].title : null;
    const headActive = playing && (current < 0 || !open);
    // A volume named by its publisher ("Volume 2") also shows what its file is called, when that says more.
    const readingNow = !list.length && inTheMaking.get(item.id) === "working";
    const second = name === label || /^(?:Video|Volume|Part) \d+$/.test(name) ? null : name;
    return (
      <li key={item.id} className={`watch-volume${playing ? " playing" : ""}${unavailable ? " unavailable" : ""}${open ? " open" : ""}`}>
        <div className={`watch-volume-head${headActive ? " active" : ""}`} ref={headActive ? (element) => { activeRow.current = element; } : undefined}>
          <button
            className="watch-volume-title"
            disabled={unavailable && !list.length}
            aria-expanded={list.length ? open : undefined}
            // While filtering, every volume with a match stays open.
            onClick={(event) => (list.length ? !filtering && toggleVolume(item.id) : play(event))}
            onAuxClick={(event) => { if (event.button === 1 && !unavailable) onOpenPart({ videoId: item.id, positionMs: 0 }); }}
            title={unavailable ? "The original file is unavailable" : list.length ? `${open ? "Hide" : "Show"} the chapters of ${item.title}` : fileStates[item.id] === "cloud" ? `${item.title} is in ${storedIn(item)} and downloads when played` : `Play ${item.title} (⌘-click to open it in a new tab)`}
          >
            {list.length ? <ChevronRight className="watch-volume-chevron" size={16} /> : readingNow ? <LoaderCircle className="watch-volume-reading spin" size={15} aria-hidden="true" /> : <span className="watch-volume-number" aria-hidden="true">{number}</span>}
            <span>
              <strong {...tip.props(label)}>{mark(label)}</strong>
              {readingNow ? <small>Finding the chapters…</small> : (nowPlaying ?? second) && <small {...tip.props(nowPlaying ?? second ?? "")}>{nowPlaying ? <><Play size={10} fill="currentColor" /> {nowPlaying}</> : second}</small>}
            </span>
            <time>
              {fileStates[item.id] === "cloud" && <Cloud size={12} aria-label={`In ${storedIn(item)}`} />}
              {list.length > 0 && (
                <em title={`${status.viewedCount} of ${list.length} chapters viewed`}>
                  <ViewedRing viewed={status.viewedCount === list.length} share={status.viewedCount / list.length} size={13} />
                  {filtering ? `${visible.length}/${list.length}` : list.length} ch
                </em>
              )}
              {item.durationMs ? clock(item.durationMs) : ""}
            </time>
          </button>
          {!list.length && <ChapterMarkButtons videoId={item.id} title={item.title} state={status.whole} />}
          {list.length > 0 && !unavailable && (
            <button
              className="watch-volume-play"
              onClick={play}
              onAuxClick={(event) => { if (event.button === 1) onOpenPart({ videoId: item.id, positionMs: 0 }); }}
              aria-label={`Play ${item.title} from the start`}
              title={`Play ${item.title} from the start (⌘-click to open it in a new tab)`}
            >
              <Play size={14} fill="currentColor" />
            </button>
          )}
        </div>
        {open && (
          <ol className="watch-chapters">
            {visible.map((chapter) => {
              const isActive = playing && chapter === videoChapters[current];
              const openNew = () => onOpenPart({ videoId: item.id, positionMs: chapter.startMs });
              const state = status.chapters.get(chapter) ?? NO_PROGRESS;
              return (
                <li key={chapter.id} className={`watch-chapter${isActive ? " active" : ""}${state.viewed ? " viewed" : ""}`} ref={isActive ? (element) => { activeRow.current = element; } : undefined}>
                  {unavailable ? <span aria-hidden="true" /> : (
                    <button className="watch-chapter-new" aria-label={`Open ${chapter.title} in a new tab`} title="Open in a new tab" onClick={openNew}>
                      <SquarePlus size={15} />
                    </button>
                  )}
                  <button
                    className="watch-chapter-play"
                    disabled={unavailable}
                    onClick={(event) => (wantsNewPart(event.nativeEvent) ? openNew() : onPlay(item.id, chapter.startMs))}
                    onAuxClick={(event) => { if (event.button === 1) openNew(); }}
                    aria-current={isActive ? "true" : undefined}
                  >
                    <time>{clock(chapter.startMs)}</time>
                    <span {...tip.props(chapter.title)}>{mark(chapter.title)}</span>
                  </button>
                  <ChapterMarkButtons videoId={item.id} startMs={chapter.startMs} title={chapter.title} state={state} />
                </li>
              );
            })}
          </ol>
        )}
      </li>
    );
  };

  return (
    <aside className="watch-outline" aria-label="Outline" hidden={hidden}>
      <div className="watch-outline-head">
        <div className="watch-outline-title">
          <strong>Outline</strong>
          <span>
            {videos.length} video{videos.length === 1 ? "" : "s"}
            {chapters !== null && (chapterCount ? ` · ${chapterCount} chapters` : "")}
            {source && <span title={source}> · from {source.includes("youtube.com/") ? "YouTube" : "BJJ Fanatics"}</span>}
            {madeByAi && <span title="Chapters Rolla made from the transcripts. AI can put a chapter in the wrong place or misname it."> · by AI</span>}
          </span>
          {(withChapters.length > 0 || sectioned) && !filtering && (
            <button
              onClick={() => { setExpanded(allOpen ? new Set() : new Set(withChapters.map((item) => item.id))); setOpenSections(allOpen ? new Set() : new Set(headings)); }}
              title={allOpen ? "Close every list in the outline" : "Open every list in the outline"}
            >
              {allOpen ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
              {allOpen ? "Collapse all" : "Expand all"}
            </button>
          )}
        </div>
        {making && chapters && <ChapterMakerPanel making={making} access={access} />}
        {(chapterCount > 0 || videos.length >= FILTER_VIDEOS_FROM) && (
          <label className="watch-filter">
            <Search size={15} aria-hidden="true" />
            <input
              ref={field}
              type="search"
              value={query}
              placeholder={chapterCount ? "Filter chapters" : "Filter videos"}
              aria-label={chapterCount ? "Filter chapters" : "Filter videos"}
              spellCheck={false}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (query) setQuery(""); else event.currentTarget.blur(); }
                if (event.key === "Enter" && filtering && firstMatch) {
                  event.preventDefault();
                  onPlay(firstMatch.item.id, firstMatch.visible[0]?.startMs ?? 0);
                }
              }}
            />
            {terms.length > 0 ? (
              <>
                <small>{matchCount}</small>
                <button type="button" onClick={() => { setQuery(""); field.current?.focus(); }} aria-label="Clear the filter" title="Clear (Esc)"><X size={13} /></button>
              </>
            ) : <kbd title="Press / to filter">/</kbd>}
            <button
              type="button"
              className={`watch-filter-favourites${onlyFavourites ? " on" : ""}`}
              aria-pressed={onlyFavourites}
              aria-label="Favourites only"
              title={onlyFavourites ? "Show everything" : `Show only your favourite ${chapterCount ? "chapters" : "videos"}`}
              onClick={(event) => { event.preventDefault(); setOnlyFavourites(!onlyFavourites); }}
            >
              <Star size={14} fill={onlyFavourites ? "currentColor" : "none"} />
            </button>
          </label>
        )}
      </div>
      <div className="watch-outline-list" ref={(element) => { box.current = element; }}>
        {chapters === null && <OutlineSkeleton volumes={videos.length} />}
        {chapters !== null && Boolean(chaptersError) && (
          <ErrorNotice compact className="watch-outline-error" title="Couldn’t load the chapters" error={chaptersError} onRetry={onRetryChapters} />
        )}
        {filtering && !matchCount && (
          <p className="watch-note">
            {!terms.length ? `No favourite ${chapterCount ? "chapters" : "videos"} yet. Star one to find it here.` : `No ${onlyFavourites ? "favourite " : ""}${chapterCount ? "chapters" : "videos"} match “${query.trim()}”.`}
          </p>
        )}
        {chapters !== null && (sectioned ? naming.sections.map((section) => {
          const id = section.videoIds[0];
          const items = section.videoIds.flatMap((videoIdOf) => entries.get(videoIdOf) ?? []);
          if (!items.some((entry) => entry.show)) return null;
          if (section.title === null) return <ol key={id} className="stagger-in">{items.map(row)}</ol>;
          const open = filtering || openSections.has(id);
          const parts = items.reduce((sum, entry) => sum + Math.max(1, entry.list.length), 0);
          const viewed = items.reduce((sum, entry) => sum + (entry.list.length ? entry.status.viewedCount : Number(entry.status.whole.viewed)), 0);
          const length = items.reduce((sum, entry) => sum + (entry.item.durationMs ?? 0), 0);
          return (
            <section key={id} className={`watch-section${open ? " open" : ""}${id === playingSection ? " playing" : ""}`}>
              <button className="watch-section-head" aria-expanded={open} onClick={() => !filtering && toggleSection(id)}>
                <ChevronRight className="watch-volume-chevron" size={16} aria-hidden="true" />
                <strong {...tip.props(section.title)}>{mark(section.title)}</strong>
                <time title={`${viewed} of ${parts} viewed`}>
                  {items.some((entry) => !entry.list.length && inTheMaking.get(entry.item.id) === "working")
                    ? <LoaderCircle className="watch-volume-reading spin" size={13} aria-label="Chapters are being made" />
                    : <ViewedRing viewed={viewed === parts} share={viewed / parts} size={13} />}
                  {items.length}{length > 0 && ` · ${clock(length)}`}
                </time>
              </button>
              {open && <ol>{items.map(row)}</ol>}
            </section>
          );
        }) : <ol className="stagger-in">{shown.map(row)}</ol>)}
      </div>
      {tip.node}
    </aside>
  );
}

/** Where a chapter stands: viewed or not, how much of it was watched, and whether it is a favourite. */
type ChapterState = { viewed: boolean; share: number; manual: boolean; favourite: boolean };
const NO_PROGRESS: ChapterState = { viewed: false, share: 0, manual: false, favourite: false };

/**
 * The state of each of a volume's chapters, and of the volume as a whole when it has no chapters.
 * A chapter counts as viewed once most of it has played (VIEWED_SHARE), unless it was marked by hand.
 */
function chapterStatus(video: Video, list: VideoChapter[], watched: WatchRange[] | undefined, marks: Record<string, ChapterMark>): { chapters: Map<VideoChapter, ChapterState>; viewedCount: number; whole: ChapterState } {
  const state = (startMs: number, endMs: number | null): ChapterState => {
    const share = endMs === null ? 0 : rangeCoverage(watched ?? [], startMs, endMs);
    const saved = marks[markKey(video.id, startMs)];
    const manual = saved?.viewed !== undefined && saved.viewed !== null;
    return { viewed: manual ? Boolean(saved.viewed) : share >= VIEWED_SHARE, share, manual, favourite: saved?.favourite ?? false };
  };
  const ends = chapterEnds(list.map((chapter) => chapter.startMs), video.durationMs);
  const chapters = new Map(list.map((chapter, index) => [chapter, state(chapter.startMs, ends[index])]));
  let viewedCount = 0;
  for (const item of chapters.values()) if (item.viewed) viewedCount++;
  return { chapters, viewedCount, whole: list.length ? NO_PROGRESS : state(0, video.durationMs ?? null) };
}

/** A ring that fills as a chapter is watched and shows a tick once it counts as viewed. */
function ViewedRing({ viewed, share, size = 18 }: { viewed: boolean; share: number; size?: number }): ReactElement {
  const length = 2 * Math.PI * 7;
  return (
    <svg className={`watch-ring${viewed ? " viewed" : ""}`} viewBox="0 0 18 18" width={size} height={size} aria-hidden="true">
      {viewed ? (
        <>
          <circle cx="9" cy="9" r="8" className="watch-ring-fill" />
          <path d="M5.4 9.3l2.4 2.4 4.8-5" className="watch-ring-check" />
        </>
      ) : (
        <>
          <circle cx="9" cy="9" r="7" className="watch-ring-track" />
          {share > 0.01 && <circle cx="9" cy="9" r="7" className="watch-ring-arc" strokeDasharray={`${share * length} ${length}`} transform="rotate(-90 9 9)" />}
        </>
      )}
    </svg>
  );
}

/**
 * A chapter's favourite star and viewed mark. Clicking the mark flips it by hand; flipping it back
 * to what the watching says leaves it to the watching again.
 */
function ChapterMarkButtons({ videoId, startMs = 0, title, state }: { videoId: string; startMs?: number; title: string; state: ChapterState }): ReactElement {
  const automatic = state.share >= VIEWED_SHARE;
  const percent = Math.round(state.share * 100);
  const viewedTitle = state.viewed
    ? `Viewed${state.manual ? " (marked by hand)" : ""}. Click to mark it unviewed.`
    : `${percent ? `${percent}% watched. ` : ""}${state.manual && automatic ? "Marked unviewed by hand. " : ""}Click to mark it viewed.`;
  return (
    <span className="watch-marks">
      <button
        className={`watch-mark-favourite${state.favourite ? " on" : ""}`}
        aria-pressed={state.favourite}
        aria-label={`Favourite: ${title}`}
        title={state.favourite ? "Remove from favourites" : "Add to favourites"}
        onClick={() => setChapterMark(videoId, startMs, { favourite: !state.favourite })}
      >
        <Star size={14} fill={state.favourite ? "currentColor" : "none"} />
      </button>
      <button
        className="watch-mark-viewed"
        aria-pressed={state.viewed}
        aria-label={`Viewed: ${title}`}
        title={viewedTitle}
        onClick={() => {
          const next = !state.viewed;
          // Back to what the watching says: no need to remember it by hand.
          setChapterMark(videoId, startMs, { viewed: next === automatic ? null : next });
        }}
      >
        <ViewedRing viewed={state.viewed} share={state.share} />
      </button>
    </span>
  );
}

// A label cut short shows its whole text this soon after the pointer rests on it.
const TIP_DELAY_MS = 350;

/**
 * The whole text of a label cut short with an ellipsis, shown just below it while the pointer
 * rests on it. Labels that fit show nothing. Spread props(text) on the label and render node.
 */
function useOverflowTip(): { props: (text: string) => { onMouseEnter: (event: ReactMouseEvent<HTMLElement>) => void; onMouseLeave: () => void }; node: ReactElement | null } {
  const [tip, setTip] = useState<{ text: string; left: number; top?: number; bottom?: number; width: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hide = useCallback(() => { window.clearTimeout(timer.current); setTip(null); }, []);
  useEffect(() => {
    // Scrolling moves the label away from its tip.
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => { window.removeEventListener("scroll", hide, true); window.removeEventListener("blur", hide); window.clearTimeout(timer.current); };
  }, [hide]);
  const props = (text: string) => ({
    onMouseEnter: (event: ReactMouseEvent<HTMLElement>) => {
      const element = event.currentTarget;
      window.clearTimeout(timer.current);
      if (element.scrollWidth <= element.clientWidth + 1) return;
      timer.current = window.setTimeout(() => {
        if (!element.isConnected) return;
        const rect = element.getBoundingClientRect();
        const left = Math.max(8, Math.min(rect.left - 8, window.innerWidth - 328));
        const width = Math.min(Math.max(rect.width + 16, 280), window.innerWidth - left - 8);
        const below = rect.bottom + 90 < window.innerHeight;
        setTip({ text, left, width, ...(below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }) });
      }, TIP_DELAY_MS);
    },
    onMouseLeave: hide,
  });
  const node = tip && (
    <div className="watch-tip" role="tooltip" style={{ left: tip.left, top: tip.top, bottom: tip.bottom, maxWidth: tip.width }}>
      {tip.text}
    </div>
  );
  return { props, node };
}

/** The outline while its chapters load: a few volume rows, the first one open on its chapters. */
function OutlineSkeleton({ volumes }: { volumes: number }): ReactElement {
  return (
    <LoadingRegion label="Loading the outline" className="watch-outline-skeleton">
      {Array.from({ length: Math.min(Math.max(volumes, 1), 5) }, (_, index) => (
        <div key={index} className="watch-skeleton-volume">
          <div className="watch-skeleton-head">
            <Skeleton width={16} height={16} radius={4} />
            <span>
              <Skeleton width={`${40 + ((index * 13) % 25)}%`} height={14} />
              <Skeleton width={`${60 + ((index * 11) % 30)}%`} height={11} />
            </span>
            <Skeleton width={42} height={12} />
          </div>
          {index === 0 && Array.from({ length: 6 }, (_, row) => (
            <div key={row} className="watch-skeleton-chapter">
              <Skeleton width={40} height={11} />
              <Skeleton width={`${55 + ((row * 17) % 40)}%`} height={13} />
            </div>
          ))}
        </div>
      ))}
    </LoadingRegion>
  );
}

const SUBTITLE_SIZES: Array<[SubtitleSize, string]> = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]];
const FRAME_MS = 1000 / 30;
/** Fields where typing goes to the field, not the player. */
const isTypingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest("textarea, select, [role='dialog'], .modal-backdrop")) return true;
  return target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(target.type);
};

/**
 * The player of the clip in front: plays the instructional from its place, volume after volume,
 * and lets the outline beside it move it to another place.
 */
/** Which cloud service holds a video that isn't on this Mac yet, as far as its folder tells. */
function storedIn(video: Video): string {
  return cloudService(video.sourcePath) ?? GENERIC_CLOUD;
}

// A full volume can take many minutes on a slow connection, so only after this long does the
// note offer a way to check on the download.
const SLOW_DOWNLOAD_MS = 3 * 60_000;

/** Shown over the player while macOS downloads the volume. Keyed by video, so its clock restarts for each one. */
function DownloadingNotice({ video }: { video: Video }) {
  const slow = useDelayedFlag(true, SLOW_DOWNLOAD_MS);
  const service = storedIn(video);
  return (
    <div className="watch-empty watch-downloading" role="status">
      <CloudDownload size={22} />
      <strong>Downloading from {service}</strong>
      <span>{video.title} is stored in {service}, not on this Mac. It will play once macOS has downloaded it, which for a full volume can take a few minutes.</span>
      {slow && (
        <span className="watch-downloading-slow">
          This is taking a while. On a slow connection a large volume can take much longer. To check that it is downloading, find it in Finder.
          <button type="button" onClick={() => window.rolla.media.reveal(video.id).catch((error: unknown) => notifyError("Couldn’t show the file in Finder", error))}>Show in Finder</button>
        </span>
      )}
    </div>
  );
}

/** What was missed at the end of a volume, being watched again one part after the other. `ended`: the part that ended the volume. */
type WatchingAgain = { parts: PathFinish["again"]; at: number; ended: PathPart };
/** How long a part that has just begun is named in full screen. */
const STARTED_MS = 4000;

function WatchPlayer({ instructionalId, videos, byVideo, sections, initial, moment, fileStates, setFileStates, wide, onWide, control, autoPlay, onStarted, onPlace, onOpenPart, onLibrary }: {
  instructionalId: string;
  videos: Video[];
  byVideo: Map<string, VideoChapter[]>;
  sections: VideoNames["sections"];
  initial: Place;
  /** The moment of a chart this was opened at, whose topic it pauses after. */
  moment?: Part["moment"];
  fileStates: Record<string, VideoFileState>;
  setFileStates: Dispatch<SetStateAction<Record<string, VideoFileState>>>;
  wide: boolean;
  onWide: (wide: boolean) => void;
  control: MutableRefObject<PlayerControl | null>;
  /** Start playing at once; a clip restored from the last session waits instead. */
  autoPlay: boolean;
  onStarted: () => void;
  onPlace: (place: Place) => void;
  onOpenPart: (place: Place) => void;
  onLibrary: () => void;
}): ReactElement {
  const [videoId, setVideoId] = useState<string | null>(initial.videoId);
  const [start, setStart] = useState(initial.positionMs);
  const [position, setPosition] = useState(initial.positionMs);
  const [bufferedMs, setBufferedMs] = useState(initial.positionMs);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  // ⌘ held over the timeline: a click there opens that moment in a new tab.
  const [newTabHint, setNewTabHint] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [paused, setPaused] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [pictureInPicture, setPictureInPicture] = useState(false);
  const [idle, setIdle] = useState(false);
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const [flash, setFlash] = useState<{ text: string; key: number } | null>(null);
  const [playFlash, setPlayFlash] = useState<{ action: "play" | "pause"; key: number } | null>(null);
  const [cues, setCues] = useState<Cue[] | null>(null);
  const [cuesFailed, setCuesFailed] = useState(false);
  const [cuesAttempt, setCuesAttempt] = useState(0);
  // The volume whose first frame is showing. Until then the video waits under a placeholder and
  // fades in, instead of popping in black.
  const [readyFor, setReadyFor] = useState<string | null>(null);
  // Why the file of the playing volume could not be found, when it could not.
  const [fileCheckError, setFileCheckError] = useState<unknown>(null);
  const [fileAttempt, setFileAttempt] = useState(0);
  const [volume, setVolume] = useSetting("volume", 1);
  const [muted, setMuted] = useSetting("muted", false);
  // Speed and subtitles are shared with phones; volume and the rest stay with this window.
  const [rate, setRate] = usePlayerPreference("rate");
  const [subtitlesOn, setSubtitlesOn] = usePlayerPreference("subtitles");
  const [subtitleSize, setSubtitleSize] = usePlayerPreference("subtitleSize");
  const [remaining, setRemaining] = useSetting("remaining", false);
  // Quizzes: on or off for this instructional, shared with phones. The video's questions are asked
  // for (which has them written) only once this clip has played with quizzes on.
  const [quizSetting, setQuizSetting] = useQuizSetting(instructionalId);
  const quizOn = quizSetting?.enabled === true;
  const [played, setPlayed] = useState(false);
  const quizVideo = useQuizVideo(videoId, quizOn && played);
  const [scheduler] = useState(() => new QuizScheduler());
  // On, but no questions are coming for this video: out of credit, say. The button says so.
  const quizStuck = quizOn && played && quizNeedsAttention(quizVideo);
  const [asking, setAsking] = useState<AskedQuestion | null>(null);
  const [quizMenu, setQuizMenu] = useState(false);
  const [results, setResults] = useState(false);
  // Paused because the topic it was opened for ended.
  const [topicOver, setTopicOver] = useState(false);
  const reached = useRef(initial.positionMs);
  // In full screen the outline is out of view, so there the player says how far into the whole
  // instructional this is and what comes next, and stops for a moment at the end of a volume.
  const path = useWatchPath(instructionalId, videos, byVideo, sections, quizVideo, fullscreen);
  const pathShown = fullscreen && path.shown;
  const [listing, setListing] = useState(false);
  const listPresence = usePresence(listing, 220);
  const [finish, setFinish] = useState<{ finish: PathFinish; ended: PathPart } | null>(null);
  const [startedPart, setStartedPart] = useState(false);
  const startedTimer = useRef<number | undefined>(undefined);
  const playingPart = useRef<string | null>(null);
  const again = useRef<WatchingAgain | null>(null);
  // The video ended under a question: carrying on means the next video.
  const endPending = useRef(false);
  const player = useRef<HTMLVideoElement | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const track = useRef<HTMLDivElement | null>(null);
  const idleTimer = useRef<number | undefined>(undefined);
  const clickTimer = useRef<number | undefined>(undefined);
  const flashTimer = useRef<number | undefined>(undefined);
  // A seek made while paused restarts the stream paused, at the new place.
  const holdPaused = useRef(false);
  // The stretch playing now. It is recorded as watched when playback stops or jumps, and every 10 seconds.
  // A clip restored from the last session stays paused until played, even when its stream restarts.
  const holdFirst = useRef(!autoPlay);
  const stretch = useRef<{ videoId: string; from: number; to: number } | null>(null);
  const endStretch = () => {
    const current = stretch.current;
    stretch.current = null;
    if (current) recordWatched(current.videoId, current.from, current.to);
  };
  const extendStretch = (element: HTMLVideoElement, at: number) => {
    if (!videoId || element.paused || element.seeking) return;
    const current = stretch.current;
    if (current && current.videoId === videoId && at >= current.to - 250 && at - current.to < 3000) {
      current.to = Math.max(current.to, at);
      if (current.to - current.from < 10_000) return;
    }
    endStretch();
    stretch.current = { videoId, from: at, to: at };
  };

  // Stop the stream when the part closes or goes to the back.
  useEffect(() => () => {
    endStretch();
    const element = player.current;
    if (element) { element.pause(); element.removeAttribute("src"); element.load(); }
    window.clearTimeout(idleTimer.current);
    window.clearTimeout(clickTimer.current);
    window.clearTimeout(flashTimer.current);
    window.clearTimeout(startedTimer.current);
  }, []);
  // Tell the tab where this part is, so it can name it and resume it here.
  useEffect(() => { onPlace({ videoId, positionMs: position }); }, [videoId, position]);
  const video = videos.find((item) => item.id === videoId) ?? null;
  const videoChapters = (videoId && byVideo.get(videoId)) || [];
  const current = currentChapterIndex(videoChapters, position);
  const duration = video?.durationMs ?? 0;
  const topic = moment && moment.videoId === videoId ? topicAt(videoChapters, moment.atMs, video?.durationMs) : null;
  const lastMs = Math.max(0, duration - END_MARGIN_MS);

  // The settings belong to the player, not the stream, so put them back on every new stream.
  const applySettings = useCallback((element: HTMLVideoElement) => {
    element.volume = volume;
    element.muted = muted;
    element.defaultPlaybackRate = rate;
    element.playbackRate = rate;
  }, [volume, muted, rate]);
  useEffect(() => { if (player.current) applySettings(player.current); }, [applySettings]);

  const showFlash = (text: string) => {
    window.clearTimeout(flashTimer.current);
    setPlayFlash(null);
    setFlash({ text, key: Date.now() });
    flashTimer.current = window.setTimeout(() => setFlash(null), 750);
  };

  const seek = useCallback((target: Video, startMs: number, options: { play?: boolean } = {}) => {
    if (target.availability !== "available") return;
    const resume = options.play ?? true;
    // Asking to play lets a clip restored from the last session play from now on.
    if (resume) holdFirst.current = false;
    const offset = Math.max(0, Math.min(startMs, (target.durationMs ?? Infinity) - END_MARGIN_MS));
    setError(false);
    setScrubbing(null);
    setPosition(offset);
    const element = player.current;
    // Within the part of this stream already loaded, move the playhead instead of restarting it.
    if (element && target.id === videoId && offset >= start) {
      const seconds = (offset - start) / 1000;
      for (let i = 0; i < element.buffered.length; i++) {
        if (seconds >= element.buffered.start(i) && seconds <= element.buffered.end(i) - 0.05) {
          element.currentTime = seconds;
          if (resume) void element.play().catch(() => undefined);
          return;
        }
      }
    }
    if (target.id === videoId && offset === start && element) {
      element.currentTime = 0;
      if (resume) void element.play().catch(() => undefined);
      return;
    }
    holdPaused.current = !resume;
    setLoading(true);
    setVideoId(target.id);
    setStart(offset);
    setBufferedMs(offset);
  }, [videoId, start]);

  // Let the outline move this player.
  useEffect(() => {
    control.current = {
      play: (id, positionMs) => {
        const target = videos.find((item) => item.id === id);
        if (target) seek(target, positionMs);
      },
      pause: () => player.current?.pause(),
    };
  });
  useEffect(() => () => { control.current = null; }, [control]);

  const index = videos.findIndex((item) => item.id === videoId);
  const nextVideo = videos.slice(index + 1).find((item) => item.availability === "available");
  const fileState = videoId ? fileStates[videoId] : undefined;

  // Another video starts a new stretch of watching, and leaves any question behind.
  useEffect(() => { scheduler.reset(); setAsking(null); endPending.current = false; }, [scheduler, videoId]);
  /** Playback reached `at`: puts a question when one is due, pausing the video. Not in picture in picture, where it couldn't be seen. */
  const askAt = (at: number): boolean => {
    if (!video || asking) return false;
    const usable = quizOn && !results && !finish && !document.pictureInPictureElement;
    // Watching again is for the questions that were missed, at the end of each part.
    const missed = (question: WatchQuizQuestion) => path.segments.some((segment) => segment.last === "wrong" && segment.videoId === question.videoId && segment.startMs === question.segmentStartMs);
    const questions = usable ? (quizVideo?.questions ?? []).filter(canAsk) : [];
    const question = scheduler.progress(at, { mode: again.current ? "chapter" : quizSetting?.mode ?? "chapter", questions: again.current ? questions.filter(missed) : questions, durationMs: video.durationMs, now: Date.now() });
    if (!question) return false;
    player.current?.pause();
    setMenu(false);
    setQuizMenu(false);
    window.clearTimeout(startedTimer.current);
    setStartedPart(false);
    setAsking({ question, choices: shuffledChoices(question) });
    return true;
  };
  const closeQuestion = (then: "continue" | "rewatch") => {
    const current = asking;
    const ended = endPending.current;
    endPending.current = false;
    setAsking(null);
    if (!current || !video) return;
    if (then === "rewatch") { if (again.current) scheduler.askAgain(); seek(video, rewatchMs(current.question)); }
    // The last of the video, or of what is watched again: on to what follows, without its last second.
    else if (ended || (pathShown && askedEnding && (again.current || lastOfVideo(askedPart)))) onward(askedPart);
    else void player.current?.play().catch(() => undefined);
  };
  // ----- What comes next, and the end of a volume -----
  const nowPart = path.at(videoId, position);
  /** What plays after a part: the next one, or the next of those being watched again. */
  const following = (part: PathPart): PathPart | null => {
    const redo = again.current;
    return redo && partKey(redo.parts[redo.at].part) === partKey(part) ? redo.parts[redo.at + 1]?.part ?? null : partAfter(path.groups, part);
  };
  const lastOfVideo = (part: PathPart | null) => { const next = part && partAfter(path.groups, part); return Boolean(part) && next?.videoId !== part?.videoId; };
  const playPart = (part: PathPart, fromMs = part.startMs) => { const target = videos.find((item) => item.id === part.videoId); if (target) seek(target, fromMs); };
  // The part a question is about. Asked as that part ends, what comes next is part of the answer.
  const askedPart = asking && path.at(asking.question.videoId, asking.question.segmentStartMs);
  const askedEnding = Boolean(askedPart && isEnding(askedPart, position));
  /** Shows that a volume is done, or everything, if enough of it was watched. Only in full screen: elsewhere the outline shows it. */
  const showFinish = (ended: PathPart): boolean => {
    const done = pathShown ? pathFinish(path.groups, ended, path.done, path.results) : null;
    if (!done) return false;
    player.current?.pause();
    setMenu(false); setQuizMenu(false); setListing(false);
    setFinish({ finish: done, ended });
    return true;
  };
  const playMissed = () => {
    const { parts, at } = again.current!;
    // Its question comes up again, however recently it was asked.
    scheduler.askAgain();
    playPart(parts[at].part, parts[at].fromMs);
  };
  /** A part ended that something other than the rest of its video follows. */
  const onward = (ended: PathPart | null) => {
    const redo = again.current;
    if (redo && redo.at + 1 < redo.parts.length) { again.current = { ...redo, at: redo.at + 1 }; playMissed(); return; }
    again.current = null;
    if ((redo && showFinish(redo.ended)) || (ended && showFinish(ended))) return;
    if (nextVideo) seek(nextVideo, 0);
  };
  /** Follows playback from part to part. Returns whether it moved on by itself. */
  const followParts = (at: number): boolean => {
    const redo = again.current?.parts[again.current.at].part;
    // Somewhere else by hand: that is watching on, not watching again.
    if (redo && (redo.videoId !== videoId || at < redo.startMs - 1000 || (redo.endMs !== null && at > redo.endMs + 2000))) again.current = null;
    // Its question didn't come: quizzes are off, or it was watched from further in.
    else if (redo && redo.endMs !== null && at >= redo.endMs) { onward(redo); return true; }
    return false;
  };
  /** A part just began: what played of the one before counts at once, and in full screen the new one is named. */
  const enterPart = (at: number) => {
    const now = path.at(videoId, at), key = now && partKey(now);
    if (key === playingPart.current) return;
    const first = playingPart.current === null;
    playingPart.current = key;
    endStretch();
    window.clearTimeout(startedTimer.current);
    setStartedPart(false);
    // With the controls or the list on show, those say it.
    if (first || !pathShown || controlsShown || listing) return;
    // A question about the part before comes first, a moment after this one began.
    startedTimer.current = window.setTimeout(() => {
      setStartedPart(true);
      startedTimer.current = window.setTimeout(() => setStartedPart(false), STARTED_MS);
    }, 1000);
  };
  // Not when the answer leads to the end of the volume instead.
  const askedNext = askedPart && askedEnding && !(lastOfVideo(askedPart) && pathFinish(path.groups, askedPart, path.done, path.results)) ? following(askedPart) : null;
  const soonSeconds = nowPart && !paused && !asking ? endsIn(nowPart, position, rate) : null;
  const soon = soonSeconds === null ? null : { seconds: soonSeconds, left: Math.max(0, (nowPart!.endMs! - position) / (rate || 1) / NEXT_NOTICE_MS) };
  // Quizzes turned off (here or on a phone) under a question: it goes, and the video carries on.
  useEffect(() => { if (!quizOn && asking) closeQuestion("continue"); });
  const openResults = () => { setQuizMenu(false); player.current?.pause(); setResults(true); };

  // The playing volume: ask for it from cloud storage if needed, and check back until it has arrived.
  useEffect(() => {
    if (!videoId || fileState === "local" || fileState === "missing") return;
    let live = true;
    const check = () => {
      window.rolla.media.fileStates([videoId], [videoId])
        .then((states) => {
          if (!live) return;
          setFileCheckError(null);
          setFileStates((previous) => ({ ...previous, ...states }));
        })
        .catch((error: unknown) => {
          if (!live) return;
          // While the file downloads, a missed check is simply made again in a moment. With nothing
          // known about the file yet, the player would wait blank, so say what went wrong.
          if (fileState === undefined) setFileCheckError(error);
          else console.warn("Checking the video file failed", error);
        });
    };
    check();
    const timer = window.setInterval(check, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, [videoId, fileState, setFileStates, fileAttempt]);
  // While one volume plays, fetch the next from cloud storage so it is ready when this one ends. If the
  // request fails, the next volume asks again when it starts, and reports a failure then.
  const nextId = nextVideo?.id;
  const nextState = nextId ? fileStates[nextId] : undefined;
  useEffect(() => {
    if (fileState === "local" && nextId && nextState === "cloud") {
      window.rolla.media.fileStates([nextId], [nextId]).catch((error: unknown) => console.warn("Fetching the next volume from cloud storage failed", error));
    }
  }, [fileState, nextId, nextState]);
  // The playing volume's transcript, shown as subtitles.
  useEffect(() => {
    setCues(null);
    setCuesFailed(false);
    if (!videoId) return;
    let live = true;
    window.rolla.media.subtitles(videoId)
      .then((rows) => { if (live) setCues(rows); })
      .catch((error: unknown) => {
        if (!live) return;
        setCues([]);
        setCuesFailed(true);
        notifyError("Couldn’t load the subtitles", error, { label: "Try again", onAction: () => setCuesAttempt((count) => count + 1) });
      });
    return () => { live = false; };
  }, [videoId, cuesAttempt]);
  // Follow full screen and picture in picture however they were entered or left.
  useEffect(() => {
    const update = () => {
      const full = document.fullscreenElement !== null && document.fullscreenElement === stage.current;
      setFullscreen(full);
      // These belong to full screen: outside it the outline takes over.
      if (!full) { setListing(false); setFinish(null); setStartedPart(false); again.current = null; }
    };
    document.addEventListener("fullscreenchange", update);
    // Picture in picture events bubble up from the video.
    const box = stage.current;
    const enter = () => setPictureInPicture(true);
    const leave = () => setPictureInPicture(false);
    box?.addEventListener("enterpictureinpicture", enter);
    box?.addEventListener("leavepictureinpicture", leave);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      box?.removeEventListener("enterpictureinpicture", enter);
      box?.removeEventListener("leavepictureinpicture", leave);
    };
  }, []);

  const previousVideo = [...videos.slice(0, Math.max(0, index))].reverse().find((item) => item.availability === "available");
  const step = (direction: 1 | -1) => {
    if (!video) return;
    const play = { play: !paused };
    if (direction === 1) {
      const next = videoChapters[current + 1];
      if (next) seek(video, next.startMs, play);
      else if (nextVideo) seek(nextVideo, 0, play);
    } else {
      // Back to the start of this chapter, or the previous one if it has only just begun.
      const here = videoChapters[current];
      if (here && position - here.startMs > 3000) seek(video, here.startMs, play);
      else if (current > 0) seek(video, videoChapters[current - 1].startMs, play);
      else if (position > 3000) seek(video, 0, play);
      else if (previousVideo) { const list = byVideo.get(previousVideo.id) ?? []; seek(previousVideo, list.length ? list[list.length - 1].startMs : 0, play); }
    }
  };
  const volumeLabel = (item: Video, number: number) => byVideo.get(item.id)?.[0]?.volumeLabel ?? `Video ${number}`;

  // play() is cut short whenever a pause or a new stream comes first, which is expected. A stream
  // that really fails raises the video's error event, shown over the player.
  const togglePlay = () => {
    const element = player.current;
    if (!element) return;
    // Both signs sit in the middle of the picture, so the newest one takes the place.
    setFlash(null);
    setPlayFlash({ action: element.paused ? "play" : "pause", key: Date.now() });
    // Playing now overrules a seek made while paused whose stream is still loading.
    if (element.paused) { holdPaused.current = false; void element.play().catch(() => undefined); }
    else element.pause();
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch((caught: unknown) => notifyError("Couldn’t leave full screen", caught));
    else stage.current?.requestFullscreen().catch((caught: unknown) => notifyError("Couldn’t go full screen", caught));
  };
  const togglePictureInPicture = () => {
    const element = player.current;
    if (!element) return;
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch((caught: unknown) => notifyError("Couldn’t leave picture in picture", caught));
    else element.requestPictureInPicture().catch((caught: unknown) => notifyError("Picture in picture isn’t available right now", caught));
  };
  // Start the stream again at the place it failed.
  const retryPlayback = () => {
    setError(false);
    setLoading(true);
    const at = Math.round(position);
    if (at !== start) { setStart(at); setBufferedMs(at); } else player.current?.load();
  };
  const changeVolume = (next: number) => {
    const level = Math.round(Math.max(0, Math.min(1, next)) * 100) / 100;
    setVolume(level);
    setMuted(level === 0);
    return level;
  };
  const changeRate = (next: number) => { setRate(next); showFlash(rateLabel(next)); };
  const toggleSubtitles = () => { setSubtitlesOn(!subtitlesOn); showFlash(subtitlesOn ? "Subtitles off" : "Subtitles on"); };
  const seekBy = (ms: number) => {
    if (!video) return;
    seek(video, (scrubbing ?? position) + ms, { play: !paused });
    showFlash(`${ms > 0 ? "+" : "−"}${Math.abs(ms) / 1000} s`);
  };
  const stepFrame = (direction: 1 | -1) => {
    const element = player.current;
    if (!element || !video) return;
    element.pause();
    seek(video, position + direction * FRAME_MS, { play: false });
  };

  // The controls slide out while the video plays and the pointer rests.
  const wake = () => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 2600);
  };
  // The latest handler, so the window listener below never sees stale state.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKey.current = (event) => {
    // A question, the results or a flow chart are over the video: they take the keys.
    if (event.defaultPrevented || asking || results || isTypingTarget(event.target) || document.querySelector(".diagram-modal.whole")) return;
    if (event.key === "Escape" && (help || menu || quizMenu || listing)) { event.preventDefault(); setHelp(false); setMenu(false); setQuizMenu(false); setListing(false); return; }
    const command = playerCommand(event);
    // At the end of a volume its buttons take the keys.
    if (!command || !video || (finish && command.type !== "fullscreen")) return;
    event.preventDefault();
    wake();
    switch (command.type) {
      case "toggle-play": togglePlay(); break;
      case "seek-by": seekBy(command.ms); break;
      case "seek-to-fraction": seek(video, duration * command.fraction, { play: !paused }); break;
      case "seek-to-start": seek(video, 0, { play: !paused }); break;
      case "seek-to-end": seek(video, lastMs, { play: !paused }); break;
      case "frame": stepFrame(command.direction); break;
      case "chapter": step(command.direction); break;
      case "volume-by": { const level = changeVolume((muted ? 0 : volume) + command.amount); showFlash(`Volume ${Math.round(level * 100)}%`); break; }
      case "mute": setMuted(!muted); showFlash(muted ? `Volume ${Math.round(volume * 100)}%` : "Muted"); break;
      case "rate": changeRate(stepRate(rate, command.direction)); break;
      case "rate-reset": changeRate(1); break;
      case "fullscreen": toggleFullscreen(); break;
      case "wide": onWide(!wide); break;
      case "subtitles": toggleSubtitles(); break;
      case "picture-in-picture": togglePictureInPicture(); break;
      case "help": setHelp(!help); break;
    }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const controlsShown = paused || !idle || menu || quizMenu || help || scrubbing !== null || !video;

  // The timeline: where a pointer at `clientX` points in the video.
  const msAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || !box.width || !duration) return 0;
    return Math.max(0, Math.min(lastMs, ((clientX - box.left) / box.width) * duration));
  };
  const shownMs = scrubbing ?? position;
  const percent = (ms: number) => `${duration ? Math.max(0, Math.min(100, (ms / duration) * 100)) : 0}%`;
  const hoverPicture = useTimelinePreview(video?.id, duration, hover);
  const hoverChapter = hover === null ? null : videoChapters[currentChapterIndex(videoChapters, hover)] ?? null;
  const cue = subtitlesOn && cues ? cueAt(cues, position) : null;
  const hasSubtitles = (cues?.length ?? 0) > 0;
  const level = muted ? 0 : volume;
  const VolumeIcon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  const videoReady = videoId !== null && readyFor === videoId;
  const markReady = () => { if (videoId) setReadyFor(videoId); };
  // Before the first frame a placeholder shows; after it, a spinner while the stream catches up,
  // but only when that takes long enough to notice.
  const waitingForFile = Boolean(video) && fileState === undefined;
  // While the file downloads, the placeholder sits under the note that says so.
  const placeholder = Boolean(video) && !error && (waitingForFile ? !fileCheckError : fileState === "cloud" || (fileState === "local" && !videoReady));
  const buffering = useDelayedFlag(fileState === "local" && videoReady && loading && !error, 200);
  const updateBuffered = (element: HTMLVideoElement) => {
    const at = element.currentTime;
    for (let i = 0; i < element.buffered.length; i++) {
      if (at >= element.buffered.start(i) - 0.5 && at <= element.buffered.end(i)) { setBufferedMs(start + element.buffered.end(i) * 1000); return; }
    }
  };

  return (
        <section className="watch-stage">
          <div
            ref={stage}
            className={`player${controlsShown ? " controls-shown" : ""}${fullscreen ? " fullscreen" : ""}${pathShown && listing ? " listing" : ""}`}
            onPointerMove={wake}
            onPointerLeave={() => { if (!paused) setIdle(true); }}
          >
            {placeholder && (
              <LoadingRegion label={waitingForFile ? "Finding the video file" : fileState === "cloud" && video ? `Downloading from ${storedIn(video)}` : "Loading the video"} className="watch-video-skeleton">
                <Skeleton width="100%" height="100%" radius={0} />
              </LoadingRegion>
            )}
            {video && fileState === "cloud" ? (
              <DownloadingNotice key={video.id} video={video} />
            ) : video && fileState === "missing" ? (
              <p className="watch-empty"><AlertTriangle size={18} /> The original file for {video.title} is unavailable.</p>
            ) : video && fileState === undefined ? (
              fileCheckError ? (
                <ErrorNotice
                  className="watch-file-error"
                  title={`Couldn’t find the file for ${video.title}`}
                  error={fileCheckError}
                  onRetry={() => { setFileCheckError(null); setFileAttempt((count) => count + 1); }}
                />
              ) : null
            ) : video ? (
              <video
                ref={player}
                className={videoReady ? "ready" : undefined}
                src={playbackUrl(video.id, start)}
                autoPlay={autoPlay || !holdFirst.current}
                controls={false}
                onClick={() => {
                  // A double click goes full screen, so wait to be sure this is a single one.
                  window.clearTimeout(clickTimer.current);
                  clickTimer.current = window.setTimeout(togglePlay, 190);
                }}
                onDoubleClick={() => { window.clearTimeout(clickTimer.current); toggleFullscreen(); }}
                onLoadedMetadata={(event) => applySettings(event.currentTarget)}
                onLoadedData={(event) => { markReady(); if (holdPaused.current) { holdPaused.current = false; event.currentTarget.pause(); setLoading(false); } }}
                onPlay={() => { setPaused(false); setTopicOver(false); setPlayed(true); holdFirst.current = false; onStarted(); wake(); }}
                onPause={() => { setPaused(true); endStretch(); }}
                onSeeking={() => { endStretch(); setTopicOver(false); }}
                onWaiting={() => setLoading(true)}
                onPlaying={() => { markReady(); setLoading(false); }}
                onCanPlay={() => { markReady(); setLoading(false); }}
                onSeeked={() => setLoading(false)}
                onProgress={(event) => updateBuffered(event.currentTarget)}
                onTimeUpdate={(event) => { const element = event.currentTarget; const at = start + element.currentTime * 1000; setPosition(at); updateBuffered(element); const playing = !element.paused && !element.seeking; if (playing) enterPart(at); extendStretch(element, at); const before = reached.current; reached.current = at; if (playing && !element.ended && !askAt(at) && !followParts(at) && reachedTopicEnd(topic, before, at)) { element.pause(); setTopicOver(true); } }}
                onEnded={() => {
                  endStretch();
                  // A file that ends a little before its stated length would pass its last question by.
                  if (askAt(Math.max(position, duration))) { endPending.current = true; return; }
                  if (!asking && !finish) onward(path.at(videoId, duration));
                }}
                onError={() => { setLoading(false); setError(true); }}
              />
            ) : (
              <p className="watch-empty"><AlertTriangle size={18} /> None of this instructional's video files are available.</p>
            )}
            {buffering && <div className="watch-loading"><LoaderCircle className="spin" size={30} /></div>}
            {error && (
              <ErrorNotice className="watch-error" title="Playback failed. Check that the original file is available." onRetry={retryPlayback} />
            )}
            {cue && <div className={`player-subtitle ${subtitleSize}`} aria-live="off"><span>{cue.text.trim()}</span></div>}
            {topicOver && topic && !asking && !results && <TopicEnd topic={topic} onContinue={togglePlay} />}
            {flash && <div key={flash.key} className="player-flash" aria-live="polite">{flash.text}</div>}
            {playFlash && <PlayFlash key={playFlash.key} action={playFlash.action} onDone={() => setPlayFlash(null)} />}
            {video && pathShown && nowPart && (
              <PathPlates path={path} now={nowPart} next={following(nowPart)} positionMs={position} controls={controlsShown && !listing} soon={listing ? null : soon} started={startedPart && !listing} onOpenList={() => setListing(true)} />
            )}
            {pathShown && listPresence.mounted && nowPart && (
              <PathList path={path} now={nowPart} next={following(nowPart)} presence={listPresence.state} onPick={(part) => { again.current = null; setListing(false); playPart(part); }} onClose={() => setListing(false)} />
            )}
            {video && !pathShown && (
              <div className="player-top">
                <strong>{videoChapters[current]?.title ?? video.title}</strong>
                <span>{volumeLabel(video, index + 1)}{videoChapters[current] ? ` · ${video.title}` : ""}</span>
              </div>
            )}
            {video && (
              <div className="player-controls" onPointerDown={wake}>
                <div
                  ref={track}
                  className={`player-timeline${scrubbing !== null ? " scrubbing" : ""}`}
                  role="slider"
                  tabIndex={-1}
                  aria-label="Seek"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(duration / 1000)}
                  aria-valuenow={Math.round(shownMs / 1000)}
                  aria-valuetext={clock(shownMs)}
                  aria-disabled={!duration}
                  onPointerDown={(event) => {
                    if (!duration) return;
                    // ⌘-click or middle-click: this moment in a new tab, leaving this one where it is.
                    if (wantsNewPart(event.nativeEvent)) { event.preventDefault(); onOpenPart({ videoId: video.id, positionMs: msAt(event.clientX) }); return; }
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setScrubbing(msAt(event.clientX));
                  }}
                  onPointerMove={(event) => {
                    const at = msAt(event.clientX);
                    setHover(at);
                    setNewTabHint(event.metaKey || event.ctrlKey);
                    if (scrubbing !== null) setScrubbing(at);
                  }}
                  onPointerUp={(event) => { if (scrubbing !== null) seek(video, msAt(event.clientX), { play: !paused }); }}
                  onPointerCancel={() => setScrubbing(null)}
                  onPointerLeave={() => setHover(null)}
                >
                  <div className="player-track">
                    <div className="player-buffered" style={{ left: percent(start), width: `calc(${percent(bufferedMs)} - ${percent(start)})` }} />
                    <div className="player-played" style={{ width: percent(shownMs) }} />
                    {duration > 0 && videoChapters.slice(1).map((chapter) => (
                      <span key={chapter.id} className="player-marker" style={{ left: percent(chapter.startMs) }} />
                    ))}
                  </div>
                  <div className="player-thumb" style={{ left: percent(shownMs) }} />
                  {hover !== null && duration > 0 && (
                    <TimelineTip picture={hoverPicture} at={hover / duration} title={hoverChapter?.title} time={clock(hover)}>
                      {newTabHint && <small>Click to open in a new tab</small>}
                    </TimelineTip>
                  )}
                </div>
                <div className="player-buttons">
                  <button onClick={() => step(-1)} title="Previous chapter (P)" aria-label="Previous chapter"><SkipBack size={17} /></button>
                  <button className="player-play" onClick={togglePlay} title={paused ? "Play (Space)" : "Pause (Space)"} aria-label={paused ? "Play" : "Pause"}>
                    {paused ? <Play size={20} fill="currentColor" /> : <Pause size={20} fill="currentColor" />}
                  </button>
                  <button onClick={() => step(1)} title="Next chapter (N)" aria-label="Next chapter"><SkipForward size={17} /></button>
                  <button onClick={() => seekBy(-10_000)} title="Back 10 seconds (J)" aria-label="Back 10 seconds"><RotateCcw size={17} /></button>
                  <button onClick={() => seekBy(10_000)} title="Forward 10 seconds (L)" aria-label="Forward 10 seconds"><RotateCw size={17} /></button>
                  <div className="player-volume">
                    <button onClick={() => setMuted(!muted)} title={muted ? "Unmute (M)" : "Mute (M)"} aria-label={muted ? "Unmute" : "Mute"}><VolumeIcon size={18} /></button>
                    <input
                      type="range"
                      aria-label="Volume"
                      min={0}
                      max={1}
                      step={0.01}
                      value={level}
                      style={{ "--level": `${level * 100}%` } as CSSProperties}
                      onChange={(event) => changeVolume(event.currentTarget.valueAsNumber)}
                    />
                  </div>
                  <button className="player-time" onClick={() => setRemaining(!remaining)} title={remaining ? "Show time played" : "Show time left"}>
                    {remaining && duration ? `−${clock(duration - shownMs)}` : clock(shownMs)} <span>/ {duration ? clock(duration) : "—"}</span>
                  </button>
                  <span className="player-spacer" />
                  <button
                    className={subtitlesOn && hasSubtitles ? "on" : ""}
                    onClick={toggleSubtitles}
                    disabled={!hasSubtitles}
                    aria-pressed={subtitlesOn}
                    title={hasSubtitles ? `Subtitles ${subtitlesOn ? "on" : "off"} (C)` : cues === null ? "Loading subtitles…" : cuesFailed ? "The subtitles couldn’t load" : "No transcript for this video yet, so no subtitles"}
                    aria-label="Subtitles"
                  >
                    {subtitlesOn && hasSubtitles ? <Captions size={19} /> : <CaptionsOff size={19} />}
                  </button>
                  <div className="player-menu-anchor">
                    <button
                      className={`player-quiz-button${quizMenu ? " on" : ""}${quizOn ? "" : " off"}${quizStuck ? " stuck" : ""}`}
                      onClick={() => { setMenu(false); setQuizMenu(!quizMenu); }}
                      aria-expanded={quizMenu}
                      aria-label="Quiz"
                      title={quizStuck ? `Quiz: ${quizStuckLabel(quizVideo)}` : quizOn && quizSetting ? `Quiz: ${WATCH_QUIZ_MODE_LABELS[quizSetting.mode].toLowerCase()}` : "Quiz: off for this instructional"}
                    >
                      <GraduationCap size={19} />
                    </button>
                    {quizMenu && (
                      <div className="player-menu player-quiz-menu" role="menu">
                        <p>Quiz · this instructional</p>
                        <QuizOptions setting={quizSetting} onChange={setQuizSetting} />
                        {quizOn && (quizStuck
                          ? <p className="wq-status stuck" title={quizStatusText(quizVideo)}><CirclePause size={14} aria-hidden="true" />{quizStuckLabel(quizVideo)}</p>
                          : <p className="wq-status">{played ? quizStatusText(quizVideo) : "Questions come up as you watch."}</p>)}
                        {quizOn && <QuizPicturesOption on={quizSetting.pictures} status={quizPicturesText(played ? quizVideo : null)} onChange={(pictures) => setQuizSetting({ pictures })} />}
                        <button className="player-menu-link" onClick={openResults}><GraduationCap size={15} /> Results and what to review</button>
                      </div>
                    )}
                  </div>
                  <div className="player-menu-anchor">
                    <button className={`player-rate${menu ? " on" : ""}`} onClick={() => { setQuizMenu(false); setMenu(!menu); }} aria-expanded={menu} title="Speed and subtitle size" aria-label="Settings">
                      <Settings size={18} />{rate !== 1 && <small>{rateLabel(rate)}</small>}
                    </button>
                    {menu && (
                      <div className="player-menu" role="menu">
                        <p>Speed</p>
                        <div className="player-chips">
                          {PLAYBACK_RATES.map((item) => (
                            <button key={item} className={item === rate ? "on" : ""} role="menuitemradio" aria-checked={item === rate} onClick={() => changeRate(item)}>{rateLabel(item)}</button>
                          ))}
                        </div>
                        <p>Subtitle size</p>
                        <div className="player-chips">
                          {SUBTITLE_SIZES.map(([size, label]) => (
                            <button key={size} className={size === subtitleSize ? "on" : ""} role="menuitemradio" aria-checked={size === subtitleSize} onClick={() => setSubtitleSize(size)}>{label}</button>
                          ))}
                        </div>
                        <button className="player-menu-link" onClick={() => { setMenu(false); setHelp(true); }}><Keyboard size={15} /> Keyboard shortcuts <kbd>?</kbd></button>
                      </div>
                    )}
                  </div>
                  <button className={pictureInPicture ? "on" : ""} onClick={togglePictureInPicture} title="Picture in picture (I)" aria-label="Picture in picture"><PictureInPicture2 size={18} /></button>
                  {!fullscreen && (
                    <button className={wide ? "on" : ""} onClick={() => onWide(!wide)} aria-pressed={wide} title={wide ? "Show the outline (T)" : "Wide mode: hide the outline (T)"} aria-label="Wide mode">
                      {wide ? <PanelRightOpen size={18} /> : <RectangleHorizontal size={19} />}
                    </button>
                  )}
                  <button onClick={toggleFullscreen} title={fullscreen ? "Exit full screen (F)" : "Full screen (F)"} aria-label={fullscreen ? "Exit full screen" : "Full screen"}>
                    {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                  </button>
                </div>
              </div>
            )}
            {asking && (
              <QuizCard
                key={asking.question.id}
                asked={asking}
                onContinue={() => closeQuestion("continue")}
                onRewatch={() => closeQuestion("rewatch")}
                full={pathShown && askedPart ? { progress: (won) => <QuizProgress path={path} now={nowPart} about={askedPart} won={won} />, next: askedNext && <NextUp part={askedNext} idea={path.idea(askedNext)} /> } : undefined}
              />
            )}
            {pathShown && finish && (
              <PathFinished
                path={path}
                finish={finish.finish}
                onAgain={() => { again.current = { parts: finish.finish.again, at: 0, ended: finish.ended }; setFinish(null); playMissed(); }}
                onNext={() => { setFinish(null); playPart(finish.finish.next!); }}
                onLibrary={() => { void document.exitFullscreen().catch(() => undefined).then(onLibrary); }}
              />
            )}
            {results && (
              <QuizResultsPanel
                instructionalId={instructionalId}
                onClose={() => setResults(false)}
                onPlay={(id, positionMs) => { setResults(false); const target = videos.find((item) => item.id === id); if (target) seek(target, positionMs); }}
              />
            )}
            {help && (
              <div className="player-help" role="dialog" aria-label="Keyboard shortcuts" onClick={() => setHelp(false)}>
                <div onClick={(event) => event.stopPropagation()}>
                  <header><strong>Keyboard shortcuts</strong><button onClick={() => setHelp(false)} aria-label="Close"><X size={16} /></button></header>
                  <dl>
                    {PLAYER_SHORTCUTS.map(([keys, action]) => (
                      <div key={keys}><dt>{keys}</dt><dd>{action}</dd></div>
                    ))}
                  </dl>
                </div>
              </div>
            )}
          </div>
        </section>
  );
}
