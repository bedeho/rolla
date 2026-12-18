import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Cloud, CloudDownload, Film, ListVideo, LoaderCircle, Play, Plus, SquarePlus, X } from "lucide-react";
import type { Instructional, Video, VideoChapter, VideoFileState } from "../../shared/types";
import { mediaUrl, playbackUrl } from "../../shared/media-url";
import { displayTitle } from "../../shared/instructional-title";
import { closeTab, openTab, type TabState } from "../../shared/watch-tabs";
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
export function currentChapterIndex(chapters: Array<{ startMs: number }>, positionMs: number): number {
  let index = -1;
  for (let i = 0; i < chapters.length; i++) if (chapters[i].startMs <= positionMs + 500) index = i;
  return index;
}

export type OpenInstructional = Instructional & { videos: Video[] };
/** Where a part is in the instructional: a video and a time in it. */
type Place = { videoId: string | null; positionMs: number };
type Part = Place & { id: string };

let partCount = 0;
const newPart = (place: Place): Part => ({ id: `part-${++partCount}`, ...place });
const firstPlayable = (videos: Video[]) => videos.find((video) => video.availability === "available")?.id ?? null;
/** Open in a new part tab: a ⌘- or Ctrl-click, or a middle click. */
const wantsNewPart = (event: MouseEvent) => event.metaKey || event.ctrlKey || event.button === 1;

function chaptersByVideo(chapters: VideoChapter[] | null): Map<string, VideoChapter[]> {
  const map = new Map<string, VideoChapter[]>();
  for (const chapter of chapters ?? []) map.set(chapter.videoId, [...(map.get(chapter.videoId) ?? []), chapter]);
  for (const list of map.values()) list.sort((a, b) => a.startMs - b.startMs);
  return map;
}

/**
 * The instructionals open as tabs in the top bar, after the app's own pages.
 * Clicking one brings it to the front; closing one stops its players.
 */
export function InstructionalTabStrip({ items, active, onSelect, onClose }: {
  items: OpenInstructional[];
  active: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}): ReactElement | null {
  if (!items.length) return null;
  return (
    <div className="instructional-tabs" role="tablist" aria-label="Open instructionals">
      {items.map((item) => {
        const selected = item.id === active;
        const name = displayTitle(item.title).title;
        return (
          <div key={item.id} className={`instructional-tab${selected ? " selected" : ""}`} title={item.title}>
            <button
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(item.id)}
              onAuxClick={(event) => { if (event.button === 1) onClose(item.id); }}
            >
              {item.coverThumbnailPath ? <img src={mediaUrl(item.coverThumbnailPath)} alt="" /> : <Film aria-hidden="true" />}
              <span>{name}</span>
            </button>
            <button className="instructional-tab-close" aria-label={`Close ${name}`} title="Close tab" onClick={() => onClose(item.id)}>
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * One instructional's tab: its parts open side by side as tabs, each a player
 * at its own place in the instructional. Only the part in front plays; the
 * others remember where they were and pick up there when brought back.
 */
export function InstructionalWatch({ instructional, videos, active }: { instructional: Instructional; videos: Video[]; active: boolean }): ReactElement {
  const [chapters, setChapters] = useState<VideoChapter[] | null>(null);
  const [parts, setParts] = useState<Part[]>(() => [newPart({ videoId: firstPlayable(videos), positionMs: 0 })]);
  const [tabs, setTabs] = useState<TabState>(() => ({ tabs: parts.map((part) => part.id), active: parts[0].id }));
  // The exact place of each part, updated as it plays without re-rendering.
  const places = useRef(new Map<string, Place>());

  useEffect(() => {
    let live = true;
    void window.rolla.chapters.forInstructional(instructional.id).then((rows) => { if (live) setChapters(rows); }).catch(() => { if (live) setChapters([]); });
    return () => { live = false; };
  }, [instructional.id]);

  const byVideo = useMemo(() => chaptersByVideo(chapters), [chapters]);
  const volumeLabel = (videoId: string | null) => {
    const index = videos.findIndex((video) => video.id === videoId);
    return (videoId && byVideo.get(videoId)?.[0]?.volumeLabel) || (index >= 0 ? `Video ${index + 1}` : "No video");
  };
  const partName = (part: Place) => {
    const list = (part.videoId && byVideo.get(part.videoId)) || [];
    return list[currentChapterIndex(list, part.positionMs)]?.title ?? videos.find((video) => video.id === part.videoId)?.title ?? volumeLabel(part.videoId);
  };

  const front = tabs.active ?? tabs.tabs[0];
  const frontPart = parts.find((part) => part.id === front) ?? parts[0];
  const openPart = (place: Place) => {
    const part = newPart(place);
    setParts((current) => [...current, part]);
    setTabs((current) => openTab(current, part.id));
  };
  const closePart = (id: string) => {
    places.current.delete(id);
    setParts((current) => current.filter((part) => part.id !== id));
    setTabs((current) => closeTab(current, id));
  };
  // The tab label follows the part from chapter to chapter, so re-render only when the chapter changes.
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
  const source = byVideo.values().next().value?.[0]?.sourceUrl ?? null;
  const chapterCount = chapters?.length ?? 0;
  const resume = places.current.get(frontPart.id) ?? frontPart;

  return (
    <div className="watch-view" hidden={!active} aria-label={`Watch ${instructional.title}`}>
      <header className="watch-header">
        <div className="watch-parts" role="tablist" aria-label={`Parts of ${instructional.title} open`}>
          {parts.map((part) => {
            const selected = part.id === frontPart.id;
            return (
              <div key={part.id} className={`watch-part${selected ? " selected" : ""}`} title={`${volumeLabel(part.videoId)} · ${partName(part)}`}>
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
                  <button className="watch-part-close" aria-label="Close this part" title="Close part" onClick={() => closePart(part.id)}>
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
          <button
            className="watch-part-new"
            aria-label="Open another part"
            title="Open another part of this instructional. ⌘-click a chapter in the outline to open it in a new part."
            onClick={() => openPart({ videoId: firstPlayable(videos), positionMs: 0 })}
          >
            <Plus size={15} />
          </button>
        </div>
        <span className="watch-summary">
          {videos.length} video{videos.length === 1 ? "" : "s"}
          {chapters !== null && (chapterCount ? ` · ${chapterCount} chapters` : " · no chapter list")}
          {source && <span title={source}> · chapters from BJJ Fanatics</span>}
        </span>
      </header>
      {active && (
        <WatchPlayer
          key={frontPart.id}
          videos={videos}
          chapters={chapters}
          byVideo={byVideo}
          initial={resume}
          onPlace={(place) => onPlace(frontPart.id, place)}
          onOpenPart={openPart}
        />
      )}
    </div>
  );
}

/**
 * Watch an instructional from start to finish: a player beside the outline of
 * every volume and its chapters. Clicking a chapter plays from its start;
 * ⌘-clicking it opens it in a new part tab.
 */
function WatchPlayer({ videos, chapters, byVideo, initial, onPlace, onOpenPart }: {
  videos: Video[];
  chapters: VideoChapter[] | null;
  byVideo: Map<string, VideoChapter[]>;
  initial: Place;
  onPlace: (place: Place) => void;
  onOpenPart: (place: Place) => void;
}): ReactElement {
  const [videoId, setVideoId] = useState<string | null>(initial.videoId);
  const [start, setStart] = useState(initial.positionMs);
  const [position, setPosition] = useState(initial.positionMs);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // Which files are on this Mac and which are still only in iCloud.
  const [fileStates, setFileStates] = useState<Record<string, VideoFileState>>({});
  const player = useRef<HTMLVideoElement | null>(null);
  const activeRow = useRef<HTMLButtonElement | null>(null);
  const outline = useRef<HTMLDivElement | null>(null);

  // Stop the stream when the part closes or goes to the back.
  useEffect(() => () => { const element = player.current; if (element) { element.pause(); element.removeAttribute("src"); element.load(); } }, []);
  // Tell the tab where this part is, so it can name it and resume it here.
  useEffect(() => { onPlace({ videoId, positionMs: position }); }, [videoId, position]);
  const video = videos.find((item) => item.id === videoId) ?? null;
  const videoChapters = (videoId && byVideo.get(videoId)) || [];
  const current = currentChapterIndex(videoChapters, position);
  const duration = video?.durationMs ?? 0;
  const chapterCount = chapters?.length ?? 0;

  const seek = useCallback((target: Video, startMs: number) => {
    if (target.availability !== "available") return;
    const offset = Math.max(0, Math.min(startMs, (target.durationMs ?? Infinity) - END_MARGIN_MS));
    setError(false);
    setScrubbing(null);
    setPosition(offset);
    const element = player.current;
    // Within the part of this stream already loaded, move the playhead instead of restarting it.
    if (element && target.id === videoId && offset >= start) {
      const seconds = (offset - start) / 1000;
      for (let i = 0; i < element.buffered.length; i++) {
        if (seconds >= element.buffered.start(i) && seconds <= element.buffered.end(i) - 0.5) {
          element.currentTime = seconds;
          void element.play().catch(() => undefined);
          return;
        }
      }
    }
    if (target.id === videoId && offset === start && element) {
      element.currentTime = 0;
      void element.play().catch(() => undefined);
      return;
    }
    setLoading(true);
    setVideoId(target.id);
    setStart(offset);
  }, [videoId, start]);

  // Keep the playing chapter in view as playback moves through the outline.
  useEffect(() => {
    const row = activeRow.current;
    const box = outline.current;
    if (!row || !box) return;
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTo({ top: top - box.clientHeight / 3, behavior: "smooth" });
  }, [videoId, current]);

  const index = videos.findIndex((item) => item.id === videoId);
  const nextVideo = videos.slice(index + 1).find((item) => item.availability === "available");
  const fileState = videoId ? fileStates[videoId] : undefined;

  // Learn which volumes are still in iCloud, so the outline can say so.
  useEffect(() => {
    let live = true;
    void window.rolla.media.fileStates(videos.map((item) => item.id)).then((states) => { if (live) setFileStates((previous) => ({ ...previous, ...states })); }).catch(() => undefined);
    return () => { live = false; };
  }, [videos]);
  // The playing volume: ask iCloud for it if needed, and check back until it has arrived.
  useEffect(() => {
    if (!videoId || fileState === "local" || fileState === "missing") return;
    let live = true;
    const check = () => void window.rolla.media.fileStates([videoId], [videoId]).then((states) => { if (live) setFileStates((previous) => ({ ...previous, ...states })); }).catch(() => undefined);
    check();
    const timer = window.setInterval(check, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, [videoId, fileState]);
  // While one volume plays, fetch the next from iCloud so it is ready when this one ends.
  const nextId = nextVideo?.id;
  const nextState = nextId ? fileStates[nextId] : undefined;
  useEffect(() => {
    if (fileState === "local" && nextId && nextState === "cloud") void window.rolla.media.fileStates([nextId], [nextId]).catch(() => undefined);
  }, [fileState, nextId, nextState]);
  const previousVideo = [...videos.slice(0, Math.max(0, index))].reverse().find((item) => item.availability === "available");
  const step = (direction: 1 | -1) => {
    if (!video) return;
    if (direction === 1) {
      const next = videoChapters[current + 1];
      if (next) seek(video, next.startMs);
      else if (nextVideo) seek(nextVideo, 0);
    } else {
      // Back to the start of this chapter, or the previous one if it has only just begun.
      const here = videoChapters[current];
      if (here && position - here.startMs > 3000) seek(video, here.startMs);
      else if (current > 0) seek(video, videoChapters[current - 1].startMs);
      else if (position > 3000) seek(video, 0);
      else if (previousVideo) { const list = byVideo.get(previousVideo.id) ?? []; seek(previousVideo, list.length ? list[list.length - 1].startMs : 0); }
    }
  };
  const volumeLabel = (item: Video, number: number) => byVideo.get(item.id)?.[0]?.volumeLabel ?? `Video ${number}`;

  return (
      <div className="watch-body">
        <section className="watch-stage">
          <div className="watch-frame">
            {video && fileState === "cloud" ? (
              <div className="watch-empty watch-downloading">
                <CloudDownload size={22} />
                <strong>Downloading from iCloud</strong>
                <span>{video.title} is stored in iCloud, not on this Mac. It will play once macOS has downloaded it, which for a full volume can take a few minutes.</span>
              </div>
            ) : video && fileState === "missing" ? (
              <p className="watch-empty"><AlertTriangle size={18} /> The original file for {video.title} is unavailable.</p>
            ) : video && fileState === undefined ? null : video ? (
              <video
                ref={player}
                src={playbackUrl(video.id, start)}
                autoPlay
                controls={false}
                onClick={(event) => { const element = event.currentTarget; if (element.paused) void element.play().catch(() => undefined); else element.pause(); }}
                onWaiting={() => setLoading(true)}
                onPlaying={() => setLoading(false)}
                onCanPlay={() => setLoading(false)}
                onTimeUpdate={(event) => setPosition(start + event.currentTarget.currentTime * 1000)}
                onEnded={() => { if (nextVideo) seek(nextVideo, 0); }}
                onError={() => { setLoading(false); setError(true); }}
              />
            ) : (
              <p className="watch-empty"><AlertTriangle size={18} /> None of this instructional's video files are available.</p>
            )}
            {video && fileState !== "cloud" && fileState !== "missing" && loading && !error && <div className="watch-loading"><LoaderCircle className="spin" size={22} /></div>}
            {error && <p className="watch-empty"><AlertTriangle size={18} /> Playback failed. Check that the original file is available.</p>}
          </div>
          {video && (
            <div className="watch-controls">
              <div className="watch-now">
                <strong>{videoChapters[current]?.title ?? video.title}</strong>
                <span>{volumeLabel(video, index + 1)}{videoChapters[current] ? ` · ${video.title}` : ""}</span>
              </div>
              <div className="watch-timeline">
                <div className="watch-markers" aria-hidden="true">
                  {duration > 0 && videoChapters.map((chapter, i) => (
                    <span key={chapter.id} className={i === current ? "current" : ""} style={{ left: `${(chapter.startMs / duration) * 100}%` }} title={chapter.title} />
                  ))}
                </div>
                <input
                  type="range"
                  aria-label="Seek"
                  min={0}
                  max={Math.max(0, duration - END_MARGIN_MS)}
                  disabled={!duration}
                  value={scrubbing ?? Math.min(position, Math.max(0, duration - END_MARGIN_MS))}
                  onChange={(event) => setScrubbing(event.currentTarget.valueAsNumber)}
                  onPointerUp={(event) => seek(video, event.currentTarget.valueAsNumber)}
                  onKeyUp={(event) => { if (scrubbing !== null) seek(video, event.currentTarget.valueAsNumber); }}
                />
              </div>
              <div className="watch-buttons">
                <button onClick={() => step(-1)} title="Previous chapter"><ChevronLeft size={16} /></button>
                <button onClick={() => { const element = player.current; if (element) { if (element.paused) void element.play().catch(() => undefined); else element.pause(); } }} title="Play or pause"><Play size={15} /></button>
                <button onClick={() => step(1)} title="Next chapter"><ChevronRight size={16} /></button>
                <span className="watch-time">{clock(scrubbing ?? position)} / {duration ? clock(duration) : "—"}</span>
              </div>
            </div>
          )}
        </section>
        <aside className="watch-outline" ref={outline} aria-label="Outline">
          {chapters === null && <p className="watch-note"><LoaderCircle className="spin" size={14} /> Loading outline…</p>}
          {chapters !== null && !chapterCount && <p className="watch-note">No chapter list for this instructional yet, so the outline shows its videos.</p>}
          <ol>
            {videos.map((item, i) => {
              const list = byVideo.get(item.id) ?? [];
              const playing = item.id === videoId;
              const unavailable = item.availability !== "available";
              return (
                <li key={item.id} className={`watch-volume${playing ? " playing" : ""}${unavailable ? " unavailable" : ""}`}>
                  <button
                    className={`watch-volume-title${playing && current < 0 ? " active" : ""}`}
                    ref={playing && current < 0 ? activeRow : undefined}
                    disabled={unavailable}
                    onClick={(event) => (wantsNewPart(event.nativeEvent) ? onOpenPart({ videoId: item.id, positionMs: 0 }) : seek(item, 0))}
                    onAuxClick={(event) => { if (event.button === 1) onOpenPart({ videoId: item.id, positionMs: 0 }); }}
                    title={unavailable ? "The original file is unavailable" : fileStates[item.id] === "cloud" ? `${item.title} is in iCloud and downloads when played` : `Play ${item.title} (⌘-click to open it in a new part)`}
                  >
                    <ListVideo size={14} />
                    <span>
                      <strong>{volumeLabel(item, i + 1)}</strong>
                      <small>{item.title}</small>
                    </span>
                    <time>
                      {fileStates[item.id] === "cloud" && <Cloud size={12} aria-label="In iCloud" />}
                      {item.durationMs ? clock(item.durationMs) : ""}
                    </time>
                  </button>
                  {list.length > 0 && (
                    <ol className="watch-chapters">
                      {list.map((chapter, c) => {
                        const active = playing && c === current;
                        return (
                          <li key={chapter.id} className="watch-chapter">
                            <button
                              className={active ? "active" : ""}
                              ref={active ? activeRow : undefined}
                              disabled={unavailable}
                              onClick={(event) => (wantsNewPart(event.nativeEvent) ? onOpenPart({ videoId: item.id, positionMs: chapter.startMs }) : seek(item, chapter.startMs))}
                              onAuxClick={(event) => { if (event.button === 1) onOpenPart({ videoId: item.id, positionMs: chapter.startMs }); }}
                              aria-current={active ? "true" : undefined}
                            >
                              <time>{clock(chapter.startMs)}</time>
                              <span>{chapter.title}</span>
                            </button>
                            {!unavailable && (
                              <button className="watch-chapter-new" aria-label={`Open ${chapter.title} in a new part`} title="Open in a new part" onClick={() => onOpenPart({ videoId: item.id, positionMs: chapter.startMs })}>
                                <SquarePlus size={14} />
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </li>
              );
            })}
          </ol>
        </aside>
      </div>
  );
}
