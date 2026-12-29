// The Flowcharts page: the charts someone made their own, and under them every chart Rolla made, each of
// which can be copied.
import { type ReactElement, type ReactNode, useEffect, useMemo, useState } from "react";
import { CopyPlus, Pencil, Plus, Search, Tags, Trash2, Workflow } from "lucide-react";
import { matchesLabelFilter, normalizeLabelText } from "../../shared/labels";
import { mediaUrl, stillUrl } from "../../shared/media-url";
import type { MyChart, RollaChart } from "../../shared/my-chart";
import type { LabelDefinition } from "../../shared/types";
import { ChartViewer } from "./agent-chart/agent-chart";
import { blankChart } from "./agent-chart/edit";
import { ChartEditor } from "./agent-chart/editor";
import { storeMoves } from "./agent-chart/remembered";
import type { CopyChart } from "./chart-copy";
import { ChartDetailsDialog } from "./chart-details-dialog";
import { notifyError, type Resource, useLastDefined, usePresence, useResource } from "./feedback";
import { ErrorNotice, LoadingRegion, Skeleton } from "./feedback-ui";
import { LabelChip } from "./labels";
import type { LabelState } from "./label-state";
import { askPerson } from "./question";
import { date } from "./ui-helpers";
import "./flowcharts.css";

const count = (many: number, one: string) => `${many} ${one}${many === 1 ? "" : "s"}`;
const FROM: Record<RollaChart["from"]["kind"], string> = { instructional: "From", conversation: "From the conversation", diagram: "Saved diagram" };

function ChartTile({ title, picture, about, labels = [], tools, onOpen }: {
  title: string;
  /** Its cover, or a moment of its first position. */
  picture: string | null;
  about: string;
  labels?: LabelDefinition[];
  tools: ReactNode;
  onOpen: () => void;
}): ReactElement {
  // A video that is gone, or not on this computer, has no picture to give.
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <article className="flowchart-tile">
      <div className="flowchart-tile-picture">
        {picture && failed !== picture ? <img src={picture} alt="" loading="lazy" onError={() => setFailed(picture)} /> : <Workflow aria-hidden="true" />}
      </div>
      <div className="flowchart-tile-words">
        <h3 title={title}>{title}</h3>
        <p title={about}>{about}</p>
        {labels.length > 0 && <div className="flowchart-tile-labels">{labels.map((label) => <LabelChip key={label.id} label={label} compact />)}</div>}
      </div>
      <button type="button" className="flowchart-tile-open" onClick={onOpen} aria-label={`Open ${title}`} />
      <div className="flowchart-tile-tools">{tools}</div>
    </article>
  );
}

const TilesLoading = ({ label }: { label: string }): ReactElement => (
  <LoadingRegion label={label} className="flowchart-grid">
    {[0, 1, 2].map((index) => <Skeleton key={index} height={240} radius={14} />)}
  </LoadingRegion>
);

export function Flowcharts({ charts, labels, request, onRequestHandled, onCopy }: {
  charts: Resource<MyChart[]>;
  labels: LabelState;
  /** A chart of the person's own to edit, such as one just made. */
  request: string | null;
  onRequestHandled: () => void;
  onCopy: CopyChart;
}): ReactElement {
  const rollas = useResource(() => window.rolla.myCharts.rollas(), []);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string[]>([]);
  const [open, setOpen] = useState<{ mine: boolean; id: string; edit?: boolean } | null>(null);
  /** How often a chart was edited while this page is open: what is shown of it is then drawn afresh. */
  const [edits, setEdits] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<MyChart | null>(null);
  const dialog = usePresence(editing !== null);
  const edited = useLastDefined(editing);

  useEffect(() => {
    if (!request) return;
    setOpen({ mine: true, id: request, edit: true });
    onRequestHandled();
  }, [request, onRequestHandled]);

  const read = async ({ mine, id }: { mine: boolean; id: string }) => {
    const shown = await (mine ? window.rolla.myCharts.get(id) : window.rolla.myCharts.rollaChart(id));
    if (!shown) throw new Error("It may have been deleted.");
    return shown;
  };
  const opened = useResource(async () => ({ ...open!, shown: await read(open!) }), [open?.id], { enabled: open !== null });
  useEffect(() => {
    if (!open || opened.error === null) return;
    notifyError("Couldn’t open the flow chart", opened.error);
    setOpen(null);
  }, [open, opened.error]);

  // ---------- What is listed ----------

  const all = charts.data;
  const used = useMemo(() => {
    const ids = new Set(all?.flatMap((chart) => chart.labelIds));
    return [...ids].flatMap((id) => labels.byId.get(id) ?? []).sort((a, b) => a.name.localeCompare(b.name));
  }, [all, labels.byId]);
  const selected = filter.filter((id) => used.some((label) => label.id === id));
  const wanted = normalizeLabelText(query);
  const said = (...words: string[]) => !wanted || words.some((word) => normalizeLabelText(word).includes(wanted));
  const labelsOf = (chart: MyChart) => chart.labelIds.flatMap((id) => labels.byId.get(id) ?? []);
  const mine = all?.filter((chart) => said(chart.name, ...labelsOf(chart).map((label) => label.name)) && matchesLabelFilter(new Set(chart.labelIds), selected, (id) => labels.byId.get(id)?.kind));
  const theirs = rollas.data?.charts.filter((chart) => said(chart.title, chart.from.title));

  // ---------- What can be done ----------

  const copy = async (id: string, isMine: boolean, like?: MyChart) => {
    setBusy(id);
    try { await onCopy(await read({ mine: isMine, id }), isMine ? id : undefined, like); } catch (error) { notifyError("Couldn’t copy the flow chart", error); }
    setBusy(null);
  };
  const remove = async (chart: MyChart) => {
    if (!(await askPerson({ title: `Delete “${chart.name}”?`, detail: "Your copy can’t be brought back. The chart it was made from stays.", confirm: "Delete flow chart", danger: true }))) return;
    setBusy(chart.id);
    try {
      await window.rolla.myCharts.remove(chart.id);
      storeMoves(chart.id, {});
      await charts.reload();
    } catch (error) { notifyError(`Couldn’t delete “${chart.name}”`, error); }
    setBusy(null);
  };
  /** Away from the editor, to look at the chart or back to the page. */
  const leaveEditor = async (next: typeof open) => {
    await Promise.all([charts.reload(), next ? opened.reload() : undefined]);
    setEdits((count) => count + 1);
    setOpen(next);
  };
  const current = opened.data;
  const ownOpen = current?.mine ? all?.find((chart) => chart.id === current.id) : undefined;

  return (
    <section className="flowcharts">
      <header className="flowcharts-header">
        <div>
          <h1>Flowcharts</h1>
          <p>The charts you made your own, and every chart Rolla has made for you.</p>
        </div>
        <div className="flowcharts-tools">
          <label className="label-search">
            <Search size={15} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search flow charts" aria-label="Search flow charts" />
          </label>
          <button type="button" className="new" onClick={() => void onCopy(blankChart())}><Plus size={16} /> New chart</button>
        </div>
      </header>

      <section aria-labelledby="my-charts">
        <h2 id="my-charts">Your charts</h2>
        {used.length > 0 && (
          <div className="flowcharts-filter" role="group" aria-label="Show only charts with these labels">
            {used.map((label) => <LabelChip key={label.id} label={label} selected={selected.includes(label.id)} onClick={() => setFilter(selected.includes(label.id) ? selected.filter((id) => id !== label.id) : [...selected, label.id])} />)}
            {selected.length > 0 && <button type="button" className="selected-labels-clear" onClick={() => setFilter([])}>Clear labels</button>}
          </div>
        )}
        {charts.error !== null && <ErrorNotice compact title="Couldn’t load your flow charts" error={charts.error} onRetry={() => void charts.reload()} retrying={charts.loading} />}
        {!all && charts.error === null && <TilesLoading label="Loading your flow charts" />}
        {all?.length === 0 && <p className="flowcharts-empty">None yet. Press <strong>Edit a copy</strong> on any chart Rolla made, or begin a new one.</p>}
        {all && all.length > 0 && mine?.length === 0 && <p className="flowcharts-empty">None of your charts match.</p>}
        <div className="flowchart-grid">
          {mine?.map((chart) => (
            <ChartTile
              key={chart.id}
              title={chart.name}
              picture={chart.cover ? mediaUrl(chart.cover.path) : chart.still && stillUrl(chart.still.videoId, chart.still.atMs, true)}
              about={`${count(chart.positions, "position")} · changed ${date(chart.updatedAt)}`}
              labels={labelsOf(chart)}
              onOpen={() => setOpen({ mine: true, id: chart.id })}
              tools={<>
                <button type="button" onClick={() => setOpen({ mine: true, id: chart.id, edit: true })} aria-label={`Edit ${chart.name}`} title="Edit"><Pencil /></button>
                <button type="button" onClick={() => setEditing(chart)} aria-label={`Change the name, cover and labels of ${chart.name}`} title="Name, cover and labels"><Tags /></button>
                <button type="button" onClick={() => void copy(chart.id, true, chart)} disabled={busy === chart.id} aria-label={`Duplicate ${chart.name}`} title="Duplicate"><CopyPlus /></button>
                <button type="button" onClick={() => void remove(chart)} disabled={busy === chart.id} aria-label={`Delete ${chart.name}`} title="Delete"><Trash2 /></button>
              </>}
            />
          ))}
        </div>
      </section>

      <section aria-labelledby="rolla-charts">
        <h2 id="rolla-charts">Made by Rolla</h2>
        {rollas.error !== null && <ErrorNotice compact title="Couldn’t load the charts Rolla made" error={rollas.error} onRetry={() => void rollas.reload()} retrying={rollas.loading} />}
        {!rollas.data && rollas.error === null && <TilesLoading label="Loading the charts Rolla made" />}
        {rollas.data?.charts.length === 0 && <p className="flowcharts-empty">None yet. Ask for a flow chart in a conversation, or make one of a whole instructional beside its player.</p>}
        {rollas.data && rollas.data.charts.length > 0 && theirs?.length === 0 && <p className="flowcharts-empty">None of Rolla’s charts match.</p>}
        <div className="flowchart-grid">
          {theirs?.map((chart) => (
            <ChartTile
              key={chart.ref}
              title={chart.title}
              picture={chart.still && stillUrl(chart.still.videoId, chart.still.atMs, true)}
              about={`${count(chart.positions, "position")} · ${date(chart.createdAt)} · ${chart.from.kind === "diagram" ? FROM.diagram : `${FROM[chart.from.kind]} “${chart.from.title}”`}`}
              onOpen={() => setOpen({ mine: false, id: chart.ref })}
              tools={<button type="button" className="with-words" onClick={() => void copy(chart.ref, false)} disabled={busy === chart.ref} title="Make your own copy of this chart, under a name you choose"><CopyPlus /> Edit a copy</button>}
            />
          ))}
        </div>
        {!!rollas.data?.older && <p className="flowcharts-older">{count(rollas.data.older, "older drawing")} can’t be copied, and {rollas.data.older === 1 ? "is" : "are"} still in {rollas.data.older === 1 ? "its conversation" : "their conversations"}. Ask Rolla to draw {rollas.data.older === 1 ? "it" : "them"} again to get a chart you can copy.</p>}
      </section>

      {open?.edit && current?.id === open.id && ownOpen && (
        <ChartEditor
          key={`${current.id}:${edits}`}
          id={current.id}
          name={ownOpen.name}
          shown={current.shown}
          onView={() => void leaveEditor({ mine: true, id: current.id })}
          onClose={() => void leaveEditor(null)}
          actions={<button type="button" onClick={() => setEditing(ownOpen)} title="Change its name, cover and labels"><Tags /> Details</button>}
        />
      )}
      {current && !open?.edit && (
        <ChartViewer
          key={`${current.id}:${edits}`}
          card={false}
          shown={current.shown}
          remember={current.mine ? current.id : undefined}
          open={open !== null}
          onClose={() => setOpen(null)}
          actions={ownOpen && <>
            <button type="button" onClick={() => setOpen({ mine: true, id: ownOpen.id, edit: true })} title="Change what is in the chart"><Pencil /> Edit</button>
            <button type="button" onClick={() => setEditing(ownOpen)} title="Change its name, cover and labels"><Tags /> Details</button>
          </>}
        />
      )}
      {dialog.mounted && edited && (
        <ChartDetailsDialog
          key={edited.id}
          heading="Name, cover and labels"
          about={edited.origin ? `Copied from “${edited.origin}”` : undefined}
          action="Save"
          start={edited}
          labels={labels}
          presence={dialog.state}
          onClose={() => setEditing(null)}
          onSave={async (details) => {
            await window.rolla.myCharts.update(edited.id, details);
            setEditing(null);
            // The editor has its own hold of the chart, and only shows its name.
            await Promise.all([charts.reload(), open && !open.edit ? opened.reload() : undefined]);
          }}
        />
      )}
    </section>
  );
}
