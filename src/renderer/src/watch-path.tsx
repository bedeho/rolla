import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Check, Play, X } from "lucide-react";
import { stillUrl } from "../../shared/media-url";
import {
  finishLine, groupOf, lengthLabel, partKey, partLength, pathBlocks, pathCaption, pathLine, rightSoFar, stillAt, wholeCaption,
  type PathFinish, type PathPart,
} from "../../shared/watch-path";
import type { PresenceState } from "./feedback";
import type { WatchPath } from "./watch-path-state";
import "./watch-path.css";

// How far into the whole instructional someone is, and what comes next, for the player in full
// screen: there the outline is out of view. What it says is worked out in src/shared/watch-path.ts,
// as for the phone (phone/src/path.ts).

/** A width or height that follows the element. */
function useSize(): [(element: HTMLElement | null) => void, { width: number; height: number }] {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, size];
}

/** A block for each part. `answered`: a part just answered right, which gets a tick. */
export function PathBlocks({ path, now, answered = null, size = "plate" }: { path: WatchPath; now: PathPart | null; answered?: PathPart | null; size?: "plate" | "card" }): ReactElement {
  const [measure, { width }] = useSize();
  const row = width ? pathBlocks(path.groups, now, path.done, width) : null;
  return (
    <span ref={measure} className={`wp-blocks ${size}`} style={row ? { gap: row.groupGap } : undefined} aria-hidden="true">
      {row?.groups.map((group, index) => (
        <span key={index} style={{ gap: row.gap, flex: group.folded ? `0 0 ${row.foldedWidth}px` : `${group.blocks.length} 1 ${(group.blocks.length - 1) * row.gap}px` }}>
          {group.blocks.map((block, at) => (
            <i key={at} className={block.state} style={block.state === "later" && block.share > 0 ? { "--share": `${Math.round(block.share * 100)}%` } as CSSProperties : undefined}>
              {answered && block.part && partKey(block.part) === partKey(answered) && <Tick />}
            </i>
          ))}
        </span>
      ))}
    </span>
  );
}

const Tick = () => (
  <svg className="wp-tick" viewBox="0 0 48 48">
    <path className="burst" d="M24 2v6M24 40v6M4.9 13l5.2 3M37.9 32l5.2 3M4.9 35l5.2-3M37.9 16l5.2-3" />
    <g className="badge"><circle cx="24" cy="24" r="14" /><path d="M17.5 24.5l4.5 4.5 8.5-9" /></g>
  </svg>
);

/** The blocks, and under them where this is and how much of it is done. */
function Progress({ path, now }: { path: WatchPath; now: PathPart | null }): ReactElement {
  const { where, progress } = pathCaption(path.groups, groupOf(path.groups, now), path.done);
  return <><PathBlocks path={path} now={now} /><span className="wp-words"><b>{where}</b>{progress && <span>{progress}</span>}</span></>;
}

/** A picture from inside a part. Its place goes if there is none, such as for a file still in the cloud. */
function Still({ part }: { part: PathPart }): ReactElement | null {
  const src = stillUrl(part.videoId, stillAt(part));
  const [state, setState] = useState<{ src: string; loaded: boolean; failed: boolean }>({ src, loaded: false, failed: false });
  const current = state.src === src ? state : { loaded: false, failed: false };
  if (current.failed) return null;
  return <span className="wp-still"><img key={src} alt="" src={src} className={current.loaded ? "loaded" : ""} onLoad={() => setState({ src, loaded: true, failed: false })} onError={() => setState({ src, loaded: false, failed: true })} /></span>;
}

const nextLabel = (part: PathPart) => ["Next", lengthLabel(partLength(part))].filter(Boolean).join(", ");
function CountdownRing({ left }: { left: number }): ReactElement {
  return <svg className="wp-ring" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="6" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - left} /></svg>;
}

/** What comes next: its picture, how long it is, its name and what it is about. */
export function NextUp({ part, idea, when }: { part: PathPart; idea: string; when?: ReactNode }): ReactElement {
  return <span className="wp-next"><Still part={part} /><span><small>{when ?? nextLabel(part)}</small>{" "}<strong>{part.title}</strong>{idea && <>{" "}<em>{idea}</em></>}</span></span>;
}

/** Seconds until the next part, and how much of the notice is left, from 0 to 1. */
export interface NextSoon { seconds: number; left: number }

/**
 * Over the picture in full screen: with the controls, where this is and what comes next. Without
 * them nothing, except what comes next as a part ends, and the name of one that has just begun.
 */
export function PathPlates({ path, now, next, positionMs, controls, soon, started, onOpenList }: {
  path: WatchPath; now: PathPart; next: PathPart | null; positionMs: number; controls: boolean; soon: NextSoon | null; started: boolean; onOpenList: () => void;
}): ReactElement {
  const idea = path.idea(now);
  const nextShown = controls || soon !== null;
  return (
    <>
      <button className={`wp-plate now${controls ? " shown" : ""}`} tabIndex={controls ? 0 : -1} onClick={onOpenList} title="Show the chapters">
        <span className="wp-name"><strong>{now.title}</strong>{now.endMs !== null && <span>{lengthLabel(Math.max(1, now.endMs - positionMs))} left</span>}</span>
        <Progress path={path} now={now} />
      </button>
      {next && (
        <button className={`wp-plate next${nextShown ? " shown" : ""}`} tabIndex={nextShown ? 0 : -1} onClick={onOpenList} title="Show the chapters">
          <NextUp part={next} idea={path.idea(next)} when={soon && <><CountdownRing left={soon.left} /> Next, in {soon.seconds} second{soon.seconds === 1 ? "" : "s"}</>} />
        </button>
      )}
      <div className={`wp-plate started${started && !controls ? " shown" : ""}`} aria-hidden="true">
        <span className="wp-name"><strong>{now.title}</strong><span>{lengthLabel(partLength(now))}</span></span>
        {idea && <em>{idea}</em>}
        <Progress path={path} now={now} />
      </div>
    </>
  );
}

/** Over a question in full screen: the blocks, where this is, and how many were right. */
export function QuizProgress({ path, now, about, won }: { path: WatchPath; now: PathPart | null; about: PathPart; won: boolean }): ReactElement {
  const group = groupOf(path.groups, about);
  const right = rightSoFar(path.groups, group, path.results);
  // Where playback is, unless that is already in the next volume.
  return (
    <div className="wq-path">
      <PathBlocks path={path} now={now && groupOf(path.groups, now) === group ? now : about} answered={won ? about : null} size="card" />
      <span className="wp-words"><b>{pathLine(path.groups, group, path.done)}</b>{right > 0 && <span className={won ? "won" : ""}>{right} right so far</span>}</span>
    </div>
  );
}

/** Every chapter, over the right side of the picture, which plays on. */
export function PathList({ path, now, next, presence, onPick, onClose }: { path: WatchPath; now: PathPart; next: PathPart | null; presence: PresenceState; onPick: (part: PathPart) => void; onClose: () => void }): ReactElement {
  const rows = useRef<HTMLDivElement | null>(null);
  const nowKey = partKey(now), nextKey = next && partKey(next);
  // The one before the one playing stays in sight above it.
  useEffect(() => {
    const list = rows.current, active = list?.querySelector<HTMLElement>(".active");
    if (list && active) list.scrollTo({ top: active.offsetTop - list.clientHeight * 0.3 });
  }, [nowKey]);
  const parts = path.groups.flatMap((group) => group.parts);
  const unit = path.groups.some((group) => group.unit === "chapter") ? "chapter" : path.groups[0].unit;
  const right = rightSoFar(path.groups, groupOf(path.groups, now), path.results);
  const row = (part: PathPart) => {
    const key = partKey(part);
    const playing = key === nowKey, follows = key === nextKey, done = path.done(part);
    const missed = !playing && !follows && path.results.get(key)?.result === "missed";
    const at = parts.indexOf(part), before = parts[at - 1], after = parts[at + 1];
    const lit = [before && path.done(before) && (done || playing) && "lit-above", after && done && (path.done(after) || partKey(after) === nowKey) && "lit-below"].filter(Boolean).join(" ");
    const idea = playing || follows ? path.idea(part) : "";
    return (
      <li key={key} className={`${playing ? "active" : follows ? "next" : missed ? "missed" : done ? "done" : "later"} ${lit}`}>
        <button onClick={() => onPick(part)} aria-current={playing ? "true" : undefined}>
          <i>{playing ? <Play size={13} fill="currentColor" /> : done && !missed && !follows ? <Check size={13} strokeWidth={3.5} /> : null}</i>
          <span><strong>{part.title}</strong>{idea && <em>{idea}</em>}{missed && <em className="again">Watch again</em>}</span>
          <time>{lengthLabel(partLength(part))}</time>
        </button>
      </li>
    );
  };
  return (
    <aside className="wp-list" aria-label="Chapters" data-presence={presence} inert={presence === "exiting"}>
      <header>
        <div><h2>{{ chapter: "Chapters", video: "Videos", volume: "Volumes", part: "Parts" }[unit]}</h2>{right > 0 && <span>{right} right so far</span>}<button onClick={onClose} aria-label="Close" title="Close"><X size={18} /></button></div>
        <Progress path={path} now={now} />
      </header>
      <div className="wp-rows" ref={rows}>
        {path.groups.map((group, index) => (
          <section key={index}>{group.title !== null && path.groups.length > 1 && <h3>{group.title}</h3>}<ol>{group.parts.map(row)}</ol></section>
        ))}
      </div>
    </aside>
  );
}

const COUNTDOWN_MS = 10_000;

/** A volume done, or the whole instructional. The next volume starts by itself. */
export function PathFinished({ path, finish, onAgain, onNext, onLibrary }: { path: WatchPath; finish: PathFinish; onAgain: () => void; onNext: () => void; onLibrary: () => void }): ReactElement {
  const [measure, { width, height }] = useSize();
  const line = width && height ? finishLine(finish.states.length, width, height, true) : null;
  const [left, setLeft] = useState(finish.next ? 1 : null);
  const counting = left !== null;
  const next = useRef(onNext);
  next.current = onNext;
  useEffect(() => {
    if (!counting) return;
    const until = Date.now() + COUNTDOWN_MS;
    // By the clock: a window behind others gets its turns late.
    const timer = window.setInterval(() => {
      const rest = (until - Date.now()) / COUNTDOWN_MS;
      if (rest > 0) { setLeft(rest); return; }
      window.clearInterval(timer);
      next.current();
    }, 250);
    return () => window.clearInterval(timer);
  }, [counting]);
  const again = finish.againLabel && <button className={finish.next ? "" : "main"} autoFocus={!finish.next} onClick={onAgain}>{[finish.againLabel, lengthLabel(finish.againMs)].filter(Boolean).join(", ")}</button>;
  return (
    // Any click or key means someone is there: then it waits to be told.
    <div className="wp-finish" role="dialog" aria-label={finish.title} onPointerDown={() => setLeft(null)} onKeyDown={() => setLeft(null)}>
      <div className="wp-finish-text">
        <h2>{finish.title.replace(/ (?=\d)/, "\u00a0")}</h2>
        <p>{finish.score}</p>
        {finish.nextLabel && <button className="main" autoFocus onClick={onNext}>{left !== null && <CountdownRing left={left} />}{finish.nextLabel}</button>}
        {again}
        <button className={finish.next || again ? "" : "main"} onClick={onLibrary}>Back to your library</button>
      </div>
      <div className="wp-finish-way">
        <div ref={measure} className="wp-line">
          {line && (
            <svg width={line.width} height={line.height} viewBox={`0 0 ${line.width} ${line.height}`} aria-hidden="true">
              <path className="way" pathLength="1" strokeWidth={line.stroke} d={line.path} />
              {line.points.map(([x, y], position) => {
                const state = finish.states[position], open = state === "missed" || state === "later";
                return (
                  <g key={position} className={`stop ${state}`} style={{ animationDelay: `${Math.round((position / finish.states.length) * 900) + 80}ms` }}>
                    <circle cx={x} cy={y} r={open ? line.radius - 2 : line.radius} />
                    {!open && <path className="mark" transform={`translate(${x} ${y}) scale(${line.radius / 14})`} d="M-6 .5l4 4 8-8.5" />}
                  </g>
                );
              })}
            </svg>
          )}
        </div>
        {path.groups.length > 1 && <div className="wp-whole"><PathBlocks path={path} now={null} size="card" /><span className="wp-words"><b>The whole instructional</b><span>{wholeCaption(path.groups, path.done)}</span></span></div>}
      </div>
    </div>
  );
}
