// The choice of source under "Add instructional", and adding from YouTube: the dialog that looks a
// link up. The downloads themselves show in the Processing drawer (activity.tsx).
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { CircleCheck, Download, FolderOpen, Link2, ListVideo, LoaderCircle, ShoppingBag, SquarePlay, Upload, X } from "lucide-react";
import { MIN_CHAPTERED_MS } from "../../shared/chapter-maker";
import { resolveYouTubeLink, type YouTubeFailure, type YouTubePreview, type YouTubeSource } from "../../shared/youtube";
import { AutoChaptersBox } from "./auto-chapters-box";
import { errorText, useDelayedFlag, usePresence, type PresenceState } from "./feedback";
import { FormError, LoadingRegion, Skeleton } from "./feedback-ui";
import "./youtube-panel.css";

const length = (ms: number) => { const minutes = Math.max(1, Math.round(ms / 60_000)); return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`; };
/** About what 1080p takes on disk. */
const size = (ms: number) => { const gb = (ms / 1000) * 0.3e6 / 1e9; return gb >= 1 ? `about ${Math.round(gb)} GB` : `about ${Math.max(10, Math.round(gb * 100) * 10)} MB`; };
/** How long a preview's videos are. YouTube leaves some lengths out, and then only a minimum is known. */
const extent = (preview: YouTubePreview) => !preview.durationMs ? null : preview.videos.every((video) => video.durationMs) ? `${length(preview.durationMs)} · ${size(preview.durationMs)}` : `more than ${length(preview.durationMs)}`;
const videos = (count: number) => `${count} video${count === 1 ? "" : "s"}`;
const thrown = (error: unknown): YouTubeFailure => ({ kind: "unknown", message: errorText(error), report: "" });

/** "Add instructional", and where it can come from. */
export function AddInstructionalButton({ className, busy, open, onOpenChange, onLocal, onYouTube, onFanatics }: {
  className: string;
  busy: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLocal: () => void;
  onYouTube: (source: YouTubeSource) => void;
  /** Left out where BJJ Fanatics has a button of its own beside this one. */
  onFanatics?: () => void;
}): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const menu = usePresence(open, 120);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) onOpenChange(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open, onOpenChange]);
  const pick = (action: () => void) => () => { onOpenChange(false); action(); };
  const move = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length]?.focus();
  };
  return (
    <div className="add-instructional" ref={root}>
      <button type="button" className={className} onClick={() => onOpenChange(!open)} disabled={busy} aria-busy={busy} aria-haspopup="menu" aria-expanded={open}>
        {busy ? <LoaderCircle className="spin" size={17} /> : <Upload size={17} />} Add instructional
      </button>
      {menu.mounted && (
        <div className="add-instructional-menu" role="menu" aria-label="Add instructional from" data-presence={menu.state} onKeyDown={move}>
          <button type="button" role="menuitem" onClick={pick(onLocal)}>
            <FolderOpen size={18} />
            <span><strong>Folder or videos</strong><small>On this computer</small></span>
          </button>
          <button type="button" role="menuitem" onClick={pick(() => onYouTube("playlist"))}>
            <ListVideo size={18} />
            <span><strong>YouTube playlist</strong><small>All its videos, as one instructional</small></span>
          </button>
          <button type="button" role="menuitem" onClick={pick(() => onYouTube("video"))}>
            <SquarePlay size={18} />
            <span><strong>YouTube video</strong><small>One video, as an instructional</small></span>
          </button>
          {onFanatics && (
            <button type="button" role="menuitem" onClick={pick(onFanatics)}>
              <ShoppingBag size={18} />
              <span><strong>BJJ Fanatics account</strong><small>Sync the instructionals you bought</small></span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Looks a YouTube link up, shows what it leads to, and adds it. */
export function YouTubePanel({ source, onSource, onClose, onAdded, presence }: {
  source: YouTubeSource;
  onSource: (source: YouTubeSource) => void;
  onClose: () => void;
  onAdded: () => void;
  presence?: PresenceState;
}): ReactElement {
  const [link, setLink] = useState("");
  const [looking, setLooking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<YouTubePreview | null>(null);
  const [problem, setProblem] = useState<YouTubeFailure | null>(null);
  const lookup = useRef(0);
  const slow = useDelayedFlag(looking, 5000);

  const clear = () => { lookup.current += 1; setLooking(false); setPreview(null); setProblem(null); };
  const find = useCallback(async (kind: YouTubeSource, text: string) => {
    const run = ++lookup.current;
    setPreview(null);
    setProblem(null);
    const resolved = resolveYouTubeLink(kind, text);
    if ("problem" in resolved) {
      setLooking(false);
      // A link of the other kind says what is meant, so there is nothing to ask.
      if (resolved.other) { onSource(resolved.other); void find(resolved.other, text); }
      else setProblem({ kind: "link", message: resolved.problem, report: "" });
      return;
    }
    setLooking(true);
    const result = await window.rolla.youtube.preview(kind, text).catch((error) => ({ ok: false as const, error: thrown(error) }));
    if (run !== lookup.current) return;
    setLooking(false);
    if (result.ok) setPreview(result.value);
    else setProblem(result.error);
  }, [onSource]);
  const change = (next: YouTubeSource) => {
    onSource(next);
    clear();
    if (link.trim()) void find(next, link);
  };
  const add = async () => {
    if (!preview) return;
    setAdding(true);
    const result = await window.rolla.youtube.add(preview.source, preview.sourceId).catch((error) => ({ ok: false as const, error: thrown(error) }));
    setAdding(false);
    if (!result.ok) { setProblem(result.error); return; }
    onAdded();
    onClose();
  };
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);

  return (
    <div className="modal-backdrop youtube-backdrop" role="presentation" data-presence={presence} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal youtube-modal" role="dialog" aria-modal="true" aria-label={`Add a YouTube ${source}`}>
        <header>
          <h2>Add from YouTube</h2>
          <button type="button" className="youtube-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="youtube-sources" role="group" aria-label="Kind of link">
          <button type="button" aria-pressed={source === "playlist"} className={source === "playlist" ? "selected" : ""} onClick={() => change("playlist")}><ListVideo size={16} /> Playlist</button>
          <button type="button" aria-pressed={source === "video"} className={source === "video" ? "selected" : ""} onClick={() => change("video")}><SquarePlay size={16} /> Video</button>
        </div>
        <form className="youtube-link" onSubmit={(event) => { event.preventDefault(); void find(source, link); }}>
          <Link2 size={16} />
          <input
            autoFocus
            value={link}
            onChange={(event) => { setLink(event.target.value); clear(); }}
            onPaste={(event) => {
              const text = event.clipboardData.getData("text").trim();
              if (!text || link) return;
              event.preventDefault();
              setLink(text);
              void find(source, text);
            }}
            placeholder={`Paste a link to a YouTube ${source}`}
            aria-label={`Link to a YouTube ${source}`}
            aria-invalid={problem !== null}
            aria-describedby={problem ? "youtube-link-problem" : undefined}
            spellCheck={false}
          />
          <button type="submit" disabled={!link.trim() || looking} aria-busy={looking}>{looking ? <LoaderCircle className="spin" size={14} /> : problem && problem.kind !== "link" && problem.kind !== "unavailable" ? "Try again" : "Find"}</button>
        </form>
        {problem && <FormError id="youtube-link-problem">{problem.message}</FormError>}
        {looking && (
          <LoadingRegion label="Looking it up on YouTube…" className="youtube-preview" delay={0}>
            <Skeleton width={208} height={117} radius={9} />
            <div className="youtube-preview-main">
              <Skeleton width="80%" height={16} />
              <Skeleton width="50%" height={12} />
              {slow && <small className="fade-in">Still looking. The first time after installing or updating Rolla takes a little longer.</small>}
            </div>
          </LoadingRegion>
        )}
        {preview && (
          <>
            <div className="youtube-preview fade-in">
              {preview.thumbnailUrl ? <img src={preview.thumbnailUrl} alt="" /> : <div className="youtube-no-picture"><SquarePlay size={26} /></div>}
              <div className="youtube-preview-main">
                <strong>{preview.title}</strong>
                <span>{[preview.channel, preview.source === "playlist" ? videos(preview.videos.length) : null, extent(preview)].filter(Boolean).join(" · ")}</span>
                {preview.unavailable > 0 && <small>{videos(preview.unavailable)} in it {preview.unavailable === 1 ? "is" : "are"} private or deleted, and will be left out.</small>}
                {preview.instructionalId && <small className="youtube-have"><CircleCheck size={13} /> {preview.missing ? `In your library, without ${videos(preview.missing)}` : preview.queued ? "Already added, and still downloading" : "Already in your library"}</small>}
              </div>
            </div>
            {preview.source === "playlist" && (
              <ol className="youtube-videos">
                {preview.videos.map((video) => <li key={video.id} title={video.title}><span>{video.title}</span>{video.durationMs ? <small>{length(video.durationMs)}</small> : null}</li>)}
              </ol>
            )}
          </>
        )}
        {preview && preview.missing > 0 && preview.videos.some((video) => !video.durationMs || video.durationMs >= MIN_CHAPTERED_MS) && <AutoChaptersBox />}
        <footer>
          <small>Only add videos you have permission to download.</small>
          <button type="button" className="setup-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="new" onClick={() => void add()} disabled={!preview || adding || !preview.missing} aria-busy={adding}>
            {adding ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />} {preview?.instructionalId && preview.missing ? `Add the missing ${preview.missing === 1 ? "video" : preview.missing}` : "Add to library"}
          </button>
        </footer>
      </section>
    </div>
  );
}
