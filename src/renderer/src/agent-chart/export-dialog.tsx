// Exporting a chart, one question at a time. The first is what it is for: a picture to share is saved at once. Pages to print have
// more to them: what is on show or all of it, which starting positions, with or without pictures, and how the pages belong together.
// The last step saves a PDF for each way that is ticked.
import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, LoaderCircle, Workflow, X } from "lucide-react";
import type { ShownChart } from "../../../shared/agent-chart";
import type { PrintWay } from "../../../shared/chart-pages";
import { stillUrl } from "../../../shared/media-url";
import { count } from "../chart-words";
import type { PresenceState } from "../feedback";
import { ErrorNotice } from "../feedback-ui";
import { reportExport } from "../file-export";
import { useEscape } from "../use-escape";
import { engine } from "./engine";
import type { Part } from "./graph";
import { usePictures } from "./pictures";
import { ExampleFigure, LinkedFigure, PagesFigure, PictureFigure, SheetFigure } from "./print/figures";
import { drawPages, layPages, pagesOf, printable, type Printed } from "./print/pages";
import "./print/print.css";
import { fontsReady } from "./words";

/** What of the chart is on show where it is exported from. */
export interface OnShow { part: Part; loops: boolean; images: boolean; /** The chart's name with the part's. */ title: string }

type PrintStep = "scope" | "starts" | "pictures" | "layout";
type Step = "use" | PrintStep;
const NAMES: Record<PrintStep, string> = { scope: "What", starts: "Positions", pictures: "Pictures", layout: "Layout" };
const QUESTIONS: Record<Step, string> = { use: "What is the chart for?", scope: "What do you want to print?", starts: "Which starting positions do you want to print?", pictures: "Do you want pictures?", layout: "How do you want it printed?" };

interface Offer { name: string; words: string; figure: ReactElement }
const USES: Record<"share" | "print", Offer> = {
  share: { name: "Picture to share", words: "One picture of what you’re looking at, arranged as you have it. For a message or a post.", figure: <PictureFigure /> },
  print: { name: "Pages to print", words: "The chart laid out again for A4 paper, on pages or as one big sheet. For training or the wall.", figure: <PagesFigure /> },
};
const LOOKS: Record<"pictures" | "names", Offer> = {
  pictures: { name: "With pictures", words: "You see each position as well as its name.", figure: <ExampleFigure pictures /> },
  names: { name: "Names only", words: "The same chart without the pictures. Often a page or two shorter, and lighter on ink.", figure: <ExampleFigure pictures={false} /> },
};
const WAYS: Record<PrintWay, Offer> = {
  linked: { name: "Linked pages", words: "Each page makes sense on its own. A green card tells you which page and position to turn to next.", figure: <LinkedFigure /> },
  tiled: { name: "One big sheet", words: "All of it in one piece, for a wall or the floor. Trim the pages and tape them together in a grid.", figure: <SheetFigure /> },
};

/** How far along you are. A step that is done can be pressed to go back to it. */
function Tracker({ steps, now, onGo }: { steps: PrintStep[]; now: PrintStep; onGo: (step: PrintStep) => void }): ReactElement {
  const at = steps.indexOf(now);
  return (
    <nav aria-label="Steps">
      <ol className="print-steps">
        {steps.map((step, index) => (
          <li key={step} className={index < at ? "done" : index === at ? "now" : undefined} aria-current={index === at ? "step" : undefined}>
            {index < at
              ? <button type="button" onClick={() => onGo(step)} aria-label={`${NAMES[step]}, done. Go back to it`}><i><Check /></i>{NAMES[step]}</button>
              : <span><i>{index + 1}</i>{NAMES[step]}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A use of the chart. Pressing it goes on at once. */
function UseCard({ offer: { name, words, figure }, note, busy, disabled, onPick }: { offer: Offer; note: string; busy?: boolean; disabled?: boolean; onPick: () => void }): ReactElement {
  return (
    <button type="button" className="print-card" onClick={onPick} disabled={disabled} aria-busy={busy || undefined}>
      <span className="print-figure">{figure}</span>
      <span className="print-says">
        <strong>{name}</strong>
        <small>{busy && <LoaderCircle className="spin" />}{note}</small>
        <span>{words}</span>
      </span>
    </button>
  );
}

function Card({ kind, group, offer: { name, words, figure }, on, note, onChange }: { kind: "radio" | "checkbox"; group: string; offer: Offer; on: boolean; note?: string; onChange: () => void }): ReactElement {
  return (
    <label className="print-card">
      <span className="print-figure">{figure}</span>
      <span className="print-says">
        <input type={kind} name={group} checked={on} onChange={onChange} />
        <strong>{name}</strong>
        {note && <small>{note}</small>}
        <span>{words}</span>
      </span>
    </label>
  );
}

export function ExportDialog({ name, shown, onShow, onPicture, presence, onClose }: { name: string; shown: ShownChart; onShow: OnShow; /** Saves what is on show as a picture, and gives whether it was saved. Null while the positions’ pictures are on their way. */ onPicture: (() => Promise<boolean>) | null; presence: PresenceState; onClose: () => void }): ReactElement {
  useEscape(onClose, presence !== "exiting");
  const { part, loops } = onShow;
  const whole = useMemo(() => printable(shown, { of: "all" }, loops), [shown, loops]);
  const seen = useMemo(() => (part.of === "all" ? whole : printable(shown, part, loops)), [shown, part, loops, whole]);
  // What is on show is what is printed, unless all of the chart is asked for.
  const [full, setFull] = useState(part.of === "all");
  const { graph, walk, about } = full ? whole : seen;
  const printing: PrintStep[] = [
    ...(part.of === "all" ? [] : ["scope" as const]),
    // A chart with one start has nothing to choose there.
    ...(full && walk.starts.length > 1 ? ["starts" as const] : []),
    "pictures", "layout",
  ];
  const steps: Step[] = ["use", ...printing];
  const [step, setStep] = useState<Step>("use");
  const [starts, setStarts] = useState<ReadonlySet<string>>(() => new Set(whole.starts));
  const [pictured, setPictured] = useState(onShow.images);
  const [ways, setWays] = useState<ReadonlySet<PrintWay>>(() => new Set<PrintWay>(["linked", "tiled"]));
  const [saving, setSaving] = useState(false);

  // Going on or back, the new step is read out and the keyboard goes on from its top.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [step]);
  const turn = <T,>(set: ReadonlySet<T>, item: T): ReadonlySet<T> => { const next = new Set(set); if (!next.delete(item)) next.add(item); return next; };

  // ---------- The pages ----------

  const { pictures, loading } = usePictures(shown, pictured);
  const waiting = pictured && loading;
  const chosen = full ? whole.starts.filter((id) => starts.has(id)) : seen.starts;
  const title = full ? name : onShow.title;
  const seenName = part.of === "all" ? null : `${part.of === "after" ? "Everything from" : "In and out of"} ${seen.walk.nodes.get(part.id)!.name || "a position"}`;
  const key = JSON.stringify([full, chosen, pictured]);
  // Kept, so that going back and forth costs nothing.
  const laid = useRef(new Map<string, Promise<Printed>>());
  const lay = (): Promise<Printed> => {
    const before = laid.current.get(key);
    if (before) return before;
    const make = async () => {
      const [credit] = await Promise.all([window.rolla.diagrams.credit(Object.values(shown.videos).map((video) => video.id)), fontsReady()]);
      // A picture that couldn’t be made leaves its position without one.
      const stills = pictured ? new Map([...pictures].filter((entry): entry is [string, string] => entry[1] !== null)) : null;
      return layPages(engine(), { graph, walk, starts: chosen, about, title: name, heading: full ? null : seenName, credit, pictures: stills });
    };
    const pages = make();
    laid.current.set(key, pages);
    pages.catch(() => laid.current.delete(key));
    return pages;
  };
  const [ready, setReady] = useState<{ key: string; pages: Record<PrintWay, number> } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (step !== "layout" || waiting) return;
    let stopped = false;
    setError(null);
    lay().then(
      (printed) => { if (!stopped) setReady({ key, pages: { linked: pagesOf(printed, "linked").length, tiled: pagesOf(printed, "tiled").length } }); },
      (reason: unknown) => { if (!stopped) setError(reason ?? new Error("The pages couldn’t be laid out.")); },
    );
    return () => { stopped = true; };
  }, [step, key, waiting, attempt]); // `key` holds everything the pages are made from
  const pages = ready?.key === key ? ready.pages : null;

  const save = async () => {
    const wanted = (["linked", "tiled"] as const).filter((way) => ways.has(way));
    setSaving(true);
    const saved = await reportExport("PDF", title, async () => window.rolla.diagrams.exportChartPages(title, await drawPages(await lay(), wanted)), () => void save(), wanted.length);
    setSaving(false);
    if (saved) onClose();
  };
  const savePicture = async () => {
    setSaving(true);
    const saved = await onPicture!();
    setSaving(false);
    if (saved) onClose();
  };

  // ---------- The steps ----------

  const at = steps.indexOf(step);
  const on = step === "starts" ? starts.size > 0 : step !== "layout" || ways.size > 0;
  const next = () => { if (step === "layout") void save(); else setStep(steps[at + 1]); };
  const working = step === "layout" && error === null && !pages;
  const action = step !== "layout" ? "Next" : !ways.size ? "Pick at least one" : saving ? "Saving…" : ways.size > 1 ? `Save ${ways.size} PDFs` : "Save PDF";
  const question = <h2 ref={heading} tabIndex={-1}>{QUESTIONS[step]}</h2>;
  const stateOf = (id: string) => shown.chart.states.find((state) => state.id === id);

  return createPortal(
    <div className="modal-backdrop chart-details-backdrop" data-presence={presence} onMouseDown={onClose} onKeyDown={(event) => event.stopPropagation()}>
      <form className="modal print-dialog" role="dialog" aria-modal="true" aria-label={`Export ${name}`} tabIndex={-1} onMouseDown={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); if (on && !saving && !working && !error) next(); }}>
        <header>
          {step === "use" ? question : <Tracker steps={printing} now={step} onGo={setStep} />}
          <button type="button" className="label-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        {step === "use" ? (
          <div className="print-cards">
            <UseCard offer={USES.share} note={!onPicture ? "Getting the pictures…" : saving ? "Saving…" : "PNG"} busy={!onPicture || saving} disabled={!onPicture || saving} onPick={() => void savePicture()} />
            <UseCard offer={USES.print} note="PDF" disabled={saving} onPick={next} />
          </div>
        ) : question}
        {step === "scope" && part.of !== "all" && (
          <div className="print-starts">
            {[false, true].map((all) => {
              const still = all ? null : stateOf(part.id)?.picture;
              const video = still && shown.videos[still.video];
              const positions = (all ? whole : seen).graph.nodes.filter((node) => node.kind === "state").length;
              return (
                <label key={String(all)}>
                  <input type="radio" name="scope" checked={full === all} onChange={() => setFull(all)} />
                  <span className="print-still">{all ? <Workflow aria-hidden="true" /> : video && <img src={stillUrl(video.id, still.at * 1000, true)} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}</span>
                  <span><strong>{all ? "Full chart" : seenName}</strong><small>{all ? count(positions, "position") : `What you’re looking at · ${count(positions, "position")}`}</small></span>
                </label>
              );
            })}
          </div>
        )}
        {step === "starts" && (
          <div className="print-starts">
            {walk.starts.map((id) => {
              const still = stateOf(id)?.picture;
              const video = still && shown.videos[still.video];
              const leads = walk.reachable([id]).length - 1;
              return (
                <label key={id}>
                  <input type="checkbox" checked={starts.has(id)} onChange={() => setStarts(turn(starts, id))} />
                  <span className="print-still">{video && <img src={stillUrl(video.id, still.at * 1000, true)} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}</span>
                  <span><strong>{walk.nodes.get(id)!.name || "Without a name"}</strong><small>{leads ? `Leads to ${count(leads, "position")}` : "Leads nowhere yet"}</small></span>
                </label>
              );
            })}
          </div>
        )}
        {step === "pictures" && (
          <div className="print-cards">
            {(["pictures", "names"] as const).map((look) => <Card key={look} kind="radio" group="look" offer={LOOKS[look]} on={pictured === (look === "pictures")} onChange={() => setPictured(look === "pictures")} />)}
          </div>
        )}
        {step === "layout" && <>
          <div className={pictured ? "print-cards" : "print-cards plain"}>
            {(["linked", "tiled"] as const).map((way) => <Card key={way} kind="checkbox" group="way" offer={WAYS[way]} on={ways.has(way)} note={pages ? count(pages[way], "page") : undefined} onChange={() => setWays(turn(ways, way))} />)}
          </div>
          {error !== null && <ErrorNotice compact title="The pages couldn’t be laid out" error={error} onRetry={() => setAttempt(attempt + 1)} />}
        </>}
        {step !== "use" && <footer>
          {step === "starts" && walk.starts.length > 3 && <button type="button" className="label-secondary print-all" onClick={() => setStarts(new Set(starts.size ? [] : walk.starts))}>{starts.size ? "Untick all" : "Tick all"}</button>}
          {working && <p role="status"><LoaderCircle className="spin" /> {waiting ? "Getting the pictures…" : "Working out the pages…"}</p>}
          {at > 0 && <button type="button" className="label-secondary" onClick={() => setStep(steps[at - 1])} disabled={saving}>Back</button>}
          <button type="submit" className="new" disabled={!on || saving || working || error !== null} aria-busy={saving || undefined}>{saving && <LoaderCircle className="spin" />} {action}</button>
        </footer>}
      </form>
    </div>,
    document.body,
  );
}
