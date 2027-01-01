import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { LoaderCircle, Maximize2, Minimize2, MonitorPlay, Play, X } from "lucide-react";
import type { Citation, CitationCue } from "../../shared/types";
import { stillAnnotationSvg } from "../../shared/still-annotations";
import { type ClipControl, ClipVideo } from "./clip-video";
import { PlayFlash } from "./play-flash";
import { time } from "./ui-helpers";
import { useResource } from "./feedback";
import { ClipHomeContext, ClipSourceContext, WatchOpenerContext } from "./watch-opener";
import { ErrorNotice, LoadingRegion, Skeleton } from "./feedback-ui";
// The loading and transition rules for clips live with the Watch page's.
import "./watch-view.css";

export type FloatingPlayer = {
  id: string;
  citation: Citation;
  x: number;
  y: number;
  width?: number;
  height?: number;
  maximized: boolean;
  /** The diagram state the clip was opened from, named under the video. */
  origin?: string;
  /** That state's id in the drawing. Two states can teach from the same clip; only this one is lit. */
  stateId?: string;
};
/** The line from a player to the state it was opened from; `end` is where it meets the state. */
export type PlayerConnector = { id: string; path: string; end: { x: number; y: number } };

/** The part of the video a clip covers, as "5:40–6:05"; a single moment has only its own time. */
const clipRange = ({ startMs, endMs }: Citation) => time(startMs) === time(endMs) ? time(startMs) : `${time(startMs)}–${time(endMs)}`;

/** A clip's title and, under it, where it is from: the instructional and the part of the video. */
function ClipHeading({ citation, fallback }: { citation: Citation; fallback: string }): ReactElement {
  const source = useContext(ClipSourceContext)(citation.videoId);
  return (
    <span className="clip-heading">
      <strong>{citation.label ?? fallback}</strong>
      <span title={source ? `${source.instructional} · ${source.video}` : undefined}>
        {source ? `${source.instructional} · ` : ""}
        {clipRange(citation)}
      </span>
    </span>
  );
}

/** Where a clip's video is in the whole video: the clip starts a little before its citation. */
const clipStartMs = (citation: Citation) => Math.max(0, citation.startMs - 3000);

/** The header button that leaves the clip for the whole video, carrying on from where the clip is. */
function WatchFullButton({
  citation,
  leave,
  compact,
}: {
  citation: Citation;
  /** Pauses the clip, and says where in the whole video it is. */
  leave: () => number;
  compact?: boolean;
}): ReactElement | null {
  const opener = useContext(WatchOpenerContext);
  if (!opener?.canOpen(citation.videoId)) return null;
  const open = () => opener.open(citation.videoId, leave());
  return (
    <button
      type="button"
      className="watch-full-video"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={open}
      aria-label="Watch the full video from here"
      title="Watch the full video from here. The chat stays as it is."
    >
      <MonitorPlay size={14} />
      <span>{compact ? "Full video" : "Watch the full video"}</span>
    </button>
  );
}

const snippetCache = new Map<string, Promise<string | null>>();
/**
 * The clip around a citation, cut once and shared by every chip and player that shows it. Null
 * when the source video is gone. A failed cut is forgotten, so trying again cuts it afresh.
 */
const cachedSnippet = (citation: Citation): Promise<string | null> => {
  const start = clipStartMs(citation);
  const end = citation.endMs + 3000;
  const key = `${citation.videoId}:${start}:${end}`;
  if (!snippetCache.has(key)) {
    const request = window.rolla.media
      .snippet(citation.videoId, start, end)
      .then((url) => {
        if (url) {
          const preload = document.createElement("video");
          preload.preload = "auto";
          preload.src = url;
          preload.load();
        }
        return url;
      });
    request.catch(() => {
      if (snippetCache.get(key) === request) snippetCache.delete(key);
    });
    snippetCache.set(key, request);
  }
  return snippetCache.get(key)!;
};
/** Cut a clip ahead of time so it opens at once. A failure is shown when the clip is opened. */
const prepareSnippet = (citation: Citation) => {
  cachedSnippet(citation).catch(() => undefined);
};

/** Where a clip will play while it is cut: a placeholder of its shape, and what is happening. */
function ClipLoading(): ReactElement {
  return (
    <LoadingRegion label="Preparing clip" className="clip-loading">
      <Skeleton className="clip-loading-block" width="100%" height="100%" radius={0} />
      <span className="clip-loading-text">
        <LoaderCircle className="spin" /> Preparing clip…
      </span>
    </LoadingRegion>
  );
}

export function FloatingVideoPlayers({
  players,
  onClose,
  onUpdate,
  onFocus,
}: {
  players: FloatingPlayer[];
  onClose: (id: string) => void;
  onUpdate: (
    id: string,
    patch: Partial<
      Pick<FloatingPlayer, "x" | "y" | "width" | "height" | "maximized">
    >,
  ) => void;
  onFocus: (id: string) => void;
}): ReactElement | null {
  if (!players.length) return null;
  return (
    <div
      className="floating-player-layer"
      aria-label="Open diagram video players"
    >
      {players.map((player, index) => (
        <FloatingVideoPlayer
          key={player.id}
          player={player}
          layer={index}
          onClose={onClose}
          onUpdate={onUpdate}
          onFocus={onFocus}
        />
      ))}
    </div>
  );
}

type ResizeCorner = "nw" | "ne" | "sw" | "se";

function FloatingVideoPlayer({
  player: item,
  layer,
  onClose,
  onUpdate,
  onFocus,
}: {
  player: FloatingPlayer;
  layer: number;
  onClose: (id: string) => void;
  onUpdate: (
    id: string,
    patch: Partial<
      Pick<FloatingPlayer, "x" | "y" | "width" | "height" | "maximized">
    >,
  ) => void;
  onFocus: (id: string) => void;
}): ReactElement {
  // A new player rises into place; a closing one shrinks away before it is removed.
  const [entering, setEntering] = useState(true);
  const [closing, setClosing] = useState(false);
  const clip = useRef<ClipControl>(null);
  useEffect(() => {
    // Only while new: players are moved in the page when brought to the front, and a lasting
    // animation would replay on every move.
    const timer = window.setTimeout(() => setEntering(false), 260);
    return () => window.clearTimeout(timer);
  }, []);
  const close = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(() => onClose(item.id), 160);
  };
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const resize = useRef<{
    corner: ResizeCorner;
    x: number;
    y: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);
  const startDrag = (event: React.PointerEvent<HTMLElement>) => {
    onFocus(item.id);
    if (item.maximized || event.button !== 0) return;
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: item.x,
      top: item.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    onUpdate(item.id, {
      x: Math.max(0, drag.current.left + event.clientX - drag.current.x),
      y: Math.max(0, drag.current.top + event.clientY - drag.current.y),
    });
  };
  const stopDrag = (event: React.PointerEvent<HTMLElement>) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const startResize = (
    corner: ResizeCorner,
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (item.maximized || event.button !== 0) return;
    const box = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!box) return;
    event.preventDefault();
    event.stopPropagation();
    onFocus(item.id);
    resize.current = {
      corner,
      x: event.clientX,
      y: event.clientY,
      left: box.left,
      top: box.top,
      right: box.right,
      bottom: box.bottom,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = resize.current;
    if (!active) return;
    const minWidth = 340;
    const minHeight = 250;
    const margin = 8;
    let left = active.corner.includes("w")
      ? active.left + event.clientX - active.x
      : active.left;
    let right = active.corner.includes("e")
      ? active.right + event.clientX - active.x
      : active.right;
    let top = active.corner.includes("n")
      ? active.top + event.clientY - active.y
      : active.top;
    let bottom = active.corner.includes("s")
      ? active.bottom + event.clientY - active.y
      : active.bottom;
    if (right - left < minWidth) {
      if (active.corner.includes("w")) left = right - minWidth;
      else right = left + minWidth;
    }
    if (bottom - top < minHeight) {
      if (active.corner.includes("n")) top = bottom - minHeight;
      else bottom = top + minHeight;
    }
    if (left < margin) {
      left = margin;
      if (!active.corner.includes("w"))
        right = Math.max(right, left + minWidth);
    }
    if (top < margin) {
      top = margin;
      if (!active.corner.includes("n"))
        bottom = Math.max(bottom, top + minHeight);
    }
    if (right > window.innerWidth - margin) {
      right = window.innerWidth - margin;
      if (!active.corner.includes("e")) left = Math.min(left, right - minWidth);
    }
    if (bottom > window.innerHeight - margin) {
      bottom = window.innerHeight - margin;
      if (!active.corner.includes("s")) top = Math.min(top, bottom - minHeight);
    }
    onUpdate(item.id, {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    });
  };
  const stopResize = (event: React.PointerEvent<HTMLDivElement>) => {
    resize.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const playerStyle: CSSProperties = item.maximized
    ? { zIndex: 1200 + layer }
    : {
        left: item.x,
        top: item.y,
        width: item.width,
        height: item.height,
        zIndex: 1200 + layer,
      };
  return (
    <section
      data-floating-player-id={item.id}
      className={`floating-video-player${item.maximized ? " maximized" : ""}${entering ? " entering" : ""}${closing ? " closing" : ""}`}
      style={playerStyle}
      onPointerDown={() => onFocus(item.id)}
      role="dialog"
      aria-label={`Video clip: ${item.citation.label ?? time(item.citation.startMs)}. Drag a highlighted corner to resize.`}
    >
      <header
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
      >
        <ClipHeading citation={item.citation} fallback="Diagram clip" />
        <div>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onUpdate(item.id, { maximized: !item.maximized })}
            aria-label={
              item.maximized ? "Restore player size" : "Maximize player"
            }
            title={item.maximized ? "Restore" : "Maximize"}
          >
            {item.maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={close}
            aria-label="Close player"
            title="Close"
          >
            <X size={16} />
          </button>
        </div>
      </header>
      <div className="floating-video-frame">
        <ClipVideo key={`${item.citation.videoId}:${item.citation.startMs}`} citation={item.citation} control={clip} />
      </div>
      <footer>
        {item.origin ? (
          <span className="floating-video-origin">
            <i aria-hidden="true" /> From the state <b>{item.origin}</b>
          </span>
        ) : (
          <span />
        )}
        <WatchFullButton citation={item.citation} leave={() => clip.current?.leave() ?? clipStartMs(item.citation)} compact />
      </footer>
      {!item.maximized &&
        (["nw", "ne", "sw", "se"] as const).map((corner) => (
          <div
            key={corner}
            className={`floating-resize-handle ${corner}`}
            title={`Drag to resize from the ${corner === "nw" ? "top-left" : corner === "ne" ? "top-right" : corner === "sw" ? "bottom-left" : "bottom-right"} corner`}
            onPointerDown={(event) => startResize(corner, event)}
            onPointerMove={moveResize}
            onPointerUp={stopResize}
            onPointerCancel={stopResize}
          />
        ))}
    </section>
  );
}

export function CitationChip({
  citation,
  quoted = false,
  onOpen,
}: {
  citation: Citation;
  /** Show what was said in the clip too, as a quiz does for the answer it bears out. */
  quoted?: boolean;
  onOpen: (citation: Citation) => void;
}): ReactElement {
  const [frameUrl, setFrameUrl] = useState<string | null | undefined>(
    undefined,
  );
  useEffect(() => {
    let current = true;
    prepareSnippet(citation);
    void window.rolla.media
      .frame(citation.videoId, citation.startMs)
      .then((url) => {
        if (current) setFrameUrl(url);
      })
      .catch(() => {
        if (current) setFrameUrl(null);
      });
    return () => {
      current = false;
    };
  }, [citation]);
  const isStill = citation.kind === "visual";
  const source = useContext(ClipSourceContext)(citation.videoId);
  const home = useContext(ClipHomeContext);
  const from = [source && source.instructionalId !== home ? source.instructional : null, source?.video, isStill ? `Still at ${time(citation.startMs)}` : null].filter(Boolean).join(" · ");
  const title = citation.label ?? (isStill ? "Still from the demonstration" : "Watch the clip");
  const excerpt = quoted && !isStill ? citation.excerpt?.trim() : undefined;
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  // The marks use fractions of the frame, so they line up with this smaller
  // preview once its pixel size is known.
  const annotationSvg = useMemo(
    () =>
      isStill && citation.annotations?.length && frameSize
        ? stillAnnotationSvg(citation.annotations, frameSize.width, frameSize.height, "cover")
        : "",
    [isStill, citation.annotations, frameSize],
  );
  // Spans throughout: an answer puts the card inside a paragraph.
  return (
    <button
      className="clip-card"
      data-kind={citation.kind}
      aria-busy={frameUrl === undefined || undefined}
      type="button"
      onClick={() => onOpen(citation)}
      title={`${title} · ${time(citation.startMs)}`}
      aria-label={`Play clip: ${title}`}
    >
      <span className={`clip-card-frame${frameSize ? " loaded" : ""}`}>
        {frameUrl ? (
          <>
            {/* Gray until the frame has loaded, then the frame fades in over it. */}
            {!frameSize && <Skeleton className="clip-card-skeleton" width="100%" height="100%" radius={0} />}
            <img
              src={frameUrl}
              alt={`Video frame: ${title}`}
              onLoad={(event) =>
                setFrameSize({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              onError={() => setFrameUrl(null)}
            />
            {annotationSvg && (
              <span
                className="clip-card-annotations"
                dangerouslySetInnerHTML={{ __html: annotationSvg }}
              />
            )}
          </>
        ) : frameUrl === undefined ? (
          <>
            <Skeleton className="clip-card-skeleton" width="100%" height="100%" radius={0} />
            <span className="visually-hidden">Preparing video preview…</span>
          </>
        ) : (
          <span className="clip-card-unavailable fade-in">No preview</span>
        )}
        <span className="clip-card-play" aria-hidden="true">
          <Play size={isStill ? 13 : 12} />
        </span>
        {!isStill && <time>{time(citation.startMs)}</time>}
      </span>
      <span className="clip-card-text">
        <span className="clip-card-title">{title}</span>
        {excerpt && <span className="clip-card-excerpt">“{excerpt}”</span>}
        {from && <span className="clip-card-meta">{from}</span>}
      </span>
    </button>
  );
}

/** How soon after a click or a key the browser plays or pauses a video in answer to it. */
const PRESS_MS = 400;

export function VideoPlayerOverlay({
  citation,
  onClose,
}: {
  citation: Citation | null;
  onClose: () => void;
}): ReactElement | null {
  const [visibleCitation, setVisibleCitation] = useState<Citation | null>(
    citation,
  );
  const [closing, setClosing] = useState(false);
  const clip = useResource(() => cachedSnippet(visibleCitation!), [visibleCitation], { enabled: visibleCitation !== null });
  const url = clip.data ?? null;
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const [cues, setCues] = useState<CitationCue[]>([]);
  const [playbackMs, setPlaybackMs] = useState(0);
  const player = useRef<HTMLVideoElement>(null);
  // The browser's own controls play and pause this one, so a press is known only by what comes right after it.
  const [playFlash, setPlayFlash] = useState<{ action: "play" | "pause"; key: number } | null>(null);
  const pressedAt = useRef(-Infinity);
  const noticePress = () => { pressedAt.current = performance.now(); };
  const flashIfPressed = (action: "play" | "pause") => {
    if (performance.now() - pressedAt.current > PRESS_MS) return;
    pressedAt.current = -Infinity;
    setPlayFlash({ action, key: Date.now() });
  };
  useEffect(() => {
    setPlayFlash(null);
  }, [visibleCitation]);
  useEffect(() => {
    if (citation) {
      setVisibleCitation(citation);
      setClosing(false);
      return;
    }
    if (!visibleCitation) return;
    setClosing(true);
    const timer = window.setTimeout(() => setVisibleCitation(null), 180);
    return () => clearTimeout(timer);
  }, [citation, visibleCitation]);
  useEffect(() => {
    if (!visibleCitation) return;
    let current = true;
    const clipStart = clipStartMs(visibleCitation);
    const clipEnd = visibleCitation.endMs + 3000;
    setCues([]);
    setPlaybackMs(clipStart);
    window.rolla.media
      .citationCues(visibleCitation.videoId, clipStart, clipEnd)
      .then((next) => {
        if (current) setCues(next);
      })
      // Without the transcript lines, the panel under the clip shows the cited excerpt instead.
      .catch((error: unknown) => console.warn("Loading the clip’s transcript failed", error));
    return () => {
      current = false;
    };
  }, [visibleCitation]);
  useEffect(() => {
    if (!visibleCitation) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [visibleCitation, onClose]);
  if (!visibleCitation) return null;
  const clipStart = clipStartMs(visibleCitation);
  const activeCue =
    cues.find((cue) => playbackMs >= cue.startMs && playbackMs <= cue.endMs) ??
    cues.reduce<CitationCue | undefined>(
      (closest, cue) =>
        !closest ||
        Math.abs(cue.startMs - playbackMs) <
          Math.abs(closest.startMs - playbackMs)
          ? cue
          : closest,
      undefined,
    );
  const inEvidence =
    playbackMs >= visibleCitation.startMs &&
    playbackMs <= visibleCitation.endMs;
  const cueHeading = inEvidence
    ? (visibleCitation.label ?? "Focus moment")
    : playbackMs < visibleCitation.startMs
      ? "Lead-in"
      : "Follow-through";
  return (
    <div
      className={`player-backdrop${closing ? " closing" : ""}`}
      role="presentation"
      onMouseDown={onClose}
    >
      <section
        className="player-overlay"
        role="dialog"
        aria-modal="true"
        aria-label={`Clip at ${time(visibleCitation.startMs)}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <ClipHeading citation={visibleCitation} fallback="Video clip" />
          <div className="player-overlay-actions">
            <WatchFullButton
              citation={visibleCitation}
              leave={() => {
                player.current?.pause();
                return clipStart + (player.current?.currentTime ?? 0) * 1000;
              }}
            />
            <button type="button" aria-label="Close player" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="player-frame">
          {clip.loading && <ClipLoading />}
          {!clip.loading && Boolean(clip.error) && (
            <ErrorNotice compact title="Couldn’t prepare this clip" error={clip.error} onRetry={() => void clip.reload()} />
          )}
          {url && (
            <video
              ref={player}
              className={readyUrl === url ? "ready" : undefined}
              src={url}
              controls
              controlsList="nodownload noremoteplayback"
              autoPlay
              preload="auto"
              onPointerUp={noticePress}
              onKeyDown={noticePress}
              onPlay={() => flashIfPressed("play")}
              onPause={(event) => { if (!event.currentTarget.ended) flashIfPressed("pause"); }}
              onLoadedData={() => setReadyUrl(url)}
              onCanPlay={() => {
                setReadyUrl(url);
                void player.current?.play().catch(() => undefined);
              }}
              onError={() => clip.setData(null)}
              onTimeUpdate={(event) =>
                setPlaybackMs(
                  clipStart + event.currentTarget.currentTime * 1000,
                )
              }
            />
          )}
          {playFlash && <PlayFlash key={playFlash.key} action={playFlash.action} onDone={() => setPlayFlash(null)} />}
          {!clip.loading && !clip.error && !url && (
            <p className="fade-in">That local video is no longer available.</p>
          )}
        </div>
        <div className="citation-cue" aria-live="polite">
          <span>{cueHeading}</span>
          <p>{activeCue?.text ?? visibleCitation.excerpt}</p>
        </div>
      </section>
    </div>
  );
}
