// The words behind a box: how both players hold each other in a position, or when and why an action is done.
import type { ReactElement } from "react";
import { Play, X } from "lucide-react";
import type { AgentChart, ChartClip } from "../../../shared/agent-chart";
import { time } from "../ui-helpers";
import { cue } from "./boxes";

export function Detail({ chart, id, where, onPlay, onClose }: {
  chart: AgentChart;
  /** A position or an action. */
  id: string;
  /** The video a clip is from, in words. */
  where: (clip: ChartClip) => string;
  onPlay: (id: string) => void;
  /** Without it the words belong to the view and stay. */
  onClose?: () => void;
}): ReactElement | null {
  const state = chart.states.find((item) => item.id === id);
  const action = chart.actions.find((item) => item.id === id);
  if (!state && !action) return null;
  const clip = state?.introduced ?? action?.shown;
  const condition = action?.condition ? cue(action.condition.text) : null;
  const goal = action && [...chart.states, ...chart.junctions].find((item) => item.id === action.to)?.name;
  return (
    <aside className="agent-chart-detail" aria-label={(state ?? action)!.name}>
      <header>
        <strong>{(state ?? action)!.name}</strong>
        {onClose && <button type="button" onClick={onClose} aria-label="Close"><X /></button>}
      </header>
      <dl>
        {state?.you && <><dt className="you">You</dt><dd>{state.you}</dd></>}
        {state?.they && <><dt className="they">They</dt><dd>{state.they}</dd></>}
        {action && condition && <><dt className={action.condition!.about === "you" ? "you" : "they"}>{condition[0]}</dt><dd>{condition[1]}</dd></>}
        {action && <><dt className={action.actor}>{action.actor === "you" ? "You" : "They"}</dt><dd>{action.name}</dd><dt>Leads to</dt><dd>{goal}</dd></>}
      </dl>
      {(state ?? action)!.description && <p>{(state ?? action)!.description}</p>}
      {clip && <button type="button" className="play" onClick={() => onPlay(id)}><Play /> {where(clip)} · {time(clip.start * 1000)}</button>}
    </aside>
  );
}
