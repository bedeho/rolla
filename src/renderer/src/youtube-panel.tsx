// Adding instructionals from YouTube: the choice of source under "Add instructional", the dialog
// that looks a link up, and the list of downloads on the library page.
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { AlertTriangle, Bug, CircleCheck, CloudOff, Download, FolderOpen, Link2, ListVideo, LoaderCircle, RefreshCw, SquarePlay, Upload, X } from "lucide-react";
import { resolveYouTubeLink, type YouTubeFailure, type YouTubeImport, type YouTubePreview, type YouTubeSource } from "../../shared/youtube";
import { errorText, notifyError, useDelayedFlag, usePresence, type PresenceState } from "./feedback";
import { LoadingRegion, Skeleton } from "./feedback-ui";
import { useAppUpdate, useNow } from "./youtube-imports";
import "./youtube-panel.css";

const length = (ms: number) => (ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min` : `${Math.max(1, Math.round(ms / 60_000))} min`);
/** About what 1080p takes on disk. */
const size = (ms: number) => { const gb = (ms / 1000) * 0.3e6 / 1e9; return gb >= 1 ? `about ${Math.round(gb)} GB` : `about ${Math.max(10, Math.round(gb * 100) * 10)} MB`; };
/** How long a preview's videos are. YouTube leaves some lengths out, and then only a minimum is known. */
const extent = (preview: YouTubePreview) => !preview.durationMs ? null : preview.videos.every((video) => video.durationMs) ? `${length(preview.durationMs)} · ${size(preview.durationMs)}` : `more than ${length(preview.durationMs)}`;
const videos = (count: number) => `${count} video${count === 1 ? "" : "s"}`;
const thrown = (error: unknown): YouTubeFailure => ({ kind: "unknown", message: errorText(error), report: "" });

/** "Add instructional", and where it can come from. */
export function AddInstructionalButton({ className, busy, open, onOpenChange, onLocal, onYouTube }: {
  className: string;
  busy: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLocal: () => void;
  onYouTube: (source: YouTubeSource) => void;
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
        </div>
      )}
    </div>
  );
}

/** Gets the Rolla that has a newer downloader, when there is one to get. */
function UpdateAction(): ReactElement | null {
  const update = useAppUpdate();
  if (update?.state === "ready") return <button type="button" className="primary" onClick={() => void window.rolla.app.installUpdate()}><RefreshCw size={14} /> Restart to update Rolla</button>;
  if (update?.state === "available" && update.mode === "notify") return <button type="button" className="primary" onClick={() => void window.rolla.app.openUpdatePage()}><Download size={14} /> Get Rolla {update.version}</button>;
  if (update?.state === "downloading") return <span className="youtube-updating"><LoaderCircle className="spin" size={14} /> Downloading Rolla {update.version}…</span>;
  return null;
}

/** A problem and what can be done about it. */
function Problem({ problem, note, onRetry, retrying = false, children }: { problem: YouTubeFailure; note?: string; onRetry?: () => void; retrying?: boolean; children?: React.ReactNode }): ReactElement {
  const [reported, setReported] = useState(false);
  const report = () => {
    void window.rolla.youtube.reportBug(problem.report).then(() => setReported(true), (error) => notifyError("Couldn’t open the bug report", error));
  };
  const passing = problem.kind === "offline" || problem.kind === "limited";
  return (
    <div className={`youtube-problem${passing ? " passing" : ""}`} role={passing ? "status" : "alert"}>
      {passing ? <CloudOff size={17} /> : <AlertTriangle size={17} />}
      <div>
        <p>{problem.message}</p>
        {note && <small>{note}</small>}
        <div className="youtube-actions">
          {problem.kind === "outdated" && <UpdateAction />}
          {onRetry && <button type="button" onClick={onRetry} disabled={retrying} aria-busy={retrying}><RefreshCw size={14} className={retrying ? "spin" : ""} /> Try again</button>}
          {problem.report && <button type="button" onClick={report} title="Opens a pre-filled bug report on GitHub, for you to read before sending."><Bug size={14} /> {reported ? "Bug report opened" : "Report"}</button>}
          {children}
        </div>
      </div>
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
  const [other, setOther] = useState<YouTubeSource | null>(null);
  const lookup = useRef(0);
  const slow = useDelayedFlag(looking, 5000);

  const clear = () => { lookup.current += 1; setLooking(false); setPreview(null); setProblem(null); setOther(null); };
  const find = useCallback(async (kind: YouTubeSource, text: string) => {
    const run = ++lookup.current;
    setPreview(null);
    setProblem(null);
    setOther(null);
    const resolved = resolveYouTubeLink(kind, text);
    if ("problem" in resolved) {
      setLooking(false);
      setProblem({ kind: "link", message: resolved.problem, report: "" });
      setOther(resolved.other ?? null);
      return;
    }
    setLooking(true);
    const result = await window.rolla.youtube.preview(kind, text).catch((error) => ({ ok: false as const, error: thrown(error) }));
    if (run !== lookup.current) return;
    setLooking(false);
    if (result.ok) setPreview(result.value);
    else setProblem(result.error);
  }, []);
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
            spellCheck={false}
          />
          <button type="submit" disabled={!link.trim() || looking} aria-busy={looking}>{looking ? <LoaderCircle className="spin" size={14} /> : "Find"}</button>
        </form>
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
        {problem && (
          <Problem problem={problem} onRetry={problem.kind === "link" || problem.kind === "unavailable" ? undefined : () => void find(source, link)}>
            {other && <button type="button" onClick={() => change(other)}>Add it as a {other}</button>}
          </Problem>
        )}
        {preview && (
          <>
            <div className="youtube-preview fade-in">
              {preview.thumbnailUrl ? <img src={preview.thumbnailUrl} alt="" /> : <div className="youtube-no-picture"><SquarePlay size={26} /></div>}
              <div className="youtube-preview-main">
                <strong>{preview.title}</strong>
                <span>{[preview.channel, preview.source === "playlist" ? videos(preview.videos.length) : null, extent(preview)].filter(Boolean).join(" · ")}</span>
                {preview.unavailable > 0 && <small>{videos(preview.unavailable)} in it {preview.unavailable === 1 ? "is" : "are"} private or deleted, and will be left out.</small>}
                {preview.instructionalId && <small className="youtube-have"><CircleCheck size={13} /> {preview.missing ? `In your library, without ${videos(preview.missing)}` : "Already in your library"}</small>}
              </div>
            </div>
            {preview.source === "playlist" && (
              <ol className="youtube-videos">
                {preview.videos.map((video) => <li key={video.id}><span>{video.title}</span>{video.durationMs ? <small>{length(video.durationMs)}</small> : null}</li>)}
              </ol>
            )}
          </>
        )}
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

/** What is downloading, what has stopped it, and the videos that couldn't be had. */
export function YouTubeDownloads({ imports, onChanged }: { imports: YouTubeImport[]; onChanged: () => void }): ReactElement | null {
  // One problem stops every download, so it is said once, above them.
  const held = imports.find((item) => item.problem);
  const now = useNow(Boolean(held?.retryAt));
  const [retrying, setRetrying] = useState(false);
  if (!imports.length) return null;
  const retry = (id: string) => {
    setRetrying(true);
    void window.rolla.youtube.retry(id).catch((error) => notifyError("Couldn’t try again", error)).finally(() => setRetrying(false));
  };
  const minutes = held?.retryAt ? Math.ceil((held.retryAt - now) / 60_000) : 0;
  const when = minutes > 90 ? `in about ${Math.round(minutes / 60)} hours` : minutes > 1 ? `in ${minutes} minutes` : "in a moment";
  const note = held?.problem?.kind === "offline" ? "Downloads carry on by themselves when it’s back." : held?.retryAt ? `Rolla tries again by itself ${when}.` : undefined;
  return (
    <section className="youtube-downloads" aria-label="YouTube downloads">
      <h2>YouTube downloads</h2>
      {held?.problem && <Problem problem={held.problem} note={note} onRetry={() => retry(held.id)} retrying={retrying} />}
      {imports.map((item) => <DownloadRow key={item.id} item={item} onRetry={() => retry(item.id)} retrying={retrying} onChanged={onChanged} />)}
    </section>
  );
}

function DownloadRow({ item, onRetry, retrying, onChanged }: { item: YouTubeImport; onRetry: () => void; retrying: boolean; onChanged: () => void }): ReactElement {
  const [cancelling, setCancelling] = useState(false);
  const { current } = item;
  const share = item.total ? (item.done + item.failed.length + (current?.progress ?? 0)) / item.total : 0;
  const percent = Math.round(share * 100);
  const speed = current?.bytesPerSecond ? `${(current.bytesPerSecond / 1e6).toFixed(1)} MB/s` : null;
  const step = !current ? null : current.step === "starting" ? "Starting" : current.step === "finishing" ? "Finishing" : current.progress === null ? "Downloading" : `${Math.round(current.progress * 100)}%`;
  const line = item.state === "finished"
    ? `${item.done} of ${videos(item.total)} downloaded`
    : [`${item.done} of ${videos(item.total)}`, current ? current.title : item.state === "queued" ? "Waiting its turn" : item.state === "downloading" ? "Next video in a moment" : "Paused", step, speed].filter(Boolean).join(" · ");
  const cancel = () => {
    setCancelling(true);
    void window.rolla.youtube.cancel(item.id).then(onChanged, (error) => { notifyError("Couldn’t stop the download", error); setCancelling(false); });
  };
  return (
    <div className="youtube-download">
      <div className="youtube-download-main">
        <strong>{item.title}</strong>
        {item.state !== "finished" && (
          <div className="youtube-bar" role="progressbar" aria-label={`Downloading ${item.title}`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${share * 100}%` }} /></div>
        )}
        <small title={line}>{line}</small>
      </div>
      <div className="youtube-actions">
        {item.state === "finished"
          ? <button type="button" onClick={() => void window.rolla.youtube.dismiss(item.id).catch((error) => notifyError("Couldn’t dismiss it", error))}>Dismiss</button>
          : <button type="button" onClick={cancel} disabled={cancelling} title={item.done ? "Stop here. Videos already downloaded stay in your library." : "Stop and remove it"}>{cancelling ? "Stopping…" : "Cancel"}</button>}
      </div>
      {item.failed.length > 0 && (
        <details className="youtube-failed" open={item.state === "finished"}>
          <summary><AlertTriangle size={14} /> {videos(item.failed.length)} couldn’t be downloaded</summary>
          <ul>{item.failed.map((failed) => <li key={failed.position}><strong>{failed.title}</strong> {failed.problem.message}</li>)}</ul>
          <FailedActions item={item} onRetry={onRetry} retrying={retrying} />
        </details>
      )}
    </div>
  );
}

/** What can be done about videos that failed. */
function FailedActions({ item, onRetry, retrying }: { item: YouTubeImport; onRetry: () => void; retrying: boolean }): ReactElement {
  const report = item.failed.find((failed) => failed.problem.report)?.problem.report;
  return (
    <div className="youtube-actions">
      {item.failed.some((failed) => failed.problem.kind === "outdated") && <UpdateAction />}
      <button type="button" onClick={onRetry} disabled={retrying}><RefreshCw size={14} className={retrying ? "spin" : ""} /> Try again</button>
      {report && <button type="button" onClick={() => void window.rolla.youtube.reportBug(report).catch((error) => notifyError("Couldn’t open the bug report", error))} title="Opens a pre-filled bug report on GitHub, for you to read before sending."><Bug size={14} /> Report</button>}
    </div>
  );
}
