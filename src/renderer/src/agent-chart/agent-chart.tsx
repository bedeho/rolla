// A flow chart made by the chart agent: a card, which opens it over the whole window.
import { type ReactElement, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, CopyPlus, Eye, FoldVertical, Image as ImageIcon, ImageOff, Milestone, Repeat, Undo2, UnfoldVertical, Waypoints, Workflow } from "lucide-react";
import { type AgentChart, type ChartClip, chartKey, type ShownChart } from "../../../shared/agent-chart";
import type { Citation } from "../../../shared/types";
import { ChartCopyContext } from "../chart-copy";
import { ChartFullBar } from "../chart-full-bar";
import { KeyBox } from "../chart-key";
import { connectPlayer, placePlayer } from "../clip-placing";
import { DiagramSkeleton } from "../diagram-skeleton";
import { usePresence } from "../feedback";
import { type FloatingPlayer, FloatingVideoPlayers, type PlayerConnector } from "../video-players";
import { type Contents, contentsOf } from "./boxes";
import { arrange } from "./arrange";
import { type CanvasKeys, ChartCanvas, type ChartEvents } from "./canvas";
import { KEY } from "./colours";
import { layOutWithDagre } from "./dagre";
import { Detail } from "./detail";
import { engine } from "./engine";
import { ExportButton } from "./export";
import { firstOf, type Graph, graphOf, groupsOf, isLoop, type Part, startsOf } from "./graph";
import { layOut, moved, type Moves, type Placed, type Point } from "./layout";
import { usePictures } from "./pictures";
import { type Preferences, storedLook, storedMoves, storedSwitch, storeLook, storeMoves, storeSwitch } from "./remembered";
import { type Room, roomIn, spread } from "./spread";
import { Starts } from "./starts";
import { allOf, type LaidTopic, together } from "./together";
import { scopeOf, topicOf, topicsOf, type View, viewName } from "./topics";
import { type At, sameAt, type Step, withoutTurns } from "./trail";
import { fontsReady } from "./words";
import "./agent-chart.css";

const IMAGES_KEY = "rolla.diagramStateImages";
const ALL: Part = { of: "all" };
const NONE: Moves = {};

interface Drawn { key: string; view: string; graph: Graph; contents: Contents; placed: Placed; /** Laid out on their own, when several are on show. */ topics?: LaidTopic[] }

export function ChartViewer({ shown, open: full, card: asCard = true, keptAs, note, tools, actions, onOpen, onClose }: {
  shown: ShownChart;
  /** Whether it covers the window. */
  open: boolean;
  /** False where something else opens it: then only the view over the window is drawn. */
  card?: boolean;
  /** The name its moved boxes are kept under. Without one, copies of a chart share them. */
  keptAs?: string;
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
  /** Someone put its boxes where they are, so it opens as they left it. */
  const own = shown.drawing !== undefined;
  const [look, setLook] = useState<Preferences>(() => ({ ...storedLook(), ...(own && { closed: false }) }));
  const [images, setImages] = useState(() => storedSwitch(IMAGES_KEY, true));
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const [faded, setFaded] = useState<ReadonlySet<string>>(new Set());
  // With several positions to start from, the chart opens on the choice between them.
  const several = useMemo(() => startsOf(chart).length > 1, [chart]);
  const home: At = several ? { of: "starts" } : ALL;
  // The way to what is on show: Escape undoes one step at a time, and then closes the chart.
  const [trail, setTrail] = useState<Step[]>([]);
  const [at, setAt] = useState<At>(home);
  const choosing = at.of === "starts";
  const part: View = at.of === "starts" ? ALL : at;
  const presence = usePresence(full, 180);
  const [chosen, setChosen] = useState<string | null>(null);
  const fullView = useRef<HTMLElement>(null);
  const keys = useRef<CanvasKeys>(null);

  // ---------- The drawing ----------

  const topics = useMemo(() => topicsOf(chart), [chart]);
  const groups = useMemo(() => topics.flatMap((topic) => groupsOf(topic.chart)), [topics]);
  const view = part.of === "all" ? "all" : `${part.of}:${part.id}`;
  // With one position in view all of its choices are shown, those that lead back to it too.
  const loops = part.of === "around" || look.loops;
  const asPut = own && part.of === "all" && !look.closed && !turned.size;
  const key = asPut ? "own" : JSON.stringify([view, look.engine, look.direction, look.closed, [...turned].sort(), loops, images]);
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
        if (asPut) { const { graph, contents, placed } = arrange(shown); return { key, view: "own", graph, contents, placed }; }
        const lay = async (within: { chart: AgentChart; part: Part }) => {
          const graph = graphOf(within.chart, { part: within.part, closed: look.closed, turned, loops });
          const contents = contentsOf(graph, images);
          const first = firstOf(graph, within.part);
          return { graph, contents, placed: look.engine === "dagre" ? layOutWithDagre(graph, contents, look.direction, first) : await layOut(engine(), graph, contents, look.direction, first) };
        };
        // Where boxes were dragged to is kept by view, and is only right for the layout they were dragged in.
        const known = { key, view: `${view} ${look.direction}${look.engine === "dagre" ? " dagre" : ""}` };
        if (part.of !== "all" || topics.length === 1) return { ...known, ...await lay(scopeOf(chart, part, topics)) };
        const list = await Promise.all(topics.map(async (topic): Promise<LaidTopic> => ({ topic, ...await lay({ chart: topic.chart, part: ALL }) })));
        return { ...known, ...allOf(list), placed: together(list, null), topics: list };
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
  const name = useMemo(() => keptAs ?? chartKey(chart), [chart, keptAs]);
  const [allMoves, setAllMoves] = useState(() => storedMoves(name));
  const undo = useRef<Array<{ key: string; id: string; from: Point }>>([]);
  const moves = (drawn && allMoves[drawn.key]) ?? NONE;
  // Over the whole window the chart takes the shape of the window, unless someone put its boxes where they are. Once it is moved or zoomed it keeps the
  // shape it has, whatever happens to the window, until all of it is fitted in again.
  const around = drawn?.view.startsWith("around:") ?? false;
  const stage = useRef<HTMLDivElement>(null);
  const [rooms, setRooms] = useState<Readonly<Record<string, Room>>>({});
  const showing = drawn?.view ?? "";
  const room = rooms[showing] ?? null;
  const measure = useRef(() => {});
  measure.current = () => {
    if (!stage.current || (room && keys.current && !keys.current.fitted(showing))) return;
    const next = roomIn(stage.current, { aside: around });
    setRooms((now) => (now[showing]?.w === next.w && now[showing].h === next.h ? now : { ...now, [showing]: next }));
  };
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    measure.current();
    const watching = new ResizeObserver(() => measure.current());
    watching.observe(element);
    return () => watching.disconnect();
  }, [presence.mounted, showing]);
  const laid = useMemo(() => {
    const filling = presence.mounted && drawn?.key !== "own" ? room : null;
    return drawn && (drawn.topics && filling ? together(drawn.topics, filling) : spread(drawn.placed, drawn.graph, filling));
  }, [drawn, room, presence.mounted]);
  const placed = useMemo(() => drawn && laid && moved(laid, drawn.graph, moves), [drawn, laid, moves]);
  const { pictures, loading } = usePictures(shown, images || own);
  const parts = useMemo(() => drawn && placed && { graph: drawn.graph, contents: drawn.contents, placed, pictures: images || drawn.key === "own" ? pictures : null }, [drawn, placed, pictures, images]);
  // The card is a picture of the chart in the shape it was laid out in.
  const cardParts = useMemo(() => drawn && parts && { ...parts, placed: moved(drawn.placed, drawn.graph, moves) }, [drawn, parts, moves]);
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

  const remember = () => setTrail([...trail, { at, turned, place: choosing ? null : keys.current?.place() ?? null }]);
  const go = (next: View) => {
    if (sameAt(next, at)) return;
    remember();
    setAt(next);
    setChosen(null);
  };
  /** The choice of where to start is the beginning: from there Escape closes the chart. */
  const restart = () => { setAt(home); setTrail([]); setChosen(null); };
  const close = () => { setChosen(null); setPlayers([]); onClose(); };
  // It begins at the beginning the next time, but not before it is out of sight.
  useEffect(() => { if (!presence.mounted) { setAt(home); setTrail([]); } }, [presence.mounted]); // `home` stays the same for a chart
  const back = () => {
    const last = trail.at(-1);
    if (!last) { close(); return; }
    setAt(last.at);
    setTurned(last.turned);
    if (last.place) keys.current?.returnTo(last.place);
    setTrail(trail.slice(0, -1));
    setChosen(null);
  };
  const escape = () => {
    const clip = players.at(-1);
    if (clip) setPlayers(clip.maximized ? [...players.slice(0, -1), { ...clip, maximized: false }] : players.slice(0, -1));
    else if (chosen) setChosen(null);
    else back();
  };
  const turn = (group: string) => {
    remember();
    const next = new Set(turned);
    if (!next.delete(group)) next.add(group);
    setTurned(next);
  };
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
    onTopic: (id) => go({ of: "topic", id }),
    onMove: asPut ? undefined : (id, by, from) => {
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
      // Held down, it would run all the way out.
      if (event.key === "Escape") { if (!event.repeat) escape(); }
      else if (choosing) return;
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

  const named = part.of === "all" ? null : viewName(chart, part, topics);
  const title = named ? `${chart.title}, ${named[0].charAt(0).toLowerCase()}${named[0].slice(1)} ${named[1]}` : chart.title;
  /** The topic that what is on show is a part of. */
  const within = topics.length > 1 && (part.of === "after" || part.of === "around") ? topicOf(topics, part.id) : undefined;

  // ---------- The frame ----------

  const copyChart = useContext(ChartCopyContext);
  const makeOwn = async () => { if (await copyChart?.(shown, name)) close(); };
  const change = (patch: Partial<Preferences>) => { const next = { ...look, ...patch }; setLook(next); storeLook(own ? { ...next, closed: storedLook().closed } : next); };
  const allClosed = groups.every((group) => look.closed !== turned.has(group.id));
  // Offered while the start is being chosen as well.
  const editing = actions ?? (copyChart && <button type="button" onClick={() => void makeOwn()} title="Make your own copy of this chart, under a name you choose"><CopyPlus /> Edit a copy</button>);
  const buttons = <>
    {groups.length > 0 && part.of !== "around" && (
      <button type="button" onClick={() => { setTurned(new Set()); setTrail(withoutTurns(trail, at)); change({ closed: !allClosed }); }} title={allClosed ? "Show the positions in every group" : "Draw every group as one box"}>
        {allClosed ? <UnfoldVertical /> : <FoldVertical />} {allClosed ? "Open groups" : "Close groups"}
      </button>
    )}
    {chart.actions.some(isLoop) && part.of !== "around" && !asPut && (
      <button type="button" onClick={() => change({ loops: !look.loops })} aria-pressed={!look.loops} title={`${look.loops ? "Hide" : "Show"} loops: actions that end in the position they start from`}><Repeat /> {look.loops ? "Hide loops" : "Show loops"}</button>
    )}
    {!asPut && <>
      <button type="button" onClick={() => change({ engine: look.engine === "elk" ? "dagre" : "elk" })} title={look.engine === "elk" ? "Arrange the boxes with Dagre instead of ELK" : "Arrange the boxes with ELK instead of Dagre"}>
        <Waypoints /> {look.engine === "elk" ? "Dagre layout" : "ELK layout"}
      </button>
      <button type="button" onClick={() => change({ direction: look.direction === "DOWN" ? "RIGHT" : "DOWN" })} title={look.direction === "DOWN" ? "Draw it from left to right" : "Draw it from top to bottom"}>
        {look.direction === "DOWN" ? <ArrowRight /> : <ArrowDown />} {look.direction === "DOWN" ? "Left to right" : "Top to bottom"}
      </button>
      <button type="button" onClick={() => { setImages(!images); storeSwitch(IMAGES_KEY, !images); }} aria-pressed={images} title={images ? "Hide the pictures in the positions" : "Show the pictures in the positions"}>
        {images ? <ImageOff /> : <ImageIcon />} {images ? "Hide pictures" : "Show pictures"}
      </button>
    </>}
    {faded.size > 0 && <button type="button" onClick={() => setFaded(new Set())} title="Bring back every faded position"><Eye /> Show all</button>}
    {Object.keys(moves).length > 0 && <button type="button" onClick={putBack} title="Put every box back where it was"><Undo2 /> Undo moves</button>}
    <ExportButton name={chart.title} onShow={{ part, loops: look.loops || asPut, images: images || asPut, title }} shown={shown} parts={parts} loading={loading} />
  </>;
  const top = !choosing && (
    <div className="chart-top">
      {(part.of !== "all" || several || trail.length > 0) && (
        <nav className="system-trail" data-depth="1" aria-label="Where you are in the chart">
          <button type="button" className="trail-out" onClick={back}><ArrowLeft /> Back<kbd>Esc</kbd></button>
          <ol>
            {several && <li><button type="button" onClick={restart}><Milestone /> Starting points</button></li>}
            {!named ? <li><span className="trail-current" aria-current="location">Full chart</span></li> : <>
              <li><button type="button" onClick={() => go(ALL)}><Workflow /> Full chart</button></li>
              {within && <li><button type="button" onClick={() => go({ of: "topic", id: within.id })}>{within.name}</button></li>}
              <li><span className="trail-current" aria-current="location"><small>{named[0]}</small>{named[1]}</span></li>
            </>}
            {part.of === "around" && <li><button type="button" onClick={() => go({ of: "after", id: part.id })}>Everything that follows</button></li>}
          </ol>
        </nav>
      )}
      <KeyBox lines={KEY("screen")} />
    </div>
  );
  const where = (clip: ChartClip) => videos[clip.video]?.title ?? "";
  const centre = part.of === "around" ? part.id : null;
  const words = chosen ?? centre;
  const reading = useMemo(() => new Set([chosen, centre].filter((id) => id !== null)), [chosen, centre]);
  const detail = words && <Detail key={words} chart={chart} id={words} where={where} onPlay={play} onClose={chosen ? () => setChosen(null) : undefined} />;
  const canvas = (card: boolean) => parts && (
    <ChartCanvas view={drawn!.view} parts={card ? cardParts! : parts} laid={card ? drawn!.placed : laid!} moves={moves} faded={faded} playing={playing} open={reading} wheelZooms={!card} still={card} aside={around} events={events} keys={card ? undefined : keys} onFit={card ? undefined : () => measure.current()} />
  );

  const unready = !parts && (error ? (
    <>
      <div className="diagram-error" role="status"><AlertTriangle /><div><p>This flow chart couldn’t be drawn.</p><small>{error}</small></div></div>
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
            <ChartFullBar title={chart.title} onClose={close}>{editing}{!choosing && buttons}</ChartFullBar>
            {top}
            <div className="diagram-modal-canvas agent-chart-stage" ref={stage}>
              {unready ? <div className="chart-full-unready">{unready}</div> : <div className="chart-behind" inert={choosing}>{canvas(false)}</div>}
              {choosing && !unready && <Starts shown={shown} topics={topics} whole={canvas(true)} onPick={go} />}
              {!choosing && <p className="chart-full-help">Click a position for what leads in and out of it · {navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl"}-click for everything that follows · 0 fits all</p>}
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
