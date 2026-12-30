// The website's live flow chart: a Mermaid drawing whose systems open one inside the other, full screen or
// in the page. Rolla drew its charts this way until December 2026; the page keeps the one it shows.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ChevronsDownUp, ChevronsUpDown, FoldVertical, Maximize2, UnfoldVertical, X } from "lucide-react";
import type { Citation } from "../../shared/types";
import { DiagramSkeleton } from "../../renderer/src/diagram-skeleton";
import { usePresence } from "../../renderer/src/feedback";
import { onPinch } from "../../renderer/src/pinch";
import { ChartKey } from "./chart-key";
import { beforeFullScreen, type ChartView, lastSeen } from "./chart-views";
import { diagramActorsInSource } from "./diagram-actors";
import { foldSystems, insideSystem, systemPath, systemsIn, systemOpenAtFirst } from "./flow-chart";
import { drawMermaid } from "./mermaid-draw";
import { embedMermaidStateFrames, mermaidEvidenceReferences, type MermaidStatePreview, normalizeMermaidSource, reserveMermaidPreviewSpace, withoutClips } from "./mermaid-svg";
import { type Direction, enterView, leaveView, type Passage, passageBetween } from "./system-passage";
import { PassageNote, SystemTrail } from "./system-trail";
import { zoomInPlace } from "./zoom-in-place";

let nextDiagramId = 0;

// Whether the chart is minimised: a short strip with a small picture of the whole of it.
const MINIMISED_KEY = "rolla.diagramsMinimised";
function storedMinimised(): boolean {
  try {
    return window.localStorage.getItem(MINIMISED_KEY) === "on";
  } catch {
    return false;
  }
}

// A `title:` line, or a comment holding one, names it.
function diagramTitle(source: string): string {
  return source.match(/^\s*(?:%%\s*)?title:\s*(.+?)\s*$/m)?.[1]?.replace(/^["']|["']$/g, "") || "Diagram";
}

// Stands in for each state's video frame while the frames load: a gray block that pulses like
// the other placeholders. The frames replace it as they arrive.
const MIN_ZOOM = 0.5;
/** Enough to read a chart with every system open, which is many screens wide. */
const MAX_ZOOM = 8;
/** How far, in pixels, a press moves before it drags the drawing rather than clicks what is under it.
    A finger is never quite still. */
const MOUSE_DRAG = 4;
const FINGER_DRAG = 10;
const PREVIEW_PLACEHOLDER = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9" preserveAspectRatio="none"><rect width="16" height="9" fill="#1a201b"><animate attributeName="fill" values="#1a201b;#263027;#1a201b" dur="1.5s" repeatCount="indefinite"/></rect></svg>',
)}`;

/** A small "Click to view" that follows the pointer over a diagram, except over its own buttons. */
function useClickTip(): { props: { onMouseMove: (event: React.MouseEvent) => void; onMouseLeave: () => void }; hide: () => void; node: ReactElement | null } {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const hide = useCallback(() => setAt(null), []);
  useEffect(() => {
    window.addEventListener("blur", hide);
    return () => window.removeEventListener("blur", hide);
  }, [hide]);
  return {
    props: {
      onMouseMove: (event) =>
        setAt(event.target instanceof Element && event.target.closest("[data-rolla-copy-node], [data-rolla-system], [data-rolla-leave]") ? null : { x: event.clientX, y: event.clientY }),
      onMouseLeave: hide,
    },
    hide,
    // In the page itself, so nothing around the diagram cuts it off; it turns to the pointer's
    // other side near the window's right and bottom edges.
    node: at && createPortal(
      <div
        className="diagram-tip"
        aria-hidden="true"
        style={{
          left: at.x,
          top: at.y,
          transform: `translate(${at.x > window.innerWidth - 120 ? "calc(-100% - 10px)" : "14px"}, ${at.y > window.innerHeight - 50 ? "calc(-100% - 8px)" : "16px"})`,
        }}
      >
        Click to view
      </div>,
      document.body,
    ),
  };
}

export function MermaidDiagram({ source, citationsById }: { source: string; citationsById: Map<string, Citation> }): ReactElement {
  const id = useRef(`mermaid-${nextDiagramId++}`);
  const [error, setError] = useState<string | null>(null);
  // A finished drawing with the clips of the states in it, for their pictures.
  const [base, setBase] = useState<{ svg: string; references: ReturnType<typeof mermaidEvidenceReferences> } | null>(null);
  const [minimised, setMinimised] = useState(storedMinimised);
  const toggleMinimised = () => {
    const next = !minimised;
    setMinimised(next);
    try {
      window.localStorage.setItem(MINIMISED_KEY, next ? "on" : "off");
    } catch {
      /* Remembering the choice is a convenience. */
    }
  };
  const clickTip = useClickTip();
  const frames = useRef<Map<string, MermaidStatePreview>>(new Map());
  const [svg, setSvg] = useState("");
  // Counts finished renders, so a newly drawn diagram fades in, while frames added to the same
  // drawing do not make it fade again.
  const [drawing, setDrawing] = useState({ count: 0, fades: true });
  const [viewing, setViewing] = useState(false);
  // The full-screen view fades in and out instead of appearing at once.
  const fullScreen = usePresence(viewing, 180);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  // Keep these in sync with state so rapid wheel events always use the most
  // recent transform, even before React has rendered the previous event.
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const dragStart = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
  } | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const diagramElement = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  /** The press now ending moved the drawing, so it is not a click on the card it began on. */
  const dragged = useRef(false);
  const normalizedSource = useMemo(
    () => normalizeMermaidSource(source),
    [source],
  );
  // A large chart comes divided into systems. The whole chart shows each as one card; going inside
  // one shows its positions, and around them only what they lead to. A system can hold others.
  const systems = useMemo(() => systemsIn(normalizedSource), [normalizedSource]);
  const [inside, setInside] = useState(() => systemOpenAtFirst(normalizedSource));
  const path = useMemo(() => systemPath(systems, inside), [systems, inside]);
  const here = path.at(-1)?.id ?? null;
  // Every system open at once, for the chart as one large drawing.
  const [spread, setSpread] = useState(false);
  // The views come through to get here, each as it was left, and the one now being gone back to.
  const [views, setViews] = useState<ChartView[]>([]);
  const returning = useRef<{ view: ChartView; drawn: boolean } | null>(null);
  const shownSource = useMemo(
    () => (spread ? normalizedSource : here ? insideSystem(normalizedSource, here) : foldSystems(normalizedSource, new Set())),
    [normalizedSource, here, spread],
  );
  // The view being left, until the next one is drawn, and the words shown on the way.
  const passage = useRef<Passage | null>(null);
  const [note, setNote] = useState<{ count: number; direction: Direction; title: string; top: number } | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), 1_150);
    return () => window.clearTimeout(timer);
  }, [note]);
  const stage = useRef<HTMLDivElement>(null);
  const camera = useRef<HTMLDivElement>(null);
  const ghosts = useRef<HTMLDivElement>(null);
  const fullCamera = useRef<HTMLDivElement>(null);
  const fullGhosts = useRef<HTMLDivElement>(null);
  const presentationSource = useMemo(
    () => reserveMermaidPreviewSpace(shownSource),
    [shownSource],
  );
  const actors = useMemo(
    () => diagramActorsInSource(normalizedSource),
    [normalizedSource],
  );
  // The clips of the states on show, and of all of them, folded away or not.
  const stateReferences = useMemo(
    () => mermaidEvidenceReferences(shownSource, citationsById),
    [shownSource, citationsById],
  );
  const allReferences = useMemo(
    () => mermaidEvidenceReferences(normalizedSource, citationsById),
    [normalizedSource, citationsById],
  );

  const updateZoom = (nextZoom: number) => {
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
  };

  const updatePan = (nextPan: { x: number; y: number }) => {
    panRef.current = nextPan;
    setPan(nextPan);
  };

  const resetViewport = () => {
    updateZoom(1);
    updatePan({ x: 0, y: 0 });
  };

  const openFullScreen = () => {
    if (viewing) return;
    setViews([...views, leftAs()]);
    setViewing(true);
  };
  const closeDiagram = () => {
    setViewing(false);
    setViews(beforeFullScreen(views));
  };

  // The same object for as long as the drawing is the same. React puts the drawing into the page
  // again whenever it is handed a new object here, even one holding the same drawing, which would
  // reload every frame.
  const svgHtml = useMemo(() => ({ __html: withoutClips(svg) }), [svg]);
  // Each view is drawn once, and ahead of time while the pointer is on the card that leads to it.
  const drawings = useRef(new Map<string, Promise<string>>());
  const drawView = useCallback((view: string): Promise<string> => {
    const drawn = drawings.current.get(view);
    if (drawn) return drawn;
    const drawing = drawMermaid(id.current, view, actors, "screen");
    drawings.current.set(view, drawing);
    drawing.catch(() => drawings.current.delete(view));
    return drawing;
  }, [actors]);
  const prepareSystem = (event: React.SyntheticEvent) => {
    const system = event.target instanceof Element ? event.target.closest("[data-rolla-system]")?.getAttribute("data-rolla-system") : null;
    if (!system || system === here) return;
    const view = insideSystem(normalizedSource, system);
    void drawView(allReferences.length ? reserveMermaidPreviewSpace(view) : view).catch(() => undefined);
  };
  // Frames loaded before are there at once; the others get a block that says they are on their way.
  const withFrames = (drawn: string, references: ReturnType<typeof mermaidEvidenceReferences>): string =>
    embedMermaidStateFrames(drawn, references, new Map(references.flatMap(({ citation }) =>
      citation.id ? [[citation.id, frames.current.get(citation.id) ?? { frameUrl: PREVIEW_PLACEHOLDER }]] : [])));

  useEffect(() => {
    let cancelled = false;

    // Where no state has a picture, none gets room for one.
    const withImages = stateReferences.length > 0;
    const drawnSource = withImages ? presentationSource : shownSource;
    const render = async () => {
      try {
        const decorated = await drawView(drawnSource);
        if (!cancelled) {
          if (passage.current) passage.current.drawn = true;
          if (returning.current) returning.current.drawn = true;
          setBase({ svg: decorated, references: stateReferences });
          setSvg(withImages ? withFrames(decorated, stateReferences) : decorated);
          // Coming from another view, the camera's move takes the place of the fade.
          const fades = !passage.current;
          setDrawing(({ count }) => ({ count: count + 1, fades }));
          setError(null);
        }
      } catch (renderError) {
        if (!cancelled) {
          setError(
            renderError instanceof Error
              ? renderError.message
              : "This Mermaid diagram could not be rendered.",
          );
        }
      }
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [shownSource, presentationSource, drawView, stateReferences]);

  useEffect(() => {
    let cancelled = false;
    if (!base?.references.length) return;
    const uniqueReferences = [
      ...new Map(
        base.references.map((reference) => [reference.citation.id, reference]),
      ).values(),
    ].filter(({ citation }) => citation.id && !frames.current.has(citation.id));
    if (!uniqueReferences.length) {
      setSvg(embedMermaidStateFrames(base.svg, base.references, frames.current));
      return;
    }
    const workers = Math.min(3, uniqueReferences.length);
    // Placeholders first, so each state shows where its frame will be.
    setSvg(withFrames(base.svg, base.references));
    let nextIndex = 0;
    const loadPreview = async (): Promise<
      Array<[string, MermaidStatePreview]>
    > => {
      const entries: Array<[string, MermaidStatePreview]> = [];
      while (nextIndex < uniqueReferences.length) {
        const reference = uniqueReferences[nextIndex++];
        const id = reference.citation.id;
        if (!id) continue;
        // A frame that can't be made leaves its state without a picture; the rest still load.
        try {
          const frameUrl = await window.rolla.media.frame(
            reference.citation.videoId,
            reference.citation.startMs,
          );
          if (frameUrl) entries.push([id, { frameUrl }]);
        } catch (frameError) {
          console.warn("A diagram frame couldn’t be made", frameError);
        }
      }
      return entries;
    };
    void Promise.all(Array.from({ length: workers }, loadPreview)).then(
      (groups) => {
        if (cancelled) return;
        frames.current = new Map([...frames.current, ...groups.flat()]);
        setSvg(embedMermaidStateFrames(base.svg, base.references, frames.current));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [base]);

  // Where a drawing is wider than the room for it and scrolls sideways (on a phone), it
  // starts at the state the reading starts from.
  useLayoutEffect(() => {
    const box = diagramElement.current;
    if (!box || box.scrollWidth <= box.clientWidth) return;
    const first = box.querySelector(".rolla-start-tag, .cluster.rollaInside")?.closest("g.node, .cluster")?.getBoundingClientRect();
    if (first) box.scrollLeft += first.left + first.width / 2 - box.getBoundingClientRect().left - box.clientWidth / 2;
  }, [drawing.count]);

  // The chart is part of a page, and is pinched larger where it is.
  useEffect(() => {
    const box = diagramElement.current;
    if (minimised || !box) return;
    return zoomInPlace(box, MAX_ZOOM);
  }, [drawing.count, minimised]);

  /** What the chart is scrolled by in the page, and where its top is in that. */
  const placeInPage = () => {
    const shell = stage.current?.closest<HTMLElement>(".diagram-shell") ?? null;
    let scroller = shell?.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const edge = scroller ? scroller.getBoundingClientRect().top : 0;
    return { shell, scroller: scroller ?? document.scrollingElement, edge, top: shell ? shell.getBoundingClientRect().top - edge : 0 };
  };
  /** The view on show, as it is now. */
  const leftAs = (): ChartView => ({ inside: here, spread, full: viewing, zoom: zoomRef.current, pan: panRef.current, top: placeInPage().top, left: diagramElement.current?.scrollLeft ?? 0 });

  // Into or out of a system: the next view is in the page, so the camera can go to it.
  useLayoutEffect(() => {
    const leaving = passage.current?.drawn ? passage.current : null;
    const back = returning.current?.drawn ? returning.current.view : null;
    const root = viewing ? canvas.current : stage.current;
    const [moved, host] = viewing ? [fullCamera.current, fullGhosts.current] : [camera.current, ghosts.current];
    if ((!leaving && !back) || !root || !moved || !host) return;
    passage.current = null;
    returning.current = null;
    if (viewing) {
      // A new view starts where it can be read from, and one gone back to is as it was left. The
      // camera's own move goes on top of that.
      const { zoom, pan } = back ?? { zoom: 1, pan: { x: 0, y: 0 } };
      updateZoom(zoom);
      updatePan(pan);
      const drawing = root.querySelector<HTMLElement>(".diagram-modal-svg");
      if (drawing) drawing.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    } else if (back) {
      const { scroller, top } = placeInPage();
      if (scroller instanceof HTMLElement) {
        // The browser keeps what is in sight in place when something above it changes size, which would
        // scroll away again from where the chart is put back.
        scroller.style.setProperty("overflow-anchor", "none");
        window.setTimeout(() => scroller.style.removeProperty("overflow-anchor"), 700);
        scroller.scrollBy({ top: top - back.top, behavior: "instant" });
      }
      if (diagramElement.current) diagramElement.current.scrollLeft = back.left;
    } else {
      // A chart scrolled partly out of sight comes back to its top, where the bar says where you are.
      const { shell, top } = placeInPage();
      if (shell && top < (parseFloat(getComputedStyle(shell).scrollMarginTop) || 0)) shell.scrollIntoView({ block: "start", behavior: "instant" });
    }
    // A height that grows into place would have the browser scroll away from where it was put back.
    if (leaving) enterView(leaving, { root, camera: moved, ghosts: host, stretch: viewing || back ? null : stage.current });
  }, [svg, viewing]);

  /** Shows a system, or with null the whole chart, going there from the view on show; `back` is how it was left before. */
  const show = (next: string | null, everything: boolean, back: ChartView | null) => {
    const root = viewing ? canvas.current : stage.current;
    const move = everything ? null : passageBetween(systems, here, next);
    returning.current = back && { view: back, drawn: false };
    if (move && root) {
      passage.current = leaveView(root, move, here);
      const box = root.getBoundingClientRect();
      setNote((last) => ({
        count: (last?.count ?? 0) + 1,
        direction: move.direction,
        title: systems.find((system) => system.id === next)?.title ?? "the whole chart",
        // The middle of what can be seen of the chart.
        top: (Math.max(0, box.top) + Math.min(window.innerHeight, box.bottom)) / 2 - box.top,
      }));
    }
    setSpread(everything);
    setInside(next);
  };
  const goTo = (next: string | null) => {
    if (next === here && !spread) return;
    if (next !== null && !path.some((system) => system.id === next)) {
      setViews([...views, leftAs()]);
      show(next, false, null);
      return;
    }
    // Out, to a view come through on the way in or, when the chart opened further in, to a new one.
    const seen = lastSeen(views, next, viewing);
    if (seen >= 0) setViews(views.slice(0, seen));
    show(next, false, views[seen] ?? null);
  };
  const goOut = () => goTo(path.at(-2)?.id ?? null);
  const toggleSpread = () => {
    if (spread) { goTo(null); return; }
    setViews([...views, leftAs()]);
    show(null, true, null);
  };
  const cameFrom = views.at(-1);
  /** Undoes the last step in, whatever it was: into a system, every system opened, or full screen. */
  const goBack = () => {
    if (viewing && !cameFrom?.full) {
      closeDiagram();
      // The chart in the page is as it was before full screen, too.
      if (cameFrom && (cameFrom.inside !== here || cameFrom.spread !== spread)) {
        returning.current = { view: cameFrom, drawn: false };
        setSpread(cameFrom.spread);
        setInside(cameFrom.inside);
      }
    } else if (cameFrom) {
      setViews(views.slice(0, -1));
      show(cameFrom.inside, cameFrom.spread, cameFrom);
    } else if (here) goOut();
  };

  useEffect(() => {
    if (viewing) resetViewport();
  }, [viewing]);
  // Without a list of what it depends on: Escape does what it says for the view on show now.
  useEffect(() => {
    if (!viewing) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        goBack();
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        updateZoom(Math.min(MAX_ZOOM, zoomRef.current + 0.2));
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        updateZoom(Math.max(MIN_ZOOM, zoomRef.current - 0.2));
      } else if (event.key === "0") {
        event.preventDefault();
        resetViewport();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  });

  useEffect(() => {
    const element = canvas.current;
    if (!viewing || !element) return;
    // The drawing is moved after it is scaled around its own middle. Where the point under the
    // cursor or the fingers is from there, unscaled, is what has to stay the same.
    const fromMiddle = (x: number, y: number) => {
      const bounds = element.getBoundingClientRect();
      const drawing = element.querySelector<HTMLElement>(".diagram-modal-svg");
      return {
        x: x - bounds.left - (drawing ? drawing.offsetLeft + drawing.offsetWidth / 2 : bounds.width / 2),
        y: y - bounds.top - (drawing ? drawing.offsetTop + drawing.offsetHeight / 2 : bounds.height / 2),
      };
    };
    let held = { x: 0, y: 0 };
    const hold = (x: number, y: number) => {
      const at = fromMiddle(x, y);
      held = { x: (at.x - panRef.current.x) / zoomRef.current, y: (at.y - panRef.current.y) / zoomRef.current };
    };
    const zoomTo = (next: number, x: number, y: number) => {
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
      const at = fromMiddle(x, y);
      updatePan({ x: at.x - held.x * nextZoom, y: at.y - held.y * nextZoom });
      updateZoom(nextZoom);
    };
    const zoomWithWheel = (event: WheelEvent) => {
      event.preventDefault();
      // Ctrl is how a trackpad's pinch comes, which is answered below.
      if (event.ctrlKey) return;
      hold(event.clientX, event.clientY);
      zoomTo(zoomRef.current + (event.deltaY < 0 ? 0.1 : -0.1), event.clientX, event.clientY);
    };
    element.addEventListener("wheel", zoomWithWheel, { passive: false });
    const stopPinching = onPinch(element, ({ starts, ratio, x, y }) => {
      if (starts) hold(x, y);
      zoomTo(zoomRef.current * ratio, x, y);
    });
    return () => {
      element.removeEventListener("wheel", zoomWithWheel);
      stopPinching();
    };
    // The full-screen view mounts a render after `viewing` turns on, so wait for it: until then
    // there is no canvas to listen on.
  }, [viewing, fullScreen.mounted]);

  /** Goes into the system whose card or name was pressed, or out of the one whose own name was. */
  const passSystem = (event: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>): boolean => {
    const key = "key" in event ? event.key : null;
    const target = event.target instanceof Element ? event.target.closest("[data-rolla-system], [data-rolla-leave]") : null;
    // Full-screen, Escape is answered for the whole window.
    const back = key === "Escape" && !viewing && Boolean(here || cameFrom);
    if ((key && key !== "Enter" && key !== " " && !back) || (!target && !back)) return false;
    event.preventDefault();
    event.stopPropagation();
    if (back) { goBack(); return true; }
    if (target?.hasAttribute("data-rolla-leave")) { goOut(); return true; }
    target?.setAttribute("data-rolla-opening", "true");
    goTo(target?.getAttribute("data-rolla-system") ?? null);
    return true;
  };

  const systemButtons = systems.length > 0 && (
    <button
      type="button"
      onClick={toggleSpread}
      title={spread ? "Fold every system into one card" : "Draw the whole chart with every system open"}
    >
      {spread ? <FoldVertical /> : <UnfoldVertical />} {spread ? "Fold systems" : "Open all"}
    </button>
  );
  // Where you are and what the lines mean: both stay in place while the drawing moves under them.
  const chartTop = (fullScreenView: boolean) => (
    <div className="chart-top">
      {systems.length > 0 && <SystemTrail systems={systems} here={here} spread={spread} escape={fullScreenView && Boolean(cameFrom?.full && !cameFrom.spread) && cameFrom?.inside === (path.at(-2)?.id ?? null)} onGo={goTo} />}
      <ChartKey actors={actors} />
    </div>
  );
  const passageNote = note && <PassageNote key={note.count} direction={note.direction} title={note.title} top={note.top} />;
  const states = allReferences.length;
  const title = diagramTitle(normalizedSource);

  // It takes a moment to draw; a placeholder of its shape holds its place.
  if (!svg && !error) return <div className="diagram-shell"><DiagramSkeleton label="Drawing the chart" height={220} /></div>;

  if (error) {
    return (
      <div className="diagram-shell">
        <div className="diagram diagram-error fade-in" role="status">
          <AlertTriangle />
          <div><p>This chart could not be drawn.</p><small>{error}</small></div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="diagram-shell">
        <div className="diagram-bar">
          <span className="diagram-hint">
            {minimised ? `${title} · ${states} ${states === 1 ? "state" : "states"}` : title}
          </span>
          <div className="diagram-actions">
            <button
              type="button"
              onClick={toggleMinimised}
              aria-pressed={minimised}
              aria-label={minimised ? "Show the diagram at full size" : "Minimise the diagram"}
              title={minimised ? "Show the diagram at full size here" : "Shrink the diagram to a small strip"}
            >
              {minimised ? <ChevronsUpDown /> : <ChevronsDownUp />} {minimised ? "Show" : "Minimise"}
            </button>
            {!minimised && systemButtons}
            <button
              type="button"
              onClick={openFullScreen}
              aria-label="View diagram full screen"
              title="Full screen"
              disabled={!svg}
            >
              <Maximize2 /> Expand
            </button>
          </div>
        </div>
        <div className="diagram-view">
        {!minimised && chartTop(false)}
        <div className="diagram-stage" ref={stage} data-depth={minimised ? 0 : path.length}>
          <div className="diagram-camera" ref={camera}>
        <div
          key={drawing.count}
          className={`diagram${drawing.fades ? " diagram-drawn" : ""}${minimised ? " minimised" : ""}`}
          ref={diagramElement}
          aria-label="Diagram. Click it to view it full screen."
          role="button"
          tabIndex={svg ? 0 : -1}
          {...clickTip.props}
          onPointerOver={prepareSystem}
          onClick={(event) => {
            clickTip.hide();
            // Minimised, the states are too small to pick out: any click opens the full view.
            if (minimised) { if (svg) openFullScreen(); return; }
            if (!passSystem(event) && svg) openFullScreen();
          }}
          onKeyDown={(event) => {
            if (!minimised && passSystem(event)) return;
            if (svg && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              openFullScreen();
            }
          }}
          dangerouslySetInnerHTML={svg ? svgHtml : undefined}
        />
          </div>
          <div className="diagram-ghosts" ref={ghosts} aria-hidden="true" />
          {!viewing && passageNote}
        </div>
        </div>
        {!viewing && clickTip.node}
      </div>
      {fullScreen.mounted && (
        <div
          className="diagram-modal"
          data-presence={fullScreen.state}
          role="presentation"
          onMouseDown={closeDiagram}
        >
          <section
            className="diagram-modal-content"
            role="dialog"
            aria-modal="true"
            aria-label="Diagram full-screen view"
            tabIndex={-1}
            onMouseDown={(event) => event.stopPropagation()}
          >
            {chartTop(true)}
            <div
              className="diagram-modal-canvas"
              data-depth={path.length}
              ref={canvas}
              onPointerOver={prepareSystem}
              onPointerDown={(event) => {
                // A second finger makes it a pinch, which moves the drawing itself.
                if (!event.isPrimary) {
                  dragStart.current = null;
                  setDragging(false);
                  return;
                }
                dragged.current = false;
                if (event.button !== 0) return;
                dragStart.current = {
                  x: event.clientX,
                  y: event.clientY,
                  panX: panRef.current.x,
                  panY: panRef.current.y,
                };
              }}
              onPointerMove={(event) => {
                if (!dragStart.current) return;
                // Let go outside the view, before the press had become a drag.
                if (!event.buttons) {
                  dragStart.current = null;
                  return;
                }
                if (!dragged.current) {
                  const moved = Math.hypot(event.clientX - dragStart.current.x, event.clientY - dragStart.current.y);
                  if (moved < (event.pointerType === "mouse" ? MOUSE_DRAG : FINGER_DRAG)) return;
                  dragged.current = true;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setDragging(true);
                }
                updatePan({
                  x:
                    dragStart.current.panX +
                    event.clientX -
                    dragStart.current.x,
                  y:
                    dragStart.current.panY +
                    event.clientY -
                    dragStart.current.y,
                });
              }}
              onPointerUp={() => {
                dragStart.current = null;
                setDragging(false);
              }}
              onPointerCancel={() => {
                dragStart.current = null;
                setDragging(false);
              }}
              // The browser's own dragging of links would end ours.
              onDragStart={(event) => event.preventDefault()}
              onClickCapture={(event) => {
                if (!dragged.current) return;
                dragged.current = false;
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <div className="diagram-camera" ref={fullCamera}>
              <div
                className={`diagram-modal-svg${dragging ? " dragging" : ""}`}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                }}
                onClick={(event) => void passSystem(event)}
                onKeyDown={(event) => void passSystem(event)}
                dangerouslySetInnerHTML={svgHtml}
              />
              </div>
              <div className="diagram-ghosts" ref={fullGhosts} aria-hidden="true" />
              {passageNote}
            </div>
            <div className="diagram-modal-actions">
              {systemButtons}
              <button
                type="button"
                onClick={closeDiagram}
                aria-label="Close full-screen diagram"
              >
                <X /> Close
              </button>
              <span className="diagram-zoom-help">
                Drag to pan · Pinch, scroll or +/− to zoom · 0 to reset
              </span>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
