// The button that makes a flow chart, in the Flowcharts tab and in an answer: what it takes, how far it is, and why it stands
// still (src/shared/agent-chart.ts has the wording). The finished chart joins the list.
import { useState, type ReactElement } from "react";
import { LoaderCircle, Workflow } from "lucide-react";
import { untilRetry } from "../../shared/activity";
import { CHART_PAUSE_ACTION, chartNeedsAccess, chartOfferText, chartTitle, chartQuestion, STEP_PROGRESS, type ChartMaking } from "../../shared/agent-chart";
import { dollarsText } from "../../shared/chapter-maker";
import type { ChapterAccess } from "./chapter-maker-panel";
import { notifyError } from "./feedback";
import { askPerson } from "./question";
import { useNow } from "./youtube-imports";
import "./chart-maker-panel.css";

export function ChartMakerPanel({ making, access, of }: {
  making: ChartMaking;
  access: ChapterAccess;
  /** The instructional's title, where it is not clear from the page. */
  of?: string;
}): ReactElement {
  const { instructionalId, state, pause, message, retryAt } = making;
  const [busy, setBusy] = useState(false);
  const now = useNow(state === "waiting");
  const run = (work: Promise<unknown>, failure: string) => {
    setBusy(true);
    void work.catch((error: unknown) => notifyError(failure, error)).finally(() => setBusy(false));
  };
  const start = async () => {
    const question = access.ready ? chartQuestion(making, access.payer) : null;
    if (question && !(await askPerson({ title: question.title, detail: question.message, confirm: "Make the flow chart" }))) return;
    // Asked for now, so without AI it begins by itself once that is set up.
    await window.rolla.chartMaker.make(instructionalId);
    if (!access.ready) access.onSetUp();
  };
  const resume = () => run(window.rolla.chartMaker.resume(instructionalId), "Couldn’t continue the flow chart");
  const stop = async () => {
    if (state !== "failed" && !(await askPerson({ title: "Stop making the flow chart?", detail: "What is done so far is lost, and what it cost is not given back.", confirm: "Stop it" }))) return;
    await window.rolla.chartMaker.stop(instructionalId);
  };

  if (state === "idle") return (
    <button type="button" className="make-chart" disabled={busy || making.notReady !== null} onClick={() => run(start(), "Couldn’t start the flow chart")}>
      <Workflow size={18} aria-hidden="true" />
      <span>
        <strong>{of ? `Make the flow chart of “${of}”` : "Make the flow chart"}</strong>
        <small>{making.notReady ?? chartOfferText(making, access.payer)}</small>
      </span>
    </button>
  );
  const text = state === "waiting" && retryAt !== null ? `${message} Rolla tries again ${untilRetry(retryAt, now)}.`
    : state === "working" ? `It takes about ${making.minutes} minutes. You can keep watching, or close the window: it carries on.`
      : pause === "own-key" ? `${message} That is ${dollarsText(making.leftMicros)}.`
        : message ?? "It didn’t work.";
  return (
    <section className={`making-chart ${state}`} aria-label="The flow chart">
      <p className="making-chart-title" role="status">
        {state === "working" ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <Workflow size={16} aria-hidden="true" />}
        <strong>{chartTitle(making)}</strong>
        {state === "paused" && pause
          ? <button type="button" className="primary" disabled={busy} onClick={chartNeedsAccess(making) ? access.onSetUp : resume}>{CHART_PAUSE_ACTION[pause]}</button>
          : state !== "working" && <button type="button" disabled={busy} onClick={resume}>{state === "waiting" ? "Try now" : "Try again"}</button>}
        <button type="button" className="quiet" disabled={busy} onClick={() => run(stop(), "Couldn’t stop it")}>{state === "failed" ? "Dismiss" : "Stop"}</button>
      </p>
      {state === "working" && making.step && (
        <div className="making-chart-bar" role="progressbar" aria-label="How far it is" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(STEP_PROGRESS[making.step] * 100)}>
          <i style={{ width: `${STEP_PROGRESS[making.step] * 100}%` }} />
        </div>
      )}
      <p className="making-chart-text">{text}</p>
    </section>
  );
}
