// Asking for a change to a chart, in the reader's own words, under the chart itself.
import { type FormEvent, type ReactElement, useContext, useEffect, useState } from "react";
import { ArrowUp, Check, LoaderCircle, PencilLine, Undo2 } from "lucide-react";
import type { ChartUpdate } from "../../shared/types";
import { ChartOwnerContext } from "./chart-owner";
import { ipcErrorMessage } from "./ui-helpers";

export function ChartAsk({ source, inside, changes, onChanged }: {
  /** The drawing's source as it stands in its text. */
  source: string;
  /** The name of the system on show. */
  inside: string | null;
  /** What the reader has asked for before, oldest first. */
  changes: string[];
  onChanged: (update: ChartUpdate) => void;
}): ReactElement | null {
  const held = useContext(ChartOwnerContext);
  const index = held?.sources.indexOf(source) ?? -1;
  const id = held?.owner.id;
  const [request, setRequest] = useState("");
  const [working, setWorking] = useState<"change" | "undo" | null>(null);
  const [status, setStatus] = useState("");
  const [said, setSaid] = useState<{ text: string; kind: "done" | "refused" } | null>(null);
  useEffect(() => window.rolla.charts?.onStatus((event) => { if (event.id === id && event.index === index) setStatus(event.status); }), [id, index]);
  if (!held || index < 0) return null;

  const run = async (kind: "change" | "undo", make: () => Promise<ChartUpdate>) => {
    setWorking(kind);
    setStatus(kind === "change" ? "Reading your request" : "");
    setSaid(null);
    try {
      const update = await make();
      if (kind === "change") setRequest("");
      setSaid({ text: update.did, kind: "done" });
      onChanged(update);
    } catch (reason) {
      setSaid({ text: ipcErrorMessage(reason), kind: "refused" });
    } finally {
      setWorking(null);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!request.trim() || working) return;
    void run("change", () => window.rolla.charts.change(held.owner, index, request.trim(), inside));
  };
  const last = changes.at(-1);
  return (
    <div className="chart-ask" data-working={working ?? undefined}>
      {(said || last) && !working && (
        <p className={`chart-ask-said${said ? ` ${said.kind}` : ""}`} role="status">
          {said?.kind === "refused" ? null : said ? <Check /> : <PencilLine />}
          <span>{said ? said.text : <>{changes.length === 1 ? "Changed the way you asked: " : `${changes.length} changes you asked for, last: `}<q>{last}</q></>}</span>
          {last && said?.kind !== "refused" && (
            <button type="button" onClick={() => void run("undo", () => window.rolla.charts.undo(held.owner, index))}><Undo2 /> Undo</button>
          )}
        </p>
      )}
      <form onSubmit={submit}>
        {working ? <LoaderCircle className="spin" aria-hidden="true" /> : <PencilLine aria-hidden="true" />}
        {working ? (
          <span className="chart-ask-status" role="status">{working === "undo" ? "Taking it back" : status}…</span>
        ) : (
          <input
            value={request}
            onChange={(event) => setRequest(event.target.value)}
            maxLength={600}
            aria-label="Change this chart"
            placeholder={inside ? `Change ${inside}: add what you do, go deeper, leave something out` : "Change this chart: add what you do, go deeper, leave something out"}
          />
        )}
        <button type="submit" disabled={!request.trim() || working !== null} aria-label="Change the chart" title="Change the chart"><ArrowUp /></button>
      </form>
    </div>
  );
}
