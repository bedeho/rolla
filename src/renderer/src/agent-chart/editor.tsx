// A chart of someone's own, over the whole window, to be changed. Every change is kept as it is made.
import { type ReactElement, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Eye, HelpCircle, Import, Plus, Redo2, Sparkles, Undo2 } from "lucide-react";
import type { ShownChart } from "../../../shared/agent-chart";
import { ChartFullBar } from "../chart-full-bar";
import { KeyBox } from "../chart-key";
import { DiagramSkeleton } from "../diagram-skeleton";
import { notifyError, showToast, useLastDefined, usePresence } from "../feedback";
import { type Arranged, arrange, landed, tidied } from "./arrange";
import { STATE_WIDTH } from "./boxes";
import { ClipPicker } from "./clip-picker";
import { KEY } from "./colours";
import { addGroup, addNode, begun, connect, type History, moveBoxes, type Piece, pieceOf, putIn, redone, remove, setClip, setPicture, step, undone } from "./edit";
import { EditCanvas, type EditKeys } from "./edit-canvas";
import { EditPanel } from "./edit-panel";
import { engine } from "./engine";
import { ExportButtons } from "./export";
import { InsertDialog, type Inserted } from "./insert-dialog";
import { extent, type Point } from "./layout";
import { usePictures } from "./pictures";
import { fontsReady } from "./words";
import "./agent-chart.css";
import "./editor.css";

/** Between a chart and one that is inserted beside it. */
const BESIDE = 200;
/** What was copied, for this chart or the next one opened. */
let clipboard: Piece | null = null;

/** The chart with boxes that were just added moved to where there is room for them. */
function settled(shown: ShownChart, ids: ReadonlySet<string>): Arranged {
  const first = arrange(shown);
  const boxes = landed(first, ids, [0, 0]);
  const moved = Object.entries(boxes).some(([id, [x, y]]) => { const box = first.placed.boxes.get(id)!; return box.x !== x || box.y !== y; });
  // From the chart as it was, whose arrows did not yet have to go around them where they first stood.
  return moved ? arrange(moveBoxes(shown, boxes)) : first;
}

/**
 * `asItWas`: the first `shown` is the chart as it is kept, and not one that was just laid out.
 * Saves a chart soon after it changes, one save at a time, and what is left when the editor closes.
 */
function useKept(id: string, shown: ShownChart | null, asItWas: boolean): { state: "kept" | "keeping" | "failed"; flush: () => Promise<boolean> } {
  const [state, setState] = useState<"kept" | "keeping" | "failed">("kept");
  const latest = useRef(shown);
  const kept = useRef(shown);
  const queue = useRef(Promise.resolve(true));
  latest.current = shown;
  if (asItWas) kept.current ??= shown;
  const flush = useCallback((): Promise<boolean> => (queue.current = queue.current.then(async () => {
    const next = latest.current;
    if (!next || next === kept.current) return true;
    try {
      await window.rolla.myCharts.save(id, next);
      kept.current = next;
      if (latest.current === next) setState("kept");
      return true;
    } catch (error) {
      setState("failed");
      notifyError("Your last change wasn’t saved", error, { label: "Try again", onAction: () => void flush() });
      return false;
    }
  })), [id]);
  useEffect(() => {
    if (!shown || shown === kept.current) return;
    setState("keeping");
    const soon = window.setTimeout(() => void flush(), 500);
    return () => window.clearTimeout(soon);
  }, [shown, flush]);
  useEffect(() => {
    const leave = () => void flush();
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [flush]);
  return { state, flush };
}

export function ChartEditor({ id, name, shown, actions, onView, onClose }: {
  id: string;
  name: string;
  shown: ShownChart;
  /** More buttons over the chart. */
  actions?: ReactNode;
  /** To the chart as it is looked at, and out of it. Both once everything is kept. */
  onView: () => void;
  onClose: () => void;
}): ReactElement {
  const [history, setHistory] = useState<History<Arranged> | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [named, setNamed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tidying, setTidying] = useState(false);
  const keys = useRef<EditKeys>(null);
  const now = history?.now ?? null;
  const { state, flush } = useKept(id, now?.shown ?? null, shown.drawing !== undefined);
  const { pictures, loading } = usePictures(now?.shown ?? shown, true);

  // A chart that was never edited is laid out once, and from then on stays as it is put.
  useEffect(() => {
    let stopped = false;
    const begin = async () => {
      await fontsReady();
      const ready = arrange(shown.drawing ? shown : await tidied(engine(), shown, "DOWN"));
      if (!stopped) { setHistory(begun(ready)); setError(null); }
    };
    begin().catch((reason: unknown) => { if (!stopped) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { stopped = true; };
    // Only what it was when the editor opened: after that the chart is this editor's.
  }, [id, attempt]);

  // ---------- Changes ----------

  const make = (next: Arranged, tag: string | null = null) => setHistory((before) => before && step(before, next, tag));
  const pick = (ids: ReadonlySet<string>) => {
    setPicked(ids);
    // Writing in the same field after picking something else is another step.
    setHistory((before) => before && { ...before, tag: null });
  };
  const go = (to: History<Arranged> | null) => {
    if (!to) return;
    setHistory(to);
    const there = new Set([...to.now.graph.nodes, ...to.now.graph.actions].map((item) => item.id));
    setPicked(new Set([...picked].filter((item) => there.has(item))));
  };
  const write = (of: string) => { setPicked(new Set([of])); setNamed((count) => count + 1); };
  const add = (kind: "state" | "junction", [x, y]: Point) => {
    if (!now) return;
    const added = addNode(now.shown, kind, [Math.round(x - (kind === "state" ? STATE_WIDTH : 250) / 2), Math.round(y - 30)]);
    make(settled(added.shown, new Set([added.id])));
    write(added.id);
  };
  const lead = (from: string, to: string | Point) => {
    if (!now) return;
    if (typeof to === "string") { const joined = connect(now.shown, from, to); make(arrange(joined.shown)); write(joined.id); return; }
    const added = addNode(now.shown, "state", [Math.round(to[0] - STATE_WIDTH / 2), to[1]]);
    const { shown: with_ } = settled(added.shown, new Set([added.id]));
    make(arrange(connect(with_, from, added.id).shown));
    write(added.id);
  };
  const move = (ids: ReadonlySet<string>, by: Point, tag: string | null = null) => { if (now) make(arrange(moveBoxes(now.shown, landed(now, ids, by))), tag); };
  const drop = (ids = picked) => { if (now && ids.size) { make(arrange(remove(now.shown, ids))); setPicked(new Set()); } };
  const copy = () => { const piece = now && pieceOf(now.shown, picked); if (piece) clipboard = piece; return piece !== null; };
  const paste = (piece: Piece | null, beside: boolean) => {
    if (!now || !piece) return;
    const spots = Object.values(piece.drawing.boxes);
    const [x, y] = keys.current!.middle();
    const [left, top] = [Math.min(...spots.map((spot) => spot[0])), Math.min(...spots.map((spot) => spot[1]))];
    bringIn(putIn(now.shown, piece, beside ? [40, 40] : [x - left - STATE_WIDTH / 2, y - top - 60]));
  };
  /** Picks what was put in the chart, and goes to it. */
  const bringIn = ({ shown: next, ids }: ReturnType<typeof putIn>) => {
    const all = new Set(ids);
    const arranged = settled(next, all);
    make(arranged);
    pick(all);
    const boxes = new Map(ids.map((item) => [item, arranged.placed.boxes.get(item)!]));
    if (ids.length) requestAnimationFrame(() => keys.current?.show(extent({ boxes, lines: new Map() })));
  };
  const [inserting, setInserting] = useState(false);
  const inserter = usePresence(inserting);
  const insert = ({ piece, from, joins }: Inserted) => {
    setInserting(false);
    if (!now) return;
    const [ours, theirs] = [extent(now.placed), extent(from.placed)];
    const both = putIn(now.shown, piece, [Math.round(ours.x + ours.w + BESIDE - theirs.x), Math.round(ours.y - theirs.y)], joins);
    if (!both.ids.length && both.shown.chart.actions.length === now.shown.chart.actions.length) showToast("info", "Everything in that chart is here already");
    else bringIn(both);
  };
  const duplicate = () => paste(now && pieceOf(now.shown, picked), true);
  const group = () => { if (now) { make(arrange(addGroup(now.shown, picked).shown)); setNamed((count) => count + 1); } };
  /** The box whose clip or picture is being chosen. */
  const [asking, setAsking] = useState<{ id: string; what: "clip" | "picture" } | null>(null);
  const picker = usePresence(asking !== null);
  const asked = useLastDefined(asking);
  const momentOf = ({ id: of, what }: NonNullable<typeof asking>) => {
    const state = now?.shown.chart.states.find((item) => item.id === of);
    const action = now?.shown.chart.actions.find((item) => item.id === of);
    const clip = state?.introduced ?? action?.preview ?? action?.shown;
    const moment = what === "picture" ? state?.picture : clip && { video: clip.video, at: clip.start };
    const video = moment && now?.shown.videos[moment.video];
    return video ? { videoId: video.id, at: moment.at } : null;
  };
  const tidy = async () => {
    if (!now) return;
    setTidying(true);
    try { make(arrange(await tidied(engine(), now.shown, now.shown.drawing.direction))); requestAnimationFrame(() => keys.current?.fit()); } catch (reason) { notifyError("Couldn’t tidy up the chart", reason); }
    setTidying(false);
  };
  const leave = async (then: () => void) => { if (await flush()) then(); };

  // Without a list of what it depends on: a key does what it says for the chart as it is now.
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      const target = event.target as Element;
      const writing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
      const letter = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      const arrow = ({ arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] } as Record<string, Point>)[letter];
      if (event.key === "Escape") {
        if (writing) (target as HTMLElement).blur();
        else if (picked.size) pick(new Set());
        else void leave(onClose);
      } else if (writing || event.altKey || !history) return;
      else if (command && letter === "z") go(event.shiftKey ? redone(history) : undone(history));
      else if (command && letter === "y") go(redone(history));
      else if (command && letter === "c") { if (!copy()) return; }
      else if (command && letter === "x") { if (copy()) drop(); }
      else if (command && letter === "v") paste(clipboard, false);
      else if (command && letter === "d") duplicate();
      else if (command && letter === "a") pick(new Set([...history.now.graph.nodes, ...history.now.graph.actions].map((item) => item.id)));
      else if (command) return;
      else if (event.key === "Backspace" || event.key === "Delete") drop();
      else if (arrow && picked.size) { const by = event.shiftKey ? 50 : 10; move(picked, [arrow[0] * by, arrow[1] * by], "nudge"); }
      else if (event.key === "+" || event.key === "=") keys.current?.zoom(1.35);
      else if (event.key === "-" || event.key === "_") keys.current?.zoom(1 / 1.35);
      else if (event.key === "0") keys.current?.fit();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  });

  const parts = now && { graph: now.graph, contents: now.contents, placed: now.placed, pictures };
  const command = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl+";
  return (
    <div className="diagram-modal whole" role="presentation">
      <section className="diagram-modal-content agent-chart chart-editor" role="dialog" aria-modal="true" aria-label={`Edit ${name}`} tabIndex={-1}>
        <ChartFullBar title={name} onClose={() => void leave(onClose)}>
          <button type="button" onClick={() => go(history && undone(history))} disabled={!history?.past.length} title={`Undo (${command}Z)`}><Undo2 /> Undo</button>
          <button type="button" onClick={() => go(history && redone(history))} disabled={!history?.future.length} title="Redo"><Redo2 /> Redo</button>
          <button type="button" onClick={() => add("state", keys.current!.middle())} disabled={!now} title="Add a position in the middle of the view"><Plus /> Position</button>
          <button type="button" onClick={() => add("junction", keys.current!.middle())} disabled={!now} title="Add a question whose answer decides what happens"><HelpCircle /> Question</button>
          <button type="button" onClick={() => setInserting(true)} disabled={!now} title="Bring in the boxes and arrows of another chart"><Import /> Insert</button>
          <button type="button" onClick={() => void tidy()} disabled={!now || tidying} title="Lay the whole chart out afresh. Undo brings back where everything was"><Sparkles /> Tidy up</button>
          {actions}
          <ExportButtons name={name} onShow={{ part: { of: "all" }, loops: true, images: true, title: name }} shown={now?.shown ?? shown} parts={parts} loading={loading} />
          <button type="button" onClick={() => void leave(onView)} title="See the chart as it is, and play its clips"><Eye /> View</button>
        </ChartFullBar>
        <div className="chart-editor-body">
          <div className="diagram-modal-canvas agent-chart-stage">
            {parts ? <>
              <div className="chart-top"><KeyBox lines={KEY("screen")} /></div>
              <EditCanvas parts={parts} picked={picked} keys={keys} events={{ onPick: pick, onMove: move, onConnect: lead, onAdd: (at) => add("state", at), onName: write }} />
            </> : <div className="chart-full-unready">{error ? <>
              <div className="diagram-error" role="status"><AlertTriangle /><div><p>This flow chart couldn’t be opened.</p><small>{error}</small></div></div>
              <div className="diagram-actions"><button type="button" onClick={() => { setError(null); setAttempt(attempt + 1); }}>Try again</button></div>
            </> : <DiagramSkeleton label="Opening the flow chart" height={150} />}</div>}
            <p className="chart-full-help" role="status">{state === "failed" ? "Not saved" : state === "keeping" ? "Saving…" : "Saved"}</p>
          </div>
          {now && (
            <EditPanel shown={now.shown} picked={picked} named={named} onAsk={(of, what) => setAsking({ id: of, what })} onGroup={group} onChange={(next, tag) => make(arrange(next), tag ?? null)} onDuplicate={duplicate} onDelete={() => drop()}>
              <h2>Edit your chart</h2>
              <ul>
                <li><strong>Double-click</strong> the ground to add a position.</li>
                <li><strong>Drag a dot</strong> on a box to another box to draw an arrow, or to the ground for a new position.</li>
                <li><strong>Click</strong> a box or an arrow to write in it.</li>
                <li><strong>Shift-drag</strong> over several boxes to pick them all, and make a group of them.</li>
                <li><strong>{command}Z</strong> undoes, <strong>{command}C</strong> and <strong>{command}V</strong> copy and paste, also to another chart.</li>
              </ul>
              <p>{now.shown.chart.states.length} positions · {now.shown.chart.actions.length} actions</p>
            </EditPanel>
          )}
        </div>
      </section>
      {inserter.mounted && now && <InsertDialog id={id} here={now.shown} presence={inserter.state} onInsert={insert} onClose={() => setInserting(false)} />}
      {picker.mounted && asked && now && (
        <ClipPicker
          key={`${asked.id}:${asked.what}`}
          heading={asked.what === "clip" ? "Choose a clip" : "Choose a picture"}
          action={asked.what === "clip" ? "Start the clip here" : "Use this picture"}
          start={momentOf(asked)}
          near={Object.values(now.shown.videos)[0]?.id}
          presence={picker.state}
          onClose={() => setAsking(null)}
          onPick={(moment) => { make(arrange((asked.what === "clip" ? setClip : setPicture)(now.shown, asked.id, moment))); setAsking(null); }}
        />
      )}
    </div>
  );
}
