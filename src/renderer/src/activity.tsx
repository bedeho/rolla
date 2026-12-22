// The Activity tab of the Instructionals page: what needs you, what Rolla is working on, and what waits its turn. Every piece
// of work is a row of the same shape, and a problem is a state of its row rather than an alert.
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown, CircleCheck, Download, Film, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import type { ProcessingLogEntry } from "../../shared/types";
import { mediaUrl } from "../../shared/media-url";
import { untilRetry, type Activity, type ActivityProblem, type ActivityWork } from "../../shared/activity";
import { useActivityActions } from "./activity-state";
import { errorText } from "./feedback";
import { useAppUpdate, useNow } from "./youtube-imports";
import "./activity.css";

type Actions = ReturnType<typeof useActivityActions>;

export function ActivityPanel({ activity, loaded, onOpen, reload }: {
  activity: Activity;
  /** False until the library's first listing arrives. */
  loaded: boolean;
  /** Open an instructional to watch it. */
  onOpen: (instructionalId: string) => void;
  reload: () => Promise<unknown>;
}): ReactElement {
  const actions = useActivityActions(reload);
  const { problems, working, waiting } = activity;
  const now = useNow([...problems, ...waiting].some((item) => item.retryAt !== null));
  const nothing = !problems.length && !working.length && !waiting.length;
  return (
    <div className="activity-panel">
      {nothing && loaded && (
        <div className="activity-empty fade-in">
          <CircleCheck size={36} aria-hidden="true" />
          <h2>Nothing in progress</h2>
          <p>Downloads and transcriptions show here while Rolla works on them.</p>
        </div>
      )}
      <Section name="Needs attention" count={problems.length}>
        {problems.map((item) => <ProblemRow key={item.id} item={item} now={now} actions={actions} onOpen={onOpen} />)}
      </Section>
      <Section name="In progress" count={working.length}>
        {working.map((item) => <WorkRow key={item.id} item={item} now={now} actions={actions} onOpen={onOpen} />)}
      </Section>
      <Section name="Waiting" count={waiting.length}>
        {waiting.map((item) => <WorkRow key={item.id} item={item} now={now} actions={actions} onOpen={onOpen} />)}
      </Section>
      <Log />
    </div>
  );
}

function Section({ name, count, children }: { name: string; count: number; children: ReactNode }): ReactElement | null {
  if (!count) return null;
  return (
    <section className="activity-section" aria-label={name}>
      <h2>{name} <span>{count}</span></h2>
      <ul>{children}</ul>
    </section>
  );
}

/** What every row starts with: its cover and title, which open it once there is something to watch. */
function Cover({ path }: { path: string | null }): ReactElement {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className="activity-cover" aria-hidden="true">
      {path && path !== failed ? <img src={mediaUrl(path)} alt="" loading="lazy" decoding="async" onError={() => setFailed(path)} /> : <Film size={18} />}
    </div>
  );
}
function Title({ item, onOpen }: { item: { title: string; instructionalId: string | null }; onOpen: (id: string) => void }): ReactElement {
  const id = item.instructionalId;
  return id
    ? <button type="button" className="activity-title" title={`Watch ${item.title}`} onClick={() => onOpen(id)}>{item.title}</button>
    : <span className="activity-title" title={item.title}>{item.title}</span>;
}

function WorkRow({ item, now, actions, onOpen }: { item: ActivityWork; now: number; actions: Actions; onOpen: (id: string) => void }): ReactElement {
  const busy = actions.busy.has(item.id);
  const percent = item.progress === null ? null : Math.floor(item.progress * 100);
  const status = item.retryAt === null ? item.status : `${item.status} · tries again ${untilRetry(item.retryAt, now)}`;
  const { retry, cancel } = item;
  return (
    <li className="activity-row">
      <Cover path={item.coverPath} />
      <div className="activity-main">
        <Title item={item} onOpen={onOpen} />
        <p title={status}>{status}</p>
        {item.active && item.current && <p className="activity-current" title={item.current}>{item.current}</p>}
      </div>
      <div className="activity-progress">
        {(item.active || Boolean(percent)) && (
          <>
            <div role="progressbar" aria-label={item.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}><i style={{ width: `${percent ?? 0}%` }} /></div>
            <small><span>{percent === null ? "" : `${percent}%`}</span>{item.bytesPerSecond ? <span>{(item.bytesPerSecond / 1e6).toFixed(1)} MB/s</span> : null}</small>
          </>
        )}
      </div>
      <div className="activity-actions">
        {retry && <button type="button" disabled={busy} onClick={() => actions.run(item.id, retry, "Couldn’t try again")}>Try now</button>}
        {cancel && <button type="button" disabled={busy} title="Stop downloading. Videos already in your library stay." onClick={() => actions.run(item.id, cancel, "Couldn’t stop the download")}>Cancel</button>}
      </div>
    </li>
  );
}

function ProblemRow({ item, now, actions, onOpen }: { item: ActivityProblem; now: number; actions: Actions; onOpen: (id: string) => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const busy = actions.busy.has(item.id);
  const { retry, dismiss, reasons } = item;
  // One reason is said right away. Which videos, and several reasons, are a click away.
  const only = reasons.length === 1 ? reasons[0] : null;
  const affected = reasons.reduce((sum, reason) => sum + reason.videos.length, 0);
  const detail = only?.message ?? (reasons.length ? `For ${reasons.length} different reasons` : item.retryAt !== null ? `Rolla tries again by itself ${untilRetry(item.retryAt, now)}.` : null);
  return (
    <li className="activity-row problem">
      <Cover path={item.coverPath} />
      <div className="activity-main">
        <Title item={item} onOpen={onOpen} />
        <p className="activity-summary"><TriangleAlert size={14} aria-hidden="true" /> <span>{item.summary}</span></p>
        {detail && <p className="activity-reason">{detail}</p>}
        {affected > 1 && (
          <button type="button" className="activity-more" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide the videos" : `Show the ${affected} videos`} <ChevronDown size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="activity-actions">
        {item.needsUpdate && <UpdateAction />}
        {retry && (
          <button type="button" disabled={busy} aria-busy={busy} onClick={() => actions.run(item.id, retry, "Couldn’t try again")}>
            <RefreshCw size={14} className={busy ? "spin" : undefined} aria-hidden="true" /> Try again
          </button>
        )}
        {dismiss && <button type="button" className="quiet" disabled={busy} onClick={() => actions.run(item.id, dismiss.action, `Couldn’t ${dismiss.label.toLowerCase()} it`)}>{dismiss.label}</button>}
      </div>
      {open && (
        <div className="activity-reasons">
          {reasons.map((reason) => (
            <div key={reason.message}>
              {!only && <p>{reason.message}</p>}
              <ul>{reason.videos.map((video, index) => <li key={index}>{video}</li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

/** Gets the Rolla that has a newer downloader, when there is one to get. */
function UpdateAction(): ReactElement | null {
  const update = useAppUpdate();
  if (update?.state === "ready") return <button type="button" className="primary" onClick={() => void window.rolla.app.installUpdate()}><RefreshCw size={14} /> Restart to update</button>;
  if (update?.state === "available" && update.mode === "notify") return <button type="button" className="primary" onClick={() => void window.rolla.app.openUpdatePage()}><Download size={14} /> Get Rolla {update.version}</button>;
  if (update?.state === "downloading") return <span className="activity-updating"><LoaderCircle className="spin" size={14} /> Getting Rolla {update.version}…</span>;
  return null;
}

/** The last things transcription did, for the curious. Read while it is open. */
function Log(): ReactElement {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<ProcessingLogEntry[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let current = true;
    let timer: number | undefined;
    const read = () => {
      timer = undefined;
      window.rolla.library.logs().then(
        // Every bit of progress is an entry of its own: the latest of each says enough.
        (next) => { if (current) { setEntries(next.filter((entry, index) => next.findIndex((other) => other.message === entry.message) === index)); setFailure(null); } },
        (error) => { if (current) setFailure(errorText(error)); },
      );
    };
    const soon = () => { timer ??= window.setTimeout(read, 200); };
    read();
    const progress = window.rolla.library.onProgress(soon);
    const events = window.rolla.library.onJobEvent(soon);
    return () => { current = false; window.clearTimeout(timer); progress(); events(); };
  }, [open]);
  return (
    <details className="activity-log" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Processing log</summary>
      {failure ? <p>Couldn’t read the log. {failure}</p> : entries && !entries.length ? <p>Nothing since Rolla was opened.</p> : null}
      <ol>{entries?.slice(0, 30).map((entry, index) => <li key={`${entry.at}-${index}`}><time>{entry.at}</time> {entry.message}</li>)}</ol>
    </details>
  );
}
