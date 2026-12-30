// The state of making an instructional's flow chart, for its Flowcharts tab and for answers (chart-maker-panel.tsx shows it).
import { useEffect, useRef, useState } from "react";
import type { ChartMaking } from "../../shared/agent-chart";

/** Where the chart stands, kept current. `videos` changes with anything that decides whether one can be made. */
export function useChartMaking(instructionalId: string, videos: string): ChartMaking | null {
  const [making, setMaking] = useState<ChartMaking | null>(null);
  const changes = useRef(0);
  useEffect(() => window.rolla.chartMaker.onMaking((next) => {
    if (next.instructionalId !== instructionalId) return;
    changes.current++;
    setMaking(next);
  }), [instructionalId]);
  useEffect(() => {
    let live = true;
    const before = changes.current;
    window.rolla.chartMaker.making(instructionalId).then(
      // A change that came meanwhile is newer than this answer.
      (first) => { if (live && changes.current === before) setMaking(first); },
      (error: unknown) => console.warn("Checking on the flow chart failed", error),
    );
    return () => { live = false; };
  }, [instructionalId, videos]);
  return making?.instructionalId === instructionalId ? making : null;
}
