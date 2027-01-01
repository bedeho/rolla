// Where to begin in a chart that starts in more than one position: from one of them, or with all of it.
// A chart with several topics has its starts under the topic they belong to, each of which can be opened whole.
import { type CSSProperties, type ReactElement, type ReactNode, useMemo } from "react";
import { Workflow } from "lucide-react";
import type { AgentChart, ChartState, ShownChart } from "../../../shared/agent-chart";
import { stillUrl } from "../../../shared/media-url";
import { graphOf, startsOf } from "./graph";
import type { Topic, View } from "./topics";

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;

/** How many positions of the chart follow from one, itself left out. */
function follows(chart: AgentChart, id: string): number {
  const graph = graphOf(chart, { part: { of: "after", id }, closed: false, turned: new Set(), loops: true });
  return graph.nodes.filter((node) => node.kind === "state").length - 1;
}

export function Starts({ shown: { chart, videos }, topics, whole, onPick }: { shown: ShownChart; topics: readonly Topic[]; /** A small picture of all of it. */ whole: ReactNode; onPick: (view: View) => void }): ReactElement {
  const choices = useMemo(() => topics.map((topic) => ({ topic, starts: startsOf(topic.chart).map((state) => ({ state, leads: follows(topic.chart, state.id) })) })), [topics]);
  const start = ({ state, leads }: { state: ChartState; leads: number }) => {
    const video = state.picture && videos[state.picture.video];
    return (
      <button type="button" key={state.id} onClick={() => onPick({ of: "after", id: state.id })}>
        <span className="chart-start-picture">{video && <img src={stillUrl(video.id, state.picture!.at * 1000, true)} alt="" draggable={false} onError={(event) => { event.currentTarget.hidden = true; }} />}</span>
        <span className="chart-start-words"><strong>{state.name}</strong><small>{leads ? `Leads to ${count(leads, "position")}` : "Leads to no other position"}</small></span>
      </button>
    );
  };
  const full = (about: string) => (
    <button type="button" onClick={() => onPick({ of: "all" })}>
      <span className="chart-start-picture agent-chart-stage" aria-hidden="true">{whole}</span>
      <span className="chart-start-words"><strong>Full chart</strong><small>{`All ${count(chart.states.length, "position")}${about}`}</small></span>
    </button>
  );

  if (topics.length === 1) return (
    <div className="chart-starts">
      <h2>Where do you want to start?</h2>
      <div className="chart-starts-list" style={{ "--many": choices[0].starts.length + 1 } as CSSProperties}>
        {choices[0].starts.map(start)}
        {full(", from every start")}
      </div>
    </div>
  );
  // Two starts stand side by side, and the full chart has a line of its own.
  const rows = choices.reduce((sum, { starts }) => sum + Math.ceil(starts.length / 2), 1);
  return (
    <div className="chart-starts by-topic" style={{ "--topics": topics.length, "--rows": rows } as CSSProperties}>
      <h2>Where do you want to start?</h2>
      <div className="chart-topics">
        {choices.map(({ topic: { id, name, chart: { states } }, starts }) => (
          <section key={id} aria-label={name}>
            <header>
              <h3>{name}</h3><small>{count(states.length, "position")}</small>
              {/* Where everything follows from the only start, that is all of the topic already. */}
              {(starts.length > 1 || starts[0].leads + 1 < states.length) && <button type="button" onClick={() => onPick({ of: "topic", id })} aria-label={`All of ${name}`}><Workflow /> All of this topic</button>}
            </header>
            <div className="chart-starts-list" data-one={starts.length === 1 || undefined}>{starts.map(start)}</div>
          </section>
        ))}
        <section><div className="chart-starts-list" data-one>{full(topics.length === 2 ? " in both topics" : ` in all ${topics.length} topics`)}</div></section>
      </div>
    </div>
  );
}
