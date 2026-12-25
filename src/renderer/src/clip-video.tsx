import { type KeyboardEvent, type ReactElement, type Ref, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { LoaderCircle, Maximize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import type { Citation, VideoFileState } from "../../shared/types";
import { playbackUrl } from "../../shared/media-url";
import { reachedTopicEnd, topicAt } from "../../shared/topic";
import { notifyError, useDelayedFlag, useResource } from "./feedback";
import { ErrorNotice, LoadingRegion, Skeleton } from "./feedback-ui";
import { useSetting } from "./player-preferences";
import { PlayFlash } from "./play-flash";
import { TimelineTip } from "./timeline-preview";
import { useTimelinePreview } from "./use-timeline-preview";
import { TopicEnd } from "./topic-end";
import { time } from "./ui-helpers";
import { recordWatched } from "./watch-progress";
import { ClipSourceContext } from "./watch-opener";

/** What the window around a clip can do with it. */
export type ClipControl = {
  /** Pauses it, and says where in the whole video it is. */
  leave: () => number;
};

/** The clip starts a little before the moment it shows. */
const LEAD_IN_MS = 3_000;
const END_MARGIN_MS = 250;
const FILE_CHECK_MS = 3_000;
/** The clip that is playing: starting another one pauses it, so two never talk at once. */
let playing: HTMLVideoElement | null = null;

/**
 * A chart's clip: the whole video, from just before the moment. It pauses once where the moment's
 * topic (its chapter) ends, and otherwise plays for as long as it is left to. The timeline shows the
 * topic, or the whole video when it has no chapters.
 */
export function ClipVideo({ citation, control }: { citation: Citation; control: Ref<ClipControl> }): ReactElement {
  const { videoId, startMs: momentMs } = citation;
  const opensAt = Math.max(0, Math.round(momentMs - LEAD_IN_MS));
  const source = useContext(ClipSourceContext)(videoId);
  const instructionalId = source?.instructionalId;
  const durationMs = source?.durationMs ?? null;
  // Without its chapters a clip still plays; it only has no topic to pause at.
  const outline = useResource(() => window.rolla.chapters.forInstructional(instructionalId!), [instructionalId], { enabled: instructionalId !== undefined });
  const chapters = useMemo(() => (outline.data ?? []).filter((chapter) => chapter.videoId === videoId).sort((a, b) => a.startMs - b.startMs), [outline.data, videoId]);
  const topic = useMemo(() => topicAt(chapters, momentMs, durationMs), [chapters, momentMs, durationMs]);

  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [file, setFile] = useState<VideoFileState | null>(null);
  // Where the stream starts in the video. A place outside what has loaded starts a new stream there.
  const [start, setStart] = useState(opensAt);
  const [position, setPosition] = useState(opensAt);
  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [topicOver, setTopicOver] = useState(false);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const hoverPicture = useTimelinePreview(videoId, durationMs, hover);
  const [playFlash, setPlayFlash] = useState<{ action: "play" | "pause"; key: number } | null>(null);
  const [muted, setMuted] = useSetting("muted", false);
  const [volume] = useSetting("volume", 1);
  const reached = useRef(opensAt);
  const holdPaused = useRef(false);
  const stretch = useRef<{ from: number; to: number } | null>(null);
  const buffering = useDelayedFlag(ready && waiting && !failed, 250);

  const endStretch = () => {
    const done = stretch.current;
    stretch.current = null;
    if (done) recordWatched(videoId, done.from, done.to);
  };
  // The file may be in the cloud: ask for it, and look again until it is here.
  useEffect(() => {
    if (file === "local" || file === "missing") return;
    let live = true;
    const check = () => window.rolla.media.fileStates([videoId], [videoId])
      .then((states) => { if (live) setFile(states[videoId] ?? "missing"); })
      .catch((error: unknown) => console.warn("Checking the clip’s video file failed", error));
    void check();
    const timer = window.setInterval(() => void check(), FILE_CHECK_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [videoId, file]);
  // Closing the clip ends its stream.
  const finish = useRef(endStretch);
  finish.current = endStretch;
  useEffect(() => {
    const element = player.current;
    return () => {
      finish.current();
      if (!element) return;
      if (playing === element) playing = null;
      element.pause();
      element.removeAttribute("src");
      element.load();
    };
  }, [file]);
  useEffect(() => {
    if (player.current) { player.current.muted = muted; player.current.volume = volume; }
  }, [muted, volume, file]);
  useImperativeHandle(control, () => ({ leave: () => { player.current?.pause(); return reached.current; } }), []);

  // play() is cut short whenever a pause or a new stream comes first, which is expected.
  // Playing now overrules a seek made while paused whose stream is still loading.
  const play = () => { holdPaused.current = false; void player.current?.play().catch(() => undefined); };
  const toggle = () => {
    const element = player.current;
    if (!element) return;
    setPlayFlash({ action: element.paused ? "play" : "pause", key: Date.now() });
    if (element.paused) play(); else element.pause();
  };
  const seek = (toMs: number) => {
    const at = Math.round(Math.max(0, Math.min(toMs, durationMs ? durationMs - END_MARGIN_MS : toMs)));
    const element = player.current;
    setTopicOver(false);
    setPosition(at);
    reached.current = at;
    if (!element) return;
    const seconds = (at - start) / 1000;
    for (let i = 0; i < element.buffered.length; i++) {
      if (seconds >= element.buffered.start(i) && seconds <= element.buffered.end(i) - 0.05) { element.currentTime = seconds; return; }
    }
    endStretch();
    if (at === start) { element.currentTime = 0; return; }
    holdPaused.current = element.paused;
    setWaiting(true);
    setStart(at);
  };
  const retry = () => {
    setFailed(false);
    setWaiting(true);
    if (start === Math.round(position)) player.current?.load(); else setStart(Math.round(position));
  };
  const toggleFullScreen = () => {
    const change = document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen();
    change?.catch((error: unknown) => notifyError("Couldn’t change full screen", error));
  };

  // The timeline's stretch: the moment's topic while in it (with the lead-in), then whichever is playing.
  const shownMs = scrubbing ?? position;
  const inTopic = topic !== null && position >= Math.min(topic.startMs, opensAt) && (topicOver || topic.endMs === null || position < topic.endMs);
  const here = inTopic ? topic : topicAt(chapters, position, durationMs);
  const fromMs = here ? Math.min(here.startMs, position) : 0;
  const toMs = here?.endMs ?? durationMs;
  const share = toMs && toMs > fromMs ? Math.max(0, Math.min(1, (shownMs - fromMs) / (toMs - fromMs))) : 0;
  const msAt = (clientX: number) => {
    const line = track.current?.getBoundingClientRect();
    return line?.width && toMs ? fromMs + Math.max(0, Math.min(1, (clientX - line.left) / line.width)) * (toMs - fromMs) : position;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") seek(position + (event.key === "ArrowLeft" ? -5_000 : 5_000));
    else if (event.key === " " && !(event.target instanceof HTMLButtonElement)) toggle();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  if (file === "missing") return <p className="fade-in">That local video is no longer available.</p>;
  return (
    <div ref={box} className={`clip-video${paused || topicOver || scrubbing !== null ? " controls-shown" : ""}`} tabIndex={-1} onKeyDown={onKeyDown}>
      {!ready && !failed && (
        <LoadingRegion label="Loading the clip" className="clip-loading">
          <Skeleton className="clip-loading-block" width="100%" height="100%" radius={0} />
          <span className="clip-loading-text"><LoaderCircle className="spin" /> {file === "cloud" ? "Downloading the video from cloud storage…" : "Loading clip…"}</span>
        </LoadingRegion>
      )}
      {file === "local" && (
        <video
          ref={player}
          className={ready ? "ready" : undefined}
          src={playbackUrl(videoId, start)}
          autoPlay
          preload="auto"
          onClick={toggle}
          onDoubleClick={toggleFullScreen}
          onLoadedData={(event) => {
            setReady(true);
            setWaiting(false);
            if (holdPaused.current) { holdPaused.current = false; event.currentTarget.pause(); }
          }}
          onPlay={(event) => {
            if (playing !== event.currentTarget) playing?.pause();
            playing = event.currentTarget;
            setPaused(false);
            setTopicOver(false);
          }}
          onPause={() => { setPaused(true); endStretch(); }}
          onSeeking={endStretch}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onCanPlay={() => setWaiting(false)}
          onError={() => { setWaiting(false); setFailed(true); }}
          onTimeUpdate={(event) => {
            const element = event.currentTarget;
            const at = Math.round(start + element.currentTime * 1000);
            const before = reached.current;
            reached.current = at;
            setPosition(at);
            if (element.paused || element.seeking) return;
            if (stretch.current) stretch.current.to = at; else stretch.current = { from: at, to: at };
            if (stretch.current.to - stretch.current.from >= 10_000) { endStretch(); stretch.current = { from: at, to: at }; }
            if (reachedTopicEnd(topic, before, at)) { element.pause(); setTopicOver(true); }
          }}
        />
      )}
      {buffering && <div className="watch-loading"><LoaderCircle className="spin" size={26} /></div>}
      {failed && <ErrorNotice compact title="Couldn’t play this clip" onRetry={retry} />}
      {topicOver && topic && <TopicEnd topic={topic} onContinue={toggle} />}
      {playFlash && <PlayFlash key={playFlash.key} action={playFlash.action} onDone={() => setPlayFlash(null)} />}
      {ready && !failed && (
        <div className="player-controls">
          <div
            ref={track}
            className={`player-timeline${scrubbing !== null ? " scrubbing" : ""}`}
            role="slider"
            tabIndex={0}
            aria-label={here ? `Seek in ${here.title}` : "Seek"}
            aria-valuemin={Math.round(fromMs / 1000)}
            aria-valuemax={Math.round((toMs ?? position) / 1000)}
            aria-valuenow={Math.round(shownMs / 1000)}
            aria-valuetext={time(shownMs)}
            aria-disabled={!toMs}
            onPointerDown={(event) => {
              if (event.button !== 0 || !toMs) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setScrubbing(msAt(event.clientX));
            }}
            onPointerMove={(event) => {
              if (toMs) setHover(msAt(event.clientX));
              if (scrubbing !== null) setScrubbing(msAt(event.clientX));
            }}
            onPointerLeave={() => setHover(null)}
            onPointerUp={(event) => { if (scrubbing !== null) { setScrubbing(null); seek(msAt(event.clientX)); } }}
            onPointerCancel={() => setScrubbing(null)}
          >
            <div className="player-track"><div className="player-played" style={{ width: `${share * 100}%` }} /></div>
            <div className="player-thumb" style={{ left: `${share * 100}%` }} />
            {hover !== null && toMs && <TimelineTip picture={hoverPicture} at={(hover - fromMs) / Math.max(1, toMs - fromMs)} time={time(hover)} />}
          </div>
          <div className="player-buttons">
            <button type="button" className="player-play" onClick={toggle} title={paused ? "Play" : "Pause"} aria-label={paused ? "Play" : "Pause"}>
              {paused ? <Play size={17} fill="currentColor" /> : <Pause size={17} fill="currentColor" />}
            </button>
            <button type="button" onClick={() => setMuted(!muted)} title={muted ? "Unmute" : "Mute"} aria-label={muted ? "Unmute" : "Mute"}>{muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
            <span className="clip-time">{time(shownMs)}{toMs ? <span> / {time(toMs)}</span> : null}</span>
            {here && <span className="clip-topic" title={here.title}>{here.title}</span>}
            <span className="player-spacer" />
            <button type="button" onClick={toggleFullScreen} title="Full screen" aria-label="Full screen"><Maximize size={16} /></button>
          </div>
        </div>
      )}
    </div>
  );
}
