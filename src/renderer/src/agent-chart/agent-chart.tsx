// A flow chart made by the chart agent: a card, which opens it over the whole window.
import { type ReactElement, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, Copy, CopyPlus, Eye, FileDown, FoldVertical, Image as ImageIcon, ImageOff, LoaderCircle, Repeat, Undo2, UnfoldVertical, Workflow } from "lucide-react";
import { type ChartClip, chartKey, readChart, type ShownChart } from "../../../shared/agent-chart";
import type { Citation } from "../../../shared/types";
import { ChartCopyContext } from "../chart-copy";
import { ChartFullBar } from "../chart-full-bar";
import { KeyBox } from "../chart-key";
import { ChartTabContext } from "../chart-tab";
import { connectPlayer, placePlayer } from "../clip-placing";
import { DiagramSkeleton } from "../diagram-workspace";
import { notifyError, usePresence } from "../feedback";
import { reportPdfExport } from "../pdf-export";
import { type FloatingPlayer, FloatingVideoPlayers, type PlayerConnector } from "../video-players";
import { type Contents, contentsOf } from "./boxes";
import { type CanvasKeys, ChartCanvas, type ChartEvents } from "./canvas";
import { KEY, type Palette } from "./colours";
import { Detail } from "./detail";
import { engine } from "./engine";
import { type Graph, graphOf, groupsOf, isLoop, type Part } from "./graph";
import { boxesOf, layOut, moved, type Moves, type Placed, type Point } from "./layout";
import { usePictures } from "./pictures";
import { type Preferences, storedLook, storedMoves, storedSwitch, storeLook, storeMoves, storeSwitch } from "./remembered";
import { SceneCopy } from "./scene";
import { fontsReady } from "./words";
import "./agent-chart.css";

const IMAGES_KEY = "rolla.diagramStateImages";
const ALL: Part = { of: "all" };
const NONE: Moves = {};

/** A chart in an answer. Beside a player it opens in its instructional's Flowcharts tab, if it is there. */
export function AgentChartView({ source }: { source: string }): ReactElement {
  const shown = useMemo(() => readChart(source), [source]);
  const openTab = useContext(ChartTabContext);
  const [open, setOpen] = useState(false);
  if (shown) return <ChartViewer shown={shown} open={open} onOpen={() => { if (!openTab?.(chartKey(shown.chart))) setOpen(true); }} onClose={() => setOpen(false)} />;
  return (
    <div className="diagram-shell">
      <div className="diagram diagram-error" role="status"><AlertTriangle /><div><p>This flow chart can’t be shown.</p><small>It may be from a newer version of Rolla.</small></div></div>
    </div>
  );
}

interface Drawn { key: string; view: string; graph: Graph; contents: Contents; placed: Placed }

export function ChartViewer({ shown, open: full, card: asCard = true, remember, note, tools, actions, onOpen, onClose }: {
  shown: ShownChart;
  /** Whether it covers the window. */
  open: boolean;
  /** False where something else opens it: then only the view over the window is drawn. */
  card?: boolean;
  /** The name its moved boxes are kept under. Without one, copies of a chart share them. */
  remember?: string;
  /** Said on the card before how large the chart is. */
  note?: string;
  /** Buttons on the card. */
  tools?: ReactNode;
  /** Buttons over the open chart, in place of the one that makes a copy. */
  actions?: ReactNode;
  onOpen?: () => void;
  onClose: () => void;
}): ReactElement {
  const { chart, videos } = shown;
  const [look, setLook] = useState<Preferences>(storedLook);
  const [images, setImages] = useState(() => storedSwitch(IMAGES_KEY, true));
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const [faded, setFaded] = useState<ReadonlySet<string>>(new Set());
  // The views come through to get to this one: Escape undoes one at a time, and then closes the chart.
  const [trail, setTrail] = useState<Part[]>([]);
  const [part, setPart] = useState<Part>(ALL);
  const presence = usePresence(full, 180);
  const [chosen, setChosen] = useState<string | null>(null);
  const fullView = useRef<HTMLElement>(null);
  const keys = useRef<CanvasKeys>(null);

  // ---------- The drawing ----------

  const groups = useMemo(() => groupsOf(chart), [chart]);
  const view = part.of === "all" ? "all" : `${part.of}:${part.id}`;
  // With one position in view all of its choices are shown, those that lead back to it too.
  const loops = part.of === "around" || look.loops;
  const key = JSON.stringify([view, look.direction, look.closed, [...turned].sort(), loops, images]);
  const layouts = useRef(new Map<string, Promise<Drawn>>());
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stopped = false;
    let drawing = layouts.current.get(key);
    if (!drawing) {
      const make = async (): Promise<Drawn> => {
        // The boxes are made to fit their words, so the font has to be there first.
        await fontsReady();
        const graph = graphOf(chart, { part, closed: look.closed, turned, loops });
        const contents = contentsOf(graph, images);
        const first = new Set(part.of === "all" ? graph.nodes.filter((node) => node.mark === "start").map((node) => node.id) : [part.id]);
        return { key, view: `${view} ${look.direction}`, graph, contents, placed: await layOut(engine(), graph, contents, look.direction, first) };
      };
      drawing = make();
      layouts.current.set(key, drawing);
      drawing.catch(() => layouts.current.delete(key));
    }
    drawing.then(
      (next) => { if (!stopped) { setDrawn(next); setError(null); } },
      (reason: unknown) => { if (!stopped) setError(reason instanceof Error ? reason.message : String(reason)); },
    );
    return () => { stopped = true; };
  }, [key, attempt]); // `key` holds everything the drawing is made from

  // Boxes dragged somewhere else, for each way the chart is drawn.
  const name = useMemo(() => remember ?? chartKey(chart), [chart, remember]);
  const [allMoves, setAllMoves] = useState(() => storedMoves(name));
  const undo = useRef<Array<{ key: string; id: string; from: Point }>>([]);
  const moves = (drawn && allMoves[drawn.key]) ?? NONE;
  const placed = useMemo(() => drawn && moved(drawn.placed, drawn.graph, moves), [drawn, moves]);
  const { pictures, loading } = usePictures(shown, images);
  const parts = useMemo(() => drawn && placed && { graph: drawn.graph, contents: drawn.contents, placed, pictures: images ? pictures : null }, [drawn, placed, pictures, images]);
  const moveBox = (id: string, by: Point) => {
    if (!drawn) return;
    const here = { ...moves, [id]: by };
    if (!by[0] && !by[1]) delete here[id];
    const next = { ...allMoves, [drawn.key]: here };
    setAllMoves(next);
    return next;
  };
  const takeBack = () => {
    const last = undo.current.findLastIndex((step) => step.key === drawn?.key);
    if (last < 0) return false;
    const [step] = undo.current.splice(last, 1);
    const next = moveBox(step.id, step.from);
    if (next) storeMoves(name, next);
    return true;
  };
  const putBack = () => {
    const others = { ...allMoves };
    delete others[drawn?.key ?? ""];
    undo.current = undo.current.filter((step) => step.key !== drawn?.key);
    setAllMoves(others);
    storeMoves(name, others);
  };

  // ---------- Clips ----------

  const [players, setPlayers] = useState<FloatingPlayer[]>([]);
  const [connectors, setConnectors] = useState<PlayerConnector[]>([]);
  const play = (id: string, card?: Element) => {
    const state = chart.states.find((item) => item.id === id);
    const action = chart.actions.find((item) => item.id === id);
    const clip = state?.introduced ?? action?.preview;
    const video = clip && videos[clip.video];
    if (!clip || !video) return;
    const label = (state ?? action)!.name;
    const citation: Citation = { id: `${name}-${id}`, videoId: video.id, startMs: clip.start * 1000, endMs: (clip.start + clip.duration) * 1000, excerpt: (state ?? action)!.description ?? "", label };
    // Started from the words about it, it still opens beside its box.
    const beside = card ?? fullView.current?.querySelector(`[data-box][data-k="${CSS.escape(id)}"]`);
    setPlayers((current) => {
      const open = current.find((item) => item.stateId === id);
      if (open) return [...current.filter((item) => item !== open), open];
      return [...current, { id: crypto.randomUUID(), citation, ...placePlayer(beside?.getBoundingClientRect(), null, current.length), maximized: false, stateId: id }];
    });
  };
  const playing = useMemo(() => new Set(players.flatMap((player) => player.stateId ?? [])), [players]);
  const connect = useCallback(() => {
    const root = fullView.current;
    const inside = root?.querySelector(".agent-chart-canvas")?.getBoundingClientRect();
    setConnectors(players.flatMap((player) => {
      if (player.maximized || !player.stateId || !inside) return [];
      const card = root?.querySelector(`[data-box][data-k="${CSS.escape(player.stateId)}"]`)?.getBoundingClientRect();
      const box = document.querySelector(`[data-floating-player-id="${player.id}"]`)?.getBoundingClientRect();
      // No line to a card that is out of sight.
      if (!card || !box || card.right < inside.left || card.left > inside.right || card.bottom < inside.top || card.top > inside.bottom) return [];
      return [connectPlayer(player.id, card, box)];
    }));
  }, [players]);
  useLayoutEffect(() => {
    if (!players.length) { setConnectors((none) => (none.length ? [] : none)); return; }
    let waiting = 0;
    const soon = () => { cancelAnimationFrame(waiting); waiting = requestAnimationFrame(connect); };
    soon();
    const sizes = new ResizeObserver(soon);
    document.querySelectorAll("[data-floating-player-id]").forEach((player) => sizes.observe(player));
    window.addEventListener("resize", soon);
    window.addEventListener("scroll", soon, true);
    window.addEventListener("chart-moved", soon);
    return () => {
      cancelAnimationFrame(waiting);
      sizes.disconnect();
      window.removeEventListener("resize", soon);
      window.removeEventListener("scroll", soon, true);
      window.removeEventListener("chart-moved", soon);
    };
  }, [players, connect, placed]);

  // ---------- Going around ----------

  const go = (next: Part) => {
    if (JSON.stringify(next) === JSON.stringify(part)) return;
    setTrail([...trail, part]);
    setPart(next);
    setChosen(null);
  };
  const close = () => {
    setPart(ALL);
    setTrail([]);
    setChosen(null);
    setPlayers([]);
    onClose();
  };
  const back = () => {
    const last = trail.at(-1);
    if (!last) { close(); return; }
    setPart(last);
    setTrail(trail.slice(0, -1));
    setChosen(null);
  };
  const escape = () => {
    const clip = players.at(-1);
    if (clip) setPlayers(clip.maximized ? [...players.slice(0, -1), { ...clip, maximized: false }] : players.slice(0, -1));
    else if (chosen) setChosen(null);
    else back();
  };
  const turn = (group: string) => setTurned((now) => { const next = new Set(now); if (!next.delete(group)) next.add(group); return next; });
  const fade = (id: string) => setFaded((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  const events: ChartEvents = {
    onOpen: (id, alone) => {
      // Inside a position's own view, pressing it again changes nothing.
      if (alone) go({ of: "after", id });
      else if (part.of !== "around" || part.id !== id) go({ of: "around", id });
    },
    onAction: (id) => setChosen((now) => (now === id ? null : id)),
    onPlay: play,
    onTurn: turn,
    onFade: fade,
    onMove: (id, by, from) => {
      const next = moveBox(id, by);
      if (!from || !drawn || !next) return;
      undo.current.push({ key: drawn.key, id, from });
      storeMoves(name, next);
    },
  };
  // Without a list of what it depends on: a key does what it says for the view on show now.
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (!full) return;
      const letter = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      if (event.key === "Escape") escape();
      else if (letter === "z" && command && !event.shiftKey) { if (!takeBack()) return; }
      else if (command || event.altKey) return;
      else if (letter === "h") { const id = keys.current?.pointed(); if (!id || !chart.states.some((state) => state.id === id)) return; fade(id); }
      else if (event.key === "+" || event.key === "=") keys.current?.zoom(1.35);
      else if (event.key === "-" || event.key === "_") keys.current?.zoom(1 / 1.35);
      else if (event.key === "0") keys.current?.fit();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  });

  // ---------- Leaving the app ----------

  const [exporting, setExporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const nameOf = (id: string) => [...chart.states, ...chart.junctions].find((item) => item.id === id)?.name ?? "";
  const title = part.of === "all" ? chart.title : `${chart.title}, ${nameOf(part.id)}`;
  const videoIds = Object.values(videos).map((video) => video.id);
  const copy = async (palette: Palette): Promise<string> => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    return renderToStaticMarkup(<SceneCopy {...parts!} palette={palette} />);
  };
  const exportPdf = async () => {
    setExporting(true);
    await reportPdfExport(title, async () => window.rolla.diagrams.exportMermaidPdf(title, await copy("print"), boxesOf(parts!.placed, parts!.graph), videoIds), () => void exportPdf());
    setExporting(false);
  };
  const copyPicture = async () => {
    setCopying(true);
    try {
      await window.rolla.diagrams.copyPicture(title, await copy("screen"), videoIds);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch (reason) { notifyError("Couldn’t copy the picture", reason); }
    setCopying(false);
  };

  // ---------- The frame ----------

  const copyChart = useContext(ChartCopyContext);
  const makeOwn = async () => { if (await copyChart?.(shown, name)) close(); };
  const change = (patch: Partial<Preferences>) => { const next = { ...look, ...patch }; setLook(next); storeLook(next); };
  const allClosed = groups.every((group) => look.closed !== turned.has(group.id));
  const buttons = <>
    {actions ?? (copyChart && <button type="button" onClick={() => void makeOwn()} title="Make your own copy of this chart, under a name you choose"><CopyPlus /> Make my own</button>)}
    {groups.length > 0 && part.of !== "around" && (
      <button type="button" onClick={() => { setTurned(new Set()); change({ closed: !allClosed }); }} title={allClosed ? "Show the positions in every group" : "Draw every group as one box"}>
        {allClosed ? <UnfoldVertical /> : <FoldVertical />} {allClosed ? "Open groups" : "Close groups"}
      </button>
    )}
    {chart.actions.some(isLoop) && part.of !== "around" && (
      <button type="button" onClick={() => change({ loops: !look.loops })} aria-pressed={!look.loops} title={`${look.loops ? "Hide" : "Show"} loops: actions that end in the position they start from`}><Repeat /> {look.loops ? "Hide loops" : "Show loops"}</button>
    )}
    <button type="button" onClick={() => change({ direction: look.direction === "DOWN" ? "RIGHT" : "DOWN" })} title={look.direction === "DOWN" ? "Draw it from left to right" : "Draw it from top to bottom"}>
      {look.direction === "DOWN" ? <ArrowRight /> : <ArrowDown />} {look.direction === "DOWN" ? "Left to right" : "Top to bottom"}
    </button>
    <button type="button" onClick={() => { setImages(!images); storeSwitch(IMAGES_KEY, !images); }} aria-pressed={images} title={images ? "Hide the pictures in the positions" : "Show the pictures in the positions"}>
      {images ? <ImageOff /> : <ImageIcon />} {images ? "Hide pictures" : "Show pictures"}
    </button>
    {faded.size > 0 && <button type="button" onClick={() => setFaded(new Set())} title="Bring back every faded position"><Eye /> Show all</button>}
    {Object.keys(moves).length > 0 && <button type="button" onClick={putBack} title="Put every box back where it was"><Undo2 /> Undo moves</button>}
    <button type="button" onClick={() => void copyPicture()} disabled={!parts || copying || loading} aria-busy={copying || undefined} title="Copy what is shown as a picture, to paste in a message or a post">
      {copying ? <LoaderCircle className="spin" /> : <Copy />} {copying ? "Copying…" : copied ? "Copied" : "Copy picture"}
    </button>
    <button type="button" onClick={() => void exportPdf()} disabled={!parts || exporting || loading} aria-busy={exporting || undefined} title="Save what is shown as a PDF that prints on A4">
      {exporting ? <LoaderCircle className="spin" /> : <FileDown />} {exporting ? "Creating…" : "PDF"}
    </button>
  </>;
  const top = (
    <div className="chart-top">
      {part.of !== "all" && (
        <nav className="system-trail" data-depth="1" aria-label="Where you are in the chart">
          <button type="button" className="trail-out" onClick={back}><ArrowLeft /> Back<kbd>Esc</kbd></button>
          <ol>
            <li><button type="button" onClick={() => go(ALL)}><Workflow /> Whole chart</button></li>
            <li><span className="trail-current" aria-current="location"><small>{part.of === "after" ? "Everything from" : "In"}</small>{nameOf(part.id)}</span></li>
            {part.of === "around" && <li><button type="button" onClick={() => go({ of: "after", id: part.id })}>Everything that follows</button></li>}
          </ol>
        </nav>
      )}
      <KeyBox lines={KEY("screen")} />
    </div>
  );
  const where = (clip: ChartClip) => videos[clip.video]?.title ?? "";
  const words = chosen ?? (part.of === "around" ? part.id : null);
  const detail = words && <Detail key={words} chart={chart} id={words} where={where} onPlay={play} onClose={chosen ? () => setChosen(null) : undefined} />;
  const canvas = (card: boolean) => parts && (
    <ChartCanvas view={drawn!.view} parts={parts} moves={moves} faded={faded} playing={playing} chosen={chosen} wheelZooms={!card} still={card} aside={part.of === "around"} events={events} keys={card ? undefined : keys} />
  );

  const unready = !parts && (error ? (
    <>
      <div className="diagram diagram-error" role="status"><AlertTriangle /><div><p>This flow chart couldn’t be drawn.</p><small>{error}</small></div></div>
      <div className="diagram-actions"><button type="button" onClick={() => { setError(null); setAttempt(attempt + 1); }}>Try again</button></div>
    </>
  ) : <DiagramSkeleton label="Drawing the flow chart" height={150} />);
  if (unready && asCard) return <div className="diagram-shell">{unready}</div>;
  const size = `${chart.states.length} positions · ${chart.actions.length} actions`;
  return (
    <>
      {asCard && <div className="diagram-shell agent-chart chart-card">
        <div className="chart-card-picture agent-chart-stage" aria-hidden="true">{canvas(true)}</div>
        <div className="chart-card-words">
          <span><strong title={chart.title}>{chart.title}</strong><small>{note ? `${note} · ${size}` : size}</small></span>
          {tools}
        </div>
        <button type="button" className="chart-card-open" onClick={onOpen} aria-label={`Open the flow chart ${chart.title}`} />
      </div>}
      {presence.mounted && (
        <div className="diagram-modal whole" data-presence={presence.state} role="presentation">
          <section className="diagram-modal-content agent-chart" ref={fullView} role="dialog" aria-modal="true" aria-label={chart.title} tabIndex={-1}>
            <ChartFullBar title={chart.title} onClose={close}>{buttons}</ChartFullBar>
            {top}
            <div className="diagram-modal-canvas agent-chart-stage">
              {unready ? <div className="chart-full-unready">{unready}</div> : canvas(false)}
              <p className="chart-full-help">Click a position to open it · {navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl"}-click for a chart of its own · 0 fits all</p>
              {detail}
            </div>
          </section>
        </div>
      )}
      {connectors.length > 0 && (
        <svg className="video-player-connectors" aria-hidden="true">
          {connectors.map((connector) => <g key={connector.id}><path d={connector.path} /><circle cx={connector.end.x} cy={connector.end.y} r="4" /></g>)}
        </svg>
      )}
      <FloatingVideoPlayers
        players={players}
        onClose={(id) => setPlayers((current) => current.filter((item) => item.id !== id))}
        onUpdate={(id, patch) => setPlayers((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)))}
        onFocus={(id) => setPlayers((current) => [...current.filter((item) => item.id !== id), current.find((item) => item.id === id)!])}
      />
    </>
  );
}
