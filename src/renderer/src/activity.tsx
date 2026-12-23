// The drawer at the bottom of the Instructionals page: what needs you, what Rolla is working on, and
// what waits its turn. Closed, it is one bar that says so in a few words; open, every piece of work is a
// row of the same shape, and a problem is a state of its row rather than an alert. With nothing going on
// there is no drawer.
import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Activity as ActivityIcon, ChevronDown, ChevronUp, Download, Film, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import type { ProcessingLogEntry } from "../../shared/types";
import { mediaUrl } from "../../shared/media-url";
import { isIdle, untilRetry, type Activity, type ActivityProblem, type ActivityWork } from "../../shared/activity";
import { useActivityActions } from "./activity-state";
import { errorText, useLastDefined, usePresence } from "./feedback";
import { useAppUpdate, useNow } from "./youtube-imports";
import "./activity.css";

type Actions = ReturnType<typeof useActivityActions>;

/** How long the drawer takes to come and go, and to open and close (activity.css). */
const DRAWER_MS = 220;
/** Windows with room for two pieces of work side by side in the bar. The page's controls go in one row from the same width (library-browse.css). */
const WIDE = "(min-width: 1360px)";

export function ProcessingDrawer({ activity, open, onOpenChange, covered, onOpen, reload }: {
  activity: Activity;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Something is over the page, which can't be reached until it closes. */
  covered: boolean;
  /** Open an instructional to watch it. */
  onOpen: (instructionalId: string) => void;
  reload: () => Promise<unknown>;
}): ReactElement | null {
  const idle = isIdle(activity);
  const drawer = usePresence(!idle, DRAWER_MS);
  const fold = usePresence(open && !idle, DRAWER_MS);
  // What it said last stays while it goes.
  const shown = useLastDefined(idle ? null : activity);
  // Already there when the page is opened, it is just there. Only what starts later slides it in.
  const [still, setStill] = useState(!idle);
  useEffect(() => { if (idle) setStill(false); }, [idle]);
  const [logOpen, setLogOpen] = useState(false);
  const id = useId();
  useEffect(() => { if (!open) setLogOpen(false); }, [open]);
  if (!drawer.mounted || !shown) return null;
  return (
    <section className={`processing-drawer${open ? " open" : ""}`} aria-label="Processing" data-presence={still ? "entered" : drawer.state} inert={covered || idle}>
      <div className="processing-bar">
        {/* The whole bar opens and closes it: the button lies under what the bar says. */}
        <button type="button" className="processing-toggle" aria-expanded={open} aria-controls={fold.mounted ? `${id}-list` : undefined} aria-label={open ? "Close the list of what Rolla is processing" : "Show what Rolla is processing"} aria-describedby={open ? undefined : `${id}-summary`} onClick={() => onOpenChange(!open)} />
        <h2><ActivityIcon size={16} aria-hidden="true" /> Processing</h2>
        {open
          ? <button type="button" className="processing-log-button" aria-expanded={logOpen} onClick={() => setLogOpen(!logOpen)}>Processing log</button>
          : <Summary id={`${id}-summary`} activity={shown} />}
        <span className="processing-chevron" aria-hidden="true">{open ? <ChevronDown size={18} /> : <ChevronUp size={18} />}</span>
      </div>
      {fold.mounted && (
        <div className="processing-fold" id={`${id}-list`} data-presence={fold.state}>
          <div>
            <Panel activity={shown} logOpen={logOpen} onOpen={onOpen} reload={reload} />
          </div>
        </div>
      )}
    </section>
  );
}

function useWideWindow(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/** What the closed drawer says: the first of what is being worked on, how much more there is, and whether something needs you. */
function Summary({ id, activity: { problems, working, waiting } }: { id: string; activity: Activity }): ReactElement {
  const named = working.slice(0, useWideWindow() ? 2 : 1);
  const more = working.length - named.length;
  // With nothing being worked on, the first problem or the first in line is said in words.
  const only = named.length ? null : problems.length ? { title: problems[0].title, text: problems[0].summary } : { title: waiting[0].title, text: waiting[0].status };
  const inLine = waiting.length - (only && !problems.length ? 1 : 0);
  return (
    <div className="processing-summary" id={id}>
      <div className="processing-named">
        {named.map((item) => {
          const percent = Math.floor((item.progress ?? 0) * 100);
          return (
            <div key={item.id} className="processing-item">
              <Cover path={item.coverPath} />
              <div>
                <p><b>{item.title}</b> <span>{item.brief}</span></p>
                <div className="activity-bar" role="progressbar" aria-label={item.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.progress === null ? undefined : percent}><i style={{ width: `${percent}%` }} /></div>
              </div>
            </div>
          );
        })}
        {only && <p className="processing-only"><b>{only.title}</b> {only.text}</p>}
      </div>
      {more > 0 && <span>{more.toLocaleString("en-US")} more</span>}
      {inLine > 0 && <span>{inLine.toLocaleString("en-US")}{only && !problems.length ? " more" : ""} waiting</span>}
      {problems.length > 0 && <span className="processing-attention"><TriangleAlert size={15} aria-hidden="true" /> {problems.length.toLocaleString("en-US")} need{problems.length === 1 ? "s" : ""} attention</span>}
    </div>
  );
}

function Panel({ activity, logOpen, onOpen, reload }: { activity: Activity; logOpen: boolean; onOpen: (instructionalId: string) => void; reload: () => Promise<unknown> }): ReactElement {
  const actions = useActivityActions(reload);
  const { problems, working, waiting } = activity;
  const now = useNow([...problems, ...waiting].some((item) => item.retryAt !== null));
  return (
    <div className="processing-list">
      <Section name="Needs attention" count={problems.length}>
        {problems.map((item) => <ProblemRow key={item.id} item={item} now={now} actions={actions} onOpen={onOpen} />)}
      </Section>
      <Section name="In progress" count={working.length}>
        {working.map((item) => <WorkRow key={item.id} item={item} now={now} actions={actions} onOpen={onOpen} />)}
      </Section>
      <Section name="Waiting" count={waiting.length}>
        {waiting.map((item) => <WorkRow key={item.id} item={item} now={now} actions={actions} onOpen={onOpen} />)}
      </Section>
      {logOpen && <Log />}
    </div>
  );
}

/** Its name is beside its rows, under the page's rail, and the rows are under the page's covers. */
function Section({ name, count, children }: { name: string; count: number; children: ReactNode }): ReactElement | null {
  if (!count) return null;
  return (
    <section className="activity-section" aria-label={name}>
      <h3>{name}</h3>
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
        <p title={item.active && item.current ? `${status}\n${item.current}` : status}>{status}{item.active && item.current && <span className="activity-current"> · {item.current}</span>}</p>
      </div>
      <div className="activity-progress">
        {(item.active || Boolean(percent)) && (
          <>
            <div className="activity-bar" role="progressbar" aria-label={item.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}><i style={{ width: `${percent ?? 0}%` }} /></div>
            <small><span>{percent === null ? "" : `${percent}%`}</span>{item.bytesPerSecond ? <span>{(item.bytesPerSecond / 1e6).toFixed(1)} MB/s</span> : null}</small>
          </>
        )}
      </div>
      <div className="activity-actions">
        {retry && <button type="button" disabled={busy} onClick={() => actions.run(item.id, retry, "Couldn’t try again")}>Try now</button>}
        {cancel && <button type="button" disabled={busy} title={cancel.do === "stop-chapters" ? "Stop after the videos being read now. Finished chapters stay." : "Stop downloading. Videos already in your library stay."} onClick={() => actions.run(item.id, cancel, cancel.do === "stop-chapters" ? "Couldn’t stop it" : "Couldn’t stop the download")}>{cancel.do === "stop-chapters" ? "Stop" : "Cancel"}</button>}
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
        {item.open && item.instructionalId && <button type="button" onClick={() => onOpen(item.instructionalId!)}>{item.open}</button>}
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

/** The last things transcription did, for the curious. */
function Log(): ReactElement {
  const root = useRef<HTMLElement>(null);
  const [entries, setEntries] = useState<ProcessingLogEntry[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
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
  }, []);
  // It is under everything else, which can be more than the drawer shows at once.
  const read = entries !== null || failure !== null;
  useEffect(() => { if (read) root.current?.scrollIntoView({ block: "nearest" }); }, [read]);
  return (
    <section className="activity-section activity-log" aria-label="Processing log" ref={root}>
      <h3>Processing log</h3>
      <div>
      {failure ? <p>Couldn’t read the log. {failure}</p> : entries && !entries.length ? <p>Nothing since Rolla was opened.</p> : null}
      <ol>{entries?.slice(0, 30).map((entry, index) => <li key={`${entry.at}-${index}`}><time>{entry.at}</time> {entry.message}</li>)}</ol>
      </div>
    </section>
  );
}
