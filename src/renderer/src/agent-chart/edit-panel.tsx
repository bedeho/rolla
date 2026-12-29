// What is said about the box or arrow being edited, beside the drawing.
import { type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { ArrowLeftRight, CopyPlus, Trash2 } from "lucide-react";
import type { AgentChart, ChartAction, ChartJunction, ChartState, ShownChart } from "../../../shared/agent-chart";
import { setAction, setJunction, setKind, setState } from "./edit";

/** `tag` names what is being written, so that a whole word is undone at once. */
export type Change = (next: ShownChart, tag?: string) => void;

function Words({ label, hint, value, lines = 1, longest = 2000, named, onChange }: { label: string; hint?: string; value: string; lines?: number; longest?: number; /** Counts up each time the name is to be written. */ named?: number; onChange: (value: string) => void }): ReactElement {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (named) { field.current?.focus({ preventScroll: true }); field.current?.select(); } }, [named]);
  return (
    <label className="chart-editor-field">
      <span>{label}</span>
      <textarea ref={field} rows={lines} value={value} maxLength={longest} placeholder={hint} onChange={(event) => onChange(lines === 1 ? event.target.value.replace(/\s*\n\s*/g, " ") : event.target.value)} onKeyDown={(event) => { if (lines === 1 && event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); } }} />
    </label>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (value: T) => void }): ReactElement {
  return (
    <div className="chart-editor-field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="chart-editor-choice">{options.map(([option, words]) => <button key={option} type="button" data-value={option} aria-pressed={option === value} onClick={() => { if (option !== value) onChange(option); }}>{words}</button>)}</div>
    </div>
  );
}

const KINDS = [["initial", "Start"], ["middle", "On the way"], ["terminal", "End"]] as const;
const WINNERS = [["you", "You win"], ["they", "They win"], ["open", "Open"]] as const;
const PLAYERS = [["you", "You"], ["they", "They"]] as const;
const DECIDERS = [["you", "You"], ["they", "They"], ["both", "Both"]] as const;

function StateFields({ shown, state, named, onChange }: { shown: ShownChart; state: ChartState; named: number; onChange: Change }): ReactElement {
  const set = (patch: Partial<ChartState>, field: string) => onChange(setState(shown, state.id, patch), `${state.id}:${field}`);
  return <>
    <Words label="Position" value={state.name} longest={160} named={named} onChange={(name) => set({ name }, "name")} />
    <Choice label="Where it is" value={state.kind} options={KINDS} onChange={(kind) => onChange(setKind(shown, state.id, kind))} />
    {state.kind === "terminal" && <Choice label="How it ends" value={state.outcome?.winner ?? "you"} options={WINNERS} onChange={(winner) => onChange(setKind(shown, state.id, "terminal", winner))} />}
    <Words label="You" hint="Your grips, feet and weight" lines={2} value={state.you} onChange={(you) => set({ you }, "you")} />
    <Words label="They" hint="Theirs" lines={2} value={state.they} onChange={(they) => set({ they }, "they")} />
    <Words label="Notes" lines={3} value={state.description} onChange={(description) => set({ description }, "description")} />
  </>;
}

function JunctionFields({ shown, junction, named, onChange }: { shown: ShownChart; junction: ChartJunction; named: number; onChange: Change }): ReactElement {
  return <>
    <Words label="Question" hint="Do they post their hand?" value={junction.name} longest={160} named={named} onChange={(name) => onChange(setJunction(shown, junction.id, { name }), `${junction.id}:name`)} />
    <Choice label="Who decides" value={junction.decided_by} options={DECIDERS} onChange={(decided_by) => onChange(setJunction(shown, junction.id, { decided_by }))} />
    <p>Draw an arrow from it for each answer, and write the answer under “When”.</p>
  </>;
}

function ActionFields({ shown, action, named, onChange }: { shown: ShownChart; action: ChartAction; named: number; onChange: Change }): ReactElement {
  const set = (patch: Partial<ChartAction>, field?: string) => onChange(setAction(shown, action.id, patch), field && `${action.id}:${field}`);
  const ends = [...shown.chart.states, ...shown.chart.junctions];
  const End = ({ label, end }: { label: string; end: "from" | "to" }) => (
    <label className="chart-editor-field">
      <span>{label}</span>
      <select value={action[end]} onChange={(event) => set({ [end]: event.target.value })}>{ends.map((node) => <option key={node.id} value={node.id}>{node.name || "Without a name"}</option>)}</select>
    </label>
  );
  return <>
    <Choice label="Who moves" value={action.actor} options={PLAYERS} onChange={(actor) => set({ actor })} />
    <Words label="What is done" value={action.name} longest={240} named={named} onChange={(name) => set({ name }, "name")} />
    <Words label="When" hint="They post their hand. Leave it empty if it can always be done" longest={240} value={action.condition?.text ?? ""} onChange={(text) => set({ condition: text ? { text, about: action.condition?.about ?? "they" } : null }, "when")} />
    {action.condition && <Choice label="Who that is about" value={action.condition.about} options={DECIDERS} onChange={(about) => set({ condition: { ...action.condition!, about } })} />}
    {End({ label: "From", end: "from" })}
    {End({ label: "To", end: "to" })}
    {action.from !== action.to && <button type="button" className="chart-editor-button" onClick={() => set({ from: action.to, to: action.from })}><ArrowLeftRight /> Turn it around</button>}
    <Words label="Notes" lines={3} value={action.description ?? ""} onChange={(description) => set({ description }, "description")} />
  </>;
}

export function EditPanel({ shown, picked, named, onChange, onDuplicate, onDelete, children }: {
  shown: ShownChart;
  picked: ReadonlySet<string>;
  named: number;
  onChange: Change;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Said when nothing is picked. */
  children: ReactNode;
}): ReactElement {
  const { chart }: { chart: AgentChart } = shown;
  const [id, more] = picked;
  const one = more === undefined ? id : undefined;
  const state = chart.states.find((item) => item.id === one);
  const junction = chart.junctions.find((item) => item.id === one);
  const action = chart.actions.find((item) => item.id === one);
  const boxes = [...chart.states, ...chart.junctions].some((item) => picked.has(item.id));
  return (
    <aside className="chart-editor-panel" aria-label="What is picked">
      {!picked.size ? children : <>
        <div className="chart-editor-fields" key={one}>
          {state && <StateFields shown={shown} state={state} named={named} onChange={onChange} />}
          {junction && <JunctionFields shown={shown} junction={junction} named={named} onChange={onChange} />}
          {action && <ActionFields shown={shown} action={action} named={named} onChange={onChange} />}
          {!one && <><h2>{picked.size} picked</h2><p>Drag one of them to move them all.</p></>}
        </div>
        <footer>
          {boxes && <button type="button" className="chart-editor-button" onClick={onDuplicate}><CopyPlus /> Duplicate</button>}
          <button type="button" className="chart-editor-button danger" onClick={onDelete}><Trash2 /> Delete</button>
        </footer>
      </>}
    </aside>
  );
}
