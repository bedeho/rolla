// Where you are in a chart that is divided into systems, and the words shown on the way to another view.
import { Fragment, type ReactElement } from "react";
import { ArrowLeft, ChevronRight, Layers, LogIn, Workflow } from "lucide-react";
import { type ChartSystem, systemPath } from "../../shared/flow-chart";
import type { Direction } from "./system-passage";

/** The words over the drawing while the view changes. */
export function PassageNote({ direction, title, top }: { direction: Direction; title: string; top: number }): ReactElement {
  return (
    <div className="passage-note" style={{ top }} aria-hidden="true">
      {direction === "in" ? <LogIn /> : <ArrowLeft />}
      <span>{direction === "in" ? "Going inside" : "Back out to"}</span>
      <strong>{title}</strong>
    </div>
  );
}

/**
 * Where you are in a chart: the whole of it, or inside a system, and every system around that one.
 * Each step of the way is a button back to it.
 */
export function SystemTrail({ systems, here, spread, escape, onGo }: {
  systems: ChartSystem[];
  /** The system you are inside of; null for the whole chart. */
  here: string | null;
  /** Everything is open at once. */
  spread: boolean;
  /** Escape leads out, so the bar says so. */
  escape: boolean;
  onGo: (system: string | null) => void;
}): ReactElement {
  const path = systemPath(systems, here);
  const current = path.at(-1);
  const top = systems.filter((system) => !system.parent).length;
  return (
    <nav className="system-trail" data-depth={path.length} aria-label="Where you are in the chart">
      {current ? (
        <button type="button" className="trail-out" onClick={() => onGo(current.parent)} title={`Back out to ${path.at(-2)?.title ?? "the whole chart"}`}>
          <ArrowLeft /> Back out{escape && <kbd>Esc</kbd>}
        </button>
      ) : (
        <span className="trail-here"><Workflow /> Whole chart</span>
      )}
      {current ? (
        <ol>
          <li><button type="button" onClick={() => onGo(null)}><Workflow /> Whole chart</button></li>
          {path.map((system) => (
            <Fragment key={system.id}>
              <li className="trail-step" aria-hidden="true"><ChevronRight /></li>
              <li>
                {system === current
                  ? <span className="trail-current" aria-current="location"><small>Inside</small>{system.title}</span>
                  : <button type="button" onClick={() => onGo(system.id)}>{system.title}</button>}
              </li>
            </Fragment>
          ))}
        </ol>
      ) : (
        <span className="trail-note">{spread ? "Everything open. Click a system’s name to go inside it." : `${top} ${top === 1 ? "system" : "systems"}. Click one to go inside it.`}</span>
      )}
      {path.length > 1 && <span className="trail-depth"><Layers /> {path.length} layers in</span>}
      <span className="visually-hidden" role="status">{current ? `Inside ${path.map((system) => system.title).join(", ")}` : "The whole chart"}</span>
    </nav>
  );
}
