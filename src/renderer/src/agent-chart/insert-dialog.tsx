// Bringing another chart into the one being edited: which one, and which of the boxes that are in both
// are to be one box.
import { type ReactElement, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, LoaderCircle, Search, Workflow, X } from "lucide-react";
import { normalizeLabelText } from "../../../shared/labels";
import type { ShownChart } from "../../../shared/agent-chart";
import { count, madeFrom, pictureOf } from "../chart-words";
import { notifyError, type PresenceState, useResource } from "../feedback";
import { ErrorNotice, LoadingRegion, Skeleton } from "../feedback-ui";
import { useEscape } from "../use-escape";
import { type Arranged, arrange, tidied } from "./arrange";
import { type Piece, pieceOf, type Twin, twinsOf } from "./edit";
import { engine } from "./engine";
import { fontsReady } from "./words";

/** Another chart, whole, where its boxes are in it, and which of them become a box that is here. */
export interface Inserted { piece: Piece; from: Arranged; joins: ReadonlyMap<string, string> }
interface Row { id: string; title: string; about: string; picture: string | null; read: () => Promise<ShownChart | null> }

function ChartRow({ row, busy, disabled, onChoose }: { row: Row; busy: boolean; disabled: boolean; onChoose: () => void }): ReactElement {
  const [failed, setFailed] = useState(false);
  return (
    <li>
      <button type="button" onClick={onChoose} disabled={disabled}>
        <span className="chart-insert-picture">{busy ? <LoaderCircle className="spin" /> : row.picture && !failed ? <img src={row.picture} alt="" loading="lazy" onError={() => setFailed(true)} /> : <Workflow aria-hidden="true" />}</span>
        <span><strong>{row.title}</strong><small>{row.about}</small></span>
      </button>
    </li>
  );
}

export function InsertDialog({ id, here, presence, onInsert, onClose }: {
  /** The chart being edited, which is not in the list. */
  id: string;
  here: ShownChart;
  presence: PresenceState;
  onInsert: (inserted: Inserted) => void;
  onClose: () => void;
}): ReactElement {
  useEscape(onClose, presence !== "exiting");
  const mine = useResource(() => window.rolla.myCharts.list(), []);
  const rollas = useResource(() => window.rolla.myCharts.rollas(), []);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [chosen, setChosen] = useState<{ title: string; piece: Piece; from: Arranged; twins: Twin[] } | null>(null);
  const [apart, setApart] = useState<ReadonlySet<string>>(new Set());

  const wanted = normalizeLabelText(query);
  const lists: Array<{ name: string; from: typeof mine | typeof rollas; rows: Row[] | undefined }> = [
    { name: "Your charts", from: mine, rows: mine.data?.filter((chart) => chart.id !== id).map((chart) => ({ id: chart.id, title: chart.name, about: count(chart.positions, "position"), picture: pictureOf(chart), read: () => window.rolla.myCharts.get(chart.id) })) },
    { name: "Made by Rolla", from: rollas, rows: rollas.data?.charts.map((chart) => ({ id: chart.ref, title: chart.title, about: `${count(chart.positions, "position")} · ${madeFrom(chart)}`, picture: pictureOf(chart), read: () => window.rolla.myCharts.rollaChart(chart.ref) })) },
  ];
  const found = lists.map((list) => ({ ...list, rows: list.rows?.filter((row) => !wanted || [row.title, row.about].some((words) => normalizeLabelText(words).includes(wanted))) }));
  const ready = lists.every((list) => list.rows);
  const none = ready && found.every((list) => !list.rows?.length);

  const choose = async (row: Row) => {
    setBusy(row.id);
    try {
      const shown = await row.read();
      if (!shown) throw new Error("It may have been deleted.");
      await fontsReady();
      const from = arrange(shown.drawing ? shown : await tidied(engine(), shown, here.drawing?.direction ?? "DOWN"));
      const piece = pieceOf(from.shown, new Set(from.graph.nodes.map((node) => node.id)));
      if (!piece) throw new Error("There is nothing in it.");
      const twins = twinsOf(here, piece);
      if (twins.length) { setApart(new Set()); setChosen({ title: row.title, piece, from, twins }); } else onInsert({ piece, from, joins: new Map() });
    } catch (error) { notifyError(`Couldn’t insert “${row.title}”`, error); }
    setBusy(null);
  };
  const turn = (twin: Twin) => setApart((before) => { const next = new Set(before); if (!next.delete(twin.id)) next.add(twin.id); return next; });

  return createPortal(
    <div className="modal-backdrop chart-details-backdrop" data-presence={presence} onMouseDown={onClose} onKeyDown={(event) => event.stopPropagation()}>
      <div className="modal chart-insert" role="dialog" aria-modal="true" aria-label="Insert a chart" onMouseDown={(event) => event.stopPropagation()}>
        <header className="label-editor-header">
          {chosen
            ? <div><h2>{chosen.twins.length === 1 ? "One box is in both charts" : `${chosen.twins.length} boxes are in both charts`}</h2><p>Ticked, the two become one: yours stays as it is, and the arrows of both lead to it.</p></div>
            : <div><h2>Insert a chart</h2><p>It is put beside what you have, and stays as it is where it came from.</p></div>}
          <button type="button" className="label-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        {chosen ? <>
          <ul className="chart-insert-list twins">
            {chosen.twins.map((twin) => (
              <li key={twin.id}><label><input type="checkbox" checked={!apart.has(twin.id)} onChange={() => turn(twin)} /><span>{twin.name}</span></label></li>
            ))}
          </ul>
          <footer className="chart-details-actions">
            <button type="button" className="label-secondary" onClick={() => setChosen(null)}><ArrowLeft size={15} /> Back</button>
            <button type="button" className="new" autoFocus onClick={() => onInsert({ piece: chosen.piece, from: chosen.from, joins: new Map(chosen.twins.filter((twin) => !apart.has(twin.id)).map((twin) => [twin.id, twin.here])) })}><Check /> Insert “{chosen.title}”</button>
          </footer>
        </> : <>
          <label className="label-search"><Search size={15} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search flow charts" aria-label="Search flow charts" /></label>
          <div className="chart-insert-lists">
            {found.map(({ name, from, rows }) => <section key={name} aria-label={name}>
              {from.error !== null && <ErrorNotice compact title={`Couldn’t load “${name}”`} error={from.error} onRetry={() => void from.reload()} retrying={from.loading} />}
              {(!rows || rows.length > 0) && from.error === null && <h3>{name}</h3>}
              {!rows && from.error === null && <LoadingRegion label="Loading the charts"><Skeleton height={56} radius={10} /></LoadingRegion>}
              <ul className="chart-insert-list">{rows?.map((row) => <ChartRow key={row.id} row={row} busy={busy === row.id} disabled={busy !== null} onChoose={() => void choose(row)} />)}</ul>
            </section>)}
            {none && <p>{wanted ? "No other chart matches." : "There is no other chart to insert yet."}</p>}
          </div>
        </>}
      </div>
    </div>,
    document.body,
  );
}
