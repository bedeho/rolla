// An instructional's Flowcharts tab on the Watch page: its chart, drawn as large as the tab has room for and
// opening over the whole window, or the button that makes it. Several share the room.
import { type ReactElement, useState } from "react";
import { Trash2, Workflow } from "lucide-react";
import type { ChartMaking, KeptChart } from "../../shared/agent-chart";
import { ChartViewer } from "./agent-chart/agent-chart";
import type { ChapterAccess } from "./chapter-maker-panel";
import { ChartMakerPanel } from "./chart-maker-panel";
import { notifyError, type Resource } from "./feedback";
import { ErrorNotice } from "./feedback-ui";
import { askPerson } from "./question";
import "./watch-flowcharts.css";

const madeAt = (at: string): string => {
  const when = new Date(at);
  const day = when.toDateString() === new Date().toDateString() ? "Today" : when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return `${day} at ${when.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

export function WatchFlowcharts({ charts, hidden, making, access, open, onOpen, onClose }: {
  charts: Resource<KeptChart[]>;
  hidden: boolean;
  /** Null until it is known how making one stands. */
  making: ChartMaking | null;
  access: ChapterAccess;
  /** The chart that covers the window. */
  open: string | null;
  onOpen: (chartId: string) => void;
  onClose: () => void;
}): ReactElement {
  const [removing, setRemoving] = useState<string | null>(null);
  const list = charts.data;
  const remove = async (chart: KeptChart) => {
    if (!(await askPerson({ title: "Delete this flow chart?", detail: `“${chart.shown.chart.title}” can’t be brought back. Making it again costs as much as it did.`, confirm: "Delete flow chart", danger: true }))) return;
    setRemoving(chart.id);
    try {
      await window.rolla.chartMaker.remove(chart.id);
      await charts.reload();
    } catch (error) { notifyError("Couldn’t delete the flow chart", error); }
    setRemoving(null);
  };
  return (
    <section className="watch-flowcharts" aria-label="Flow charts" hidden={hidden}>
      {charts.error !== null && !list && <ErrorNotice compact title="Couldn’t load the flow charts" error={charts.error} onRetry={() => void charts.reload()} />}
      {/* What a chart is, until one is asked for. */}
      {list?.length === 0 && making?.state === "idle" && (
        <div className="watch-flowcharts-empty">
          <Workflow size={36} aria-hidden="true" />
          <h2>See the whole system at a glance</h2>
          <p>A flow chart shows every position this instructional teaches, what you can do from it, and what your opponent can do about it. Press any of them to watch it being taught.</p>
        </div>
      )}
      {list && making && (!list.length || making.state !== "idle") && <ChartMakerPanel making={making} access={access} />}
      {list?.map((chart) => (
        <ChartViewer
          key={chart.id}
          shown={chart.shown}
          note={madeAt(chart.createdAt)}
          open={open === chart.id}
          onOpen={() => onOpen(chart.id)}
          onClose={onClose}
          tools={<button type="button" onClick={() => void remove(chart)} disabled={removing === chart.id} aria-label={`Delete the flow chart ${chart.shown.chart.title}`} title="Delete this flow chart"><Trash2 /></button>}
        />
      ))}
    </section>
  );
}
