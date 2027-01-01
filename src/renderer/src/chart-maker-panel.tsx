// The button that makes a flow chart, in the Flowcharts tab and in an answer: what it takes, how far it is, and why it stands
// still (src/shared/agent-chart.ts has the wording). The finished chart joins the list.
import { useId, useState, type ReactElement } from "react";
import { LoaderCircle, Workflow } from "lucide-react";
import { untilRetry } from "../../shared/activity";
import { CHART_PAUSE_ACTION, chartNeedsAccess, chartOfferText, chartTitle, chartQuestion, CHART_SENDS, STEP_PROGRESS, STEP_TEXT, type ChartMaking } from "../../shared/agent-chart";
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
  const terms = useId();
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
    <div className="make-chart">
      <button type="button" disabled={busy || making.notReady !== null} aria-describedby={terms} onClick={() => run(start(), "Couldn’t start the flow chart")}>
        <Workflow size={19} aria-hidden="true" />
        <span>{of ? `Make the flow chart of “${of}”` : "Make the flow chart"}</span>
      </button>
      <p id={terms}>{making.notReady ?? <>{chartOfferText(making, access.payer)}<small>{CHART_SENDS}</small></>}</p>
    </div>
  );
  const text = state === "waiting" && retryAt !== null ? `${message} Rolla tries again ${untilRetry(retryAt, now)}.`
    : state === "working" ? `It takes about ${making.minutes} minutes. You can keep watching, or close the window: it carries on.`
      : pause === "own-key" ? `${message} That is ${dollarsText(making.leftMicros)}.`
        : message ?? "It didn’t work.";
  const progress = making.step ? Math.round(STEP_PROGRESS[making.step] * 100) : 0;
  const end = <button type="button" disabled={busy} onClick={() => run(stop(), "Couldn’t stop it")}>{state === "failed" ? "Dismiss" : "Stop"}</button>;
  return (
    <section className={`making-chart ${state}`} aria-label="The flow chart">
      <div className="making-chart-title">
        {state === "working" ? <LoaderCircle className="spin" size={22} aria-hidden="true" /> : <Workflow size={22} aria-hidden="true" />}
        <p role="status">
          <strong>{chartTitle({ ...making, step: null })}</strong>
          {state === "working" && <span>{making.step ? STEP_TEXT[making.step] : "Waiting to start"}</span>}
        </p>
        {state === "working" && end}
      </div>
      {state === "working" && (
        <div className="making-chart-bar" role="progressbar" aria-label="How far it is" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <i style={{ width: `${progress}%` }} />
        </div>
      )}
      <p className="making-chart-text">{text}</p>
      {state !== "working" && (
        <div className="making-chart-actions">
          {state === "paused" && pause
            ? <button type="button" className="primary" disabled={busy} onClick={chartNeedsAccess(making) ? access.onSetUp : resume}>{CHART_PAUSE_ACTION[pause]}</button>
            : <button type="button" disabled={busy} onClick={resume}>{state === "waiting" ? "Try now" : "Try again"}</button>}
          {end}
        </div>
      )}
    </section>
  );
}
