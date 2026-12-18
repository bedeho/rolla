import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Cloud, CloudDownload, ListVideo, LoaderCircle, Play, X } from "lucide-react";
import type { Instructional, Video, VideoChapter, VideoFileState } from "../../shared/types";
import { playbackUrl } from "../../shared/media-url";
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

/**
 * Watch an instructional from start to finish: a player beside the outline of
 * every volume and its chapters. Clicking a chapter plays from its start.
 */
export function WatchView({ instructional, videos, onClose }: { instructional: Instructional; videos: Video[]; onClose: () => void }): ReactElement {
  const [chapters, setChapters] = useState<VideoChapter[] | null>(null);
  const [videoId, setVideoId] = useState<string | null>(() => videos.find((video) => video.availability === "available")?.id ?? null);
  const [start, setStart] = useState(0);
  const [position, setPosition] = useState(0);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // Which files are on this Mac and which are still only in iCloud.
  const [fileStates, setFileStates] = useState<Record<string, VideoFileState>>({});
  const player = useRef<HTMLVideoElement | null>(null);
  const activeRow = useRef<HTMLButtonElement | null>(null);
  const outline = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    void window.rolla.chapters.forInstructional(instructional.id).then((rows) => { if (live) setChapters(rows); }).catch(() => { if (live) setChapters([]); });
    return () => { live = false; };
  }, [instructional.id]);
  // Stop the stream when the view closes.
  useEffect(() => () => { const element = player.current; if (element) { element.pause(); element.removeAttribute("src"); element.load(); } }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const byVideo = useMemo(() => {
    const map = new Map<string, VideoChapter[]>();
    for (const chapter of chapters ?? []) map.set(chapter.videoId, [...(map.get(chapter.videoId) ?? []), chapter]);
    for (const list of map.values()) list.sort((a, b) => a.startMs - b.startMs);
    return map;
  }, [chapters]);
  const video = videos.find((item) => item.id === videoId) ?? null;
  const videoChapters = (videoId && byVideo.get(videoId)) || [];
  const current = currentChapterIndex(videoChapters, position);
  const duration = video?.durationMs ?? 0;
  const source = byVideo.values().next().value?.[0]?.sourceUrl ?? null;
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
    <div className="watch-view" role="dialog" aria-modal="true" aria-label={`Watch ${instructional.title}`}>
      <header className="watch-header">
        <button className="watch-close" onClick={onClose} aria-label="Close watch mode" title="Close (Esc)"><X size={18} /></button>
        <div>
          <h2>{instructional.title}</h2>
          <span>
            {videos.length} video{videos.length === 1 ? "" : "s"}
            {chapters !== null && (chapterCount ? ` · ${chapterCount} chapters` : " · no chapter list")}
            {source && <span title={source}> · chapters from BJJ Fanatics</span>}
          </span>
        </div>
      </header>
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
                    onClick={() => seek(item, 0)}
                    title={unavailable ? "The original file is unavailable" : fileStates[item.id] === "cloud" ? `${item.title} is in iCloud and downloads when played` : `Play ${item.title}`}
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
                          <li key={chapter.id}>
                            <button className={active ? "active" : ""} ref={active ? activeRow : undefined} disabled={unavailable} onClick={() => seek(item, chapter.startMs)} aria-current={active ? "true" : undefined}>
                              <time>{clock(chapter.startMs)}</time>
                              <span>{chapter.title}</span>
                            </button>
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
    </div>
  );
}
