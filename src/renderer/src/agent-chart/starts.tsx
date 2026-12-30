// Where to begin in a chart that starts in more than one position: from one of them, or with all of it.
import { type CSSProperties, type ReactElement, type ReactNode, useMemo } from "react";
import type { AgentChart, ShownChart } from "../../../shared/agent-chart";
import { stillUrl } from "../../../shared/media-url";
import { graphOf, type Part, startsOf } from "./graph";

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

/** How much of the chart follows from a position, itself left out. */
function follows(chart: AgentChart, id: string): string {
  const graph = graphOf(chart, { part: { of: "after", id }, closed: false, turned: new Set(), loops: true });
  const positions = graph.nodes.filter((node) => node.kind === "state").length - 1;
  return positions ? `Leads to ${count(positions, "position")}` : "Leads to no other position";
}

export function Starts({ shown: { chart, videos }, whole, onPick }: { shown: ShownChart; /** A small picture of all of it. */ whole: ReactNode; onPick: (part: Part) => void }): ReactElement {
  const starts = useMemo(() => startsOf(chart).map((state) => ({ state, leads: follows(chart, state.id) })), [chart]);
  return (
    <div className="chart-starts">
      <h2>Where do you want to start?</h2>
      <div className="chart-starts-list" style={{ "--many": starts.length + 1 } as CSSProperties}>
        {starts.map(({ state, leads }) => {
          const video = state.picture && videos[state.picture.video];
          return (
            <button type="button" key={state.id} onClick={() => onPick({ of: "after", id: state.id })}>
              <span className="chart-start-picture">{video && <img src={stillUrl(video.id, state.picture!.at * 1000, true)} alt="" draggable={false} onError={(event) => { event.currentTarget.hidden = true; }} />}</span>
              <span className="chart-start-words"><strong>{state.name}</strong><small>{leads}</small></span>
            </button>
          );
        })}
        <button type="button" onClick={() => onPick({ of: "all" })}>
          <span className="chart-start-picture agent-chart-stage" aria-hidden="true">{whole}</span>
          <span className="chart-start-words"><strong>Full chart</strong><small>{`All ${count(chart.states.length, "position")}, from every start`}</small></span>
        </button>
      </div>
    </div>
  );
}
