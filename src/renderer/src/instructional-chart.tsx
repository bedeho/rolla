// An instructional's flow chart in an answer: the card of its latest one, or, until it has one, the button
// that makes it and how far that is. The answer names the instructional alone, so it is never out of date.
import { type ReactElement, useContext, useEffect, useState } from "react";
import type { Instructional } from "../../shared/types";
import { ChartViewer } from "./agent-chart/agent-chart";
import { ChartMakerPanel } from "./chart-maker-panel";
import { useChartMaking } from "./chart-making";
import { ChartAccessContext, ChartTabContext } from "./chart-tab";
import { DiagramSkeleton } from "./diagram-skeleton";
import { useResource } from "./feedback";
import { ErrorNotice } from "./feedback-ui";

export function InstructionalChart({ id, instructional }: { id: string; instructional: Instructional | undefined }): ReactElement | null {
  const access = useContext(ChartAccessContext);
  const openTab = useContext(ChartTabContext);
  const [open, setOpen] = useState(false);
  const charts = useResource(() => window.rolla.chartMaker.charts(id), [id]);
  const making = useChartMaking(id, "");
  const { reload } = charts;
  useEffect(() => { if (making?.made) void reload(); }, [making, reload]);

  if (!instructional) return <p className="chart-gone">This flow chart’s instructional is no longer in your library.</p>;
  if (charts.error !== null && !charts.data) return <ErrorNotice compact title="Couldn’t load the flow chart" error={charts.error} onRetry={() => void reload()} />;
  if (!charts.data || !making || !access) return <div className="diagram-shell"><DiagramSkeleton label="Loading the flow chart" height={150} /></div>;
  const [latest] = charts.data;
  if (!latest) return <div className="chart-to-make"><ChartMakerPanel making={making} access={access} of={instructional.title} /></div>;
  const show = () => {
    if (!openTab) setOpen(true);
    // Deleted from the tab since it was shown here.
    else if (!openTab(latest.id)) void reload();
  };
  return <ChartViewer key={latest.id} shown={latest.shown} open={open} onOpen={show} onClose={() => setOpen(false)} />;
}
