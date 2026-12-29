import {
  Children,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ChevronsDownUp, ChevronsUpDown, Copy, FileDown, FoldVertical, Image as ImageIcon, ImageOff, LoaderCircle, Maximize2, X, Play, Route, UnfoldVertical } from "lucide-react";
import type { ChartUpdate, ChatSession, Citation, Instructional } from "../../shared/types";
import { diagramActorsInSource } from "../../shared/diagram-actors";
import { chartFromSource, changesIn, foldSystems, insideSystem, systemPath, systemsIn, systemOpenAtFirst, YOURS_MARK } from "../../shared/flow-chart";
import { DiagramSkeleton, DiagramWorkspace } from "./diagram-workspace";
import { ChartAsk } from "./chart-ask";
import { ChartKey } from "./chart-key";
import { type ChartLayout, hasLayouts, storeChartLayout, storedChartLayout } from "./chart-layout";
import { beforeFullScreen, type ChartView, lastSeen } from "./chart-views";
import { ChartInAppContext } from "./chart-owner";
import { ClipTabContext } from "./watch-opener";
import { notifyError, usePresence } from "./feedback";
import { ErrorBoundary } from "./feedback-ui";
import { reportPdfExport } from "./pdf-export";
import { type FloatingPlayer, FloatingVideoPlayers, type PlayerConnector } from "./video-players";
import { drawMermaid, measureDiagramBoxes } from "./mermaid-draw";
import { type Direction, enterView, leaveView, type Passage, passageBetween } from "./system-passage";
import { PassageNote, SystemTrail } from "./system-trail";
import { onPinch } from "./pinch";
import { zoomInPlace } from "./zoom-in-place";
import { type DiagramPalette, embedMermaidStateFrames, mermaidEvidenceReferences, type MermaidStatePreview, normalizeMermaidSource, reserveMermaidPreviewSpace, withoutClips } from "./mermaid-svg";

export function DiagramDrawer({
  hidden,
  open,
  session,
  instructionals,
  onOpenInstructional,
  onOpenEvidence,
  onClose,
}: {
  /** Out of sight behind another page, but kept as it is. */
  hidden?: boolean;
  open: boolean;
  session: ChatSession | null;
  instructionals: Instructional[];
  onOpenInstructional: (instructionalId: string) => void;
  onOpenEvidence: (citation: Citation) => void;
  onClose: () => void;
}): ReactElement | null {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), 180);
    return () => clearTimeout(timer);
  }, [open]);
  if (!mounted) return null;
  return (
    <aside
      className={`diagram-drawer${open ? "" : " closing"}`}
      aria-label="Diagrams for this analysis"
      style={hidden ? { visibility: "hidden" } : undefined}
      aria-hidden={hidden || undefined}
    >
      {/* A diagram that fails to draw keeps the rest of the window working. */}
      <ErrorBoundary label="Diagrams" resetKey={session?.id}>
        <DiagramWorkspace
          session={session}
          instructionals={instructionals}
          onOpenInstructional={onOpenInstructional}
          onOpenEvidence={onOpenEvidence}
          onClose={onClose}
        />
      </ErrorBoundary>
    </aside>
  );
}
let nextDiagramId = 0;

// Whether diagram states show their video frames. One choice for every diagram, kept between
// launches; on until turned off.
const IMAGES_KEY = "rolla.diagramStateImages";
function storedShowImages(): boolean {
  try {
    return window.localStorage.getItem(IMAGES_KEY) !== "off";
  } catch {
    return true;
  }
}

// Whether diagrams start minimised: a short strip with a small picture of the whole diagram, for
// conversations where full-size diagrams push the words apart. Each diagram opens and closes by
// itself; the last choice is what the next diagrams start as.
const MINIMISED_KEY = "rolla.diagramsMinimised";
function storedMinimised(): boolean {
  try {
    return window.localStorage.getItem(MINIMISED_KEY) === "on";
  } catch {
    return false;
  }
}

// A `title:` line, or a comment holding one, names the PDF; otherwise it is just "Diagram".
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
/** How wide a clip's player opens, in pixels. */
const PLAYER_WIDTH = 420;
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

function MermaidDiagram({
  source,
  streaming,
  citationsById,
}: {
  source: string;
  streaming: boolean;
  citationsById: Map<string, Citation>;
}): ReactElement {
  const id = useRef(`mermaid-${nextDiagramId++}`);
  const [error, setError] = useState<string | null>(null);
  // A finished drawing with what it was made from: whether it has room for frames, and the clips of
  // the states in it. Frames are only ever placed into a drawing made for them, even while a toggle
  // is still redrawing.
  const [base, setBase] = useState<{ svg: string; hasImageSpace: boolean; references: ReturnType<typeof mermaidEvidenceReferences> } | null>(null);
  const inApp = useContext(ChartInAppContext);
  const [showImages, setShowImages] = useState(() => !inApp || storedShowImages());
  // On the website there is no choice: its chart is drawn one way for everyone.
  const [layout, setLayout] = useState<ChartLayout>(() => (inApp ? storedChartLayout() : "dagre"));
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
  const [framesLoading, setFramesLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  // The state frames last loaded, reused for the print copy of the diagram.
  const frames = useRef<Map<string, MermaidStatePreview>>(new Map());
  const [svg, setSvg] = useState("");
  // Counts finished renders, so a newly drawn diagram fades in, while frames added to the same
  // drawing do not make it fade again.
  const [drawing, setDrawing] = useState({ count: 0, fades: true });
  const [floatingPlayers, setFloatingPlayers] = useState<FloatingPlayer[]>([]);
  const [connectors, setConnectors] = useState<PlayerConnector[]>([]);
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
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
  // The chart was changed: stay in the same system, or go where the change is, and light it up.
  const [drawnFrom, setDrawnFrom] = useState(normalizedSource);
  const changed = useRef<ChartUpdate | null>(null);
  const [lit, setLit] = useState<string[]>([]);
  const shownChange = useRef(true);
  if (drawnFrom !== normalizedSource) {
    const was = systemsIn(drawnFrom).find((system) => system.id === inside)?.title;
    setDrawnFrom(normalizedSource);
    setInside(systems.find((system) => system.title === was)?.id ?? null);
    setViews([]);
  }
  const showChange = (update: ChartUpdate) => { changed.current = update; };
  useEffect(() => {
    const update = changed.current;
    if (!update) return;
    changed.current = null;
    const system = systems.find((item) => item.title === update.system);
    if (system) { setSpread(false); setInside(system.id); }
    // New ones only, when there are any: they show where to look.
    const added = update.touched.filter((id) => id.startsWith("added"));
    shownChange.current = !update.touched.length;
    setLit(added.length ? added : update.touched);
    // A clip left open would lie over what changed.
    setFloatingPlayers([]);
  }, [normalizedSource, systems]);
  const canChange = useMemo(() => !streaming && chartFromSource(source, "") !== null, [source, streaming]);
  const changes = useMemo(() => changesIn(source), [source]);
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

  // A player opens beside the state it was started from, on the side with more room, so the
  // line between them is short and the rest of the diagram stays in view. It stays inside the
  // conversation (the whole window in the full-screen view), never over the list of analyses.
  const openClipTab = useContext(ClipTabContext);
  const openFloatingPlayer = (citation: Citation, node?: Element | null) => {
    // Beside a player, the clip opens there. The full-screen view covers it, so it keeps its own players.
    if (!viewing && openClipTab?.(citation)) return;
    const card = node?.querySelector(":scope > rect")?.getBoundingClientRect();
    const stateId = node?.id || undefined;
    const origin =
      node?.querySelector(".nodeLabel")?.textContent?.replace(/\s+/g, " ").trim() ||
      allReferences.find((reference) => reference.citation.id === citation.id)?.stateLabel;
    const pane = viewing ? null : diagramElement.current?.closest(".chat")?.getBoundingClientRect();
    const bounds = {
      left: (pane?.left ?? 0) + 16,
      right: (pane?.right ?? window.innerWidth) - 16,
      top: (pane?.top ?? 64) + 8,
      bottom: window.innerHeight - 18,
    };
    setFloatingPlayers((current) => {
      const duplicate = current.find(
        (item) =>
          item.citation.videoId === citation.videoId &&
          item.citation.startMs === citation.startMs &&
          item.citation.endMs === citation.endMs,
      );
      // The same clip from another state: the open player stays where it is and now belongs to
      // the state just chosen.
      if (duplicate)
        return [
          ...current.filter((item) => item.id !== duplicate.id),
          stateId ? { ...duplicate, citation, origin, stateId } : duplicate,
        ];
      const width = Math.min(PLAYER_WIDTH, bounds.right - bounds.left);
      // Roughly the player's height at that width: header, a 16:9 video and the footer.
      const height = Math.round((width * 9) / 16) + 96;
      const offset = current.length * 30;
      const within = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
      let x = within(bounds.left + 64 + offset, bounds.left, bounds.right - width);
      let y = within(bounds.top + 20 + offset, bounds.top, bounds.bottom - height);
      if (card) {
        const gap = 56;
        const right = card.right + gap;
        const left = card.left - gap - width;
        const fitsRight = right + width <= bounds.right;
        const fitsLeft = left >= bounds.left;
        if (fitsRight || fitsLeft) {
          const roomRight = bounds.right - card.right;
          const roomLeft = card.left - bounds.left;
          x = fitsRight && (!fitsLeft || roomRight >= roomLeft) ? right : left;
          y = within(card.top + card.height / 2 - height / 2, bounds.top, bounds.bottom - height);
        } else {
          // No room on either side: under the state, or over it when there is more room there.
          const below = card.bottom + gap;
          x = within(card.left + card.width / 2 - width / 2, bounds.left, bounds.right - width);
          y = below + height <= bounds.bottom || card.top - bounds.top < bounds.bottom - card.bottom
            ? within(below, bounds.top, bounds.bottom - height)
            : within(card.top - gap - height, bounds.top, bounds.bottom - height);
        }
      }
      return [
        ...current,
        { id: crypto.randomUUID(), citation, x, y, width, maximized: false, origin, stateId },
      ];
    });
  };
  const openFullScreen = () => {
    if (viewing) return;
    setViews([...views, leftAs()]);
    setViewing(true);
  };
  const closeDiagram = () => {
    setViewing(false);
    setViews(beforeFullScreen(views));
    setFloatingPlayers([]);
  };

  const refreshConnectors = useCallback(() => {
    const root =
      (viewing ? canvas.current : diagramElement.current) ??
      diagramElement.current;
    if (!root || !floatingPlayers.length) {
      setConnectors([]);
      return;
    }
    const next = floatingPlayers.flatMap((item) => {
      const citationId = item.citation.id;
      if (!citationId) return [];
      const node =
        (item.stateId ? root.querySelector(`g.node[id="${CSS.escape(item.stateId)}"]`) : null) ??
        root.querySelector(`[data-rolla-citation="${citationId}"]`)?.closest("g.node");
      // The card's outline, not the whole state: a hidden copy button hangs over its corner.
      const state = node?.querySelector(":scope > rect") ?? node;
      const player = document.querySelector<HTMLElement>(
        `[data-floating-player-id="${item.id}"]`,
      );
      if (!state || !player) return [];
      const stateBox = state.getBoundingClientRect();
      const playerBox = player.getBoundingClientRect();
      const stateCenter = {
        x: stateBox.left + stateBox.width / 2,
        y: stateBox.top + stateBox.height / 2,
      };
      const playerCenter = {
        x: playerBox.left + playerBox.width / 2,
        y: playerBox.top + playerBox.height / 2,
      };
      // A player over or under its state is joined top to bottom; beside it, side to side.
      if (playerBox.left < stateBox.right && playerBox.right > stateBox.left) {
        const above = playerCenter.y < stateCenter.y;
        const x = Math.max(playerBox.left + 24, Math.min(stateCenter.x, playerBox.right - 24));
        const from = { x, y: above ? playerBox.bottom : playerBox.top };
        const to = { x: Math.max(stateBox.left + 12, Math.min(x, stateBox.right - 12)), y: above ? stateBox.top : stateBox.bottom };
        const bend = Math.max(18, Math.abs(to.y - from.y) * 0.45) * (to.y > from.y ? 1 : -1);
        return [{ id: item.id, path: `M ${from.x} ${from.y} C ${from.x} ${from.y + bend}, ${to.x} ${to.y - bend}, ${to.x} ${to.y}`, end: to }];
      }
      const from = {
        x: playerCenter.x < stateCenter.x ? playerBox.right : playerBox.left,
        y: Math.max(
          playerBox.top + 28,
          Math.min(playerCenter.y, playerBox.bottom - 18),
        ),
      };
      const to = {
        x: playerCenter.x < stateCenter.x ? stateBox.left : stateBox.right,
        y: Math.max(
          stateBox.top + 12,
          Math.min(playerCenter.y, stateBox.bottom - 12),
        ),
      };
      const bend = Math.max(36, Math.abs(to.x - from.x) * 0.45);
      return [
        {
          id: item.id,
          path: `M ${from.x} ${from.y} C ${from.x + (to.x > from.x ? bend : -bend)} ${from.y}, ${to.x + (to.x > from.x ? -bend : bend)} ${to.y}, ${to.x} ${to.y}`,
          end: to,
        },
      ];
    });
    setConnectors(next);
  }, [floatingPlayers, viewing]);

  useLayoutEffect(() => {
    if (!floatingPlayers.length) {
      setConnectors([]);
      return;
    }
    const frame = window.requestAnimationFrame(refreshConnectors);
    const observer = new ResizeObserver(refreshConnectors);
    for (const player of document.querySelectorAll<HTMLElement>(
      "[data-floating-player-id]",
    ))
      observer.observe(player);
    window.addEventListener("resize", refreshConnectors);
    window.addEventListener("scroll", refreshConnectors, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", refreshConnectors);
      window.removeEventListener("scroll", refreshConnectors, true);
    };
    // The state node's client rect changes when the full-screen diagram is
    // transformed. Recompute after every zoom/pan commit so the connector uses
    // the same screen coordinates as the rendered SVG.
  }, [floatingPlayers, svg, viewing, zoom, pan, refreshConnectors]);

  // The same object for as long as the drawing is the same. React puts the drawing into the page
  // again whenever it is handed a new object here, even one holding the same drawing, which would
  // reload every frame and drop the marks below each time a player is moved.
  const svgHtml = useMemo(() => ({ __html: inApp ? svg : withoutClips(svg) }), [svg, inApp]);
  // The states whose clips are open are outlined, and the rest of the diagram steps back.
  // A player opened from a state lights that state alone; one opened any other way lights every
  // state that teaches from its clip.
  const playingIds = floatingPlayers
    .map((item) => (item.stateId ? `#${item.stateId}` : item.citation.id ?? ""))
    .filter(Boolean)
    .join(" ");
  useLayoutEffect(() => {
    const playing = new Set(playingIds.split(" ").filter(Boolean));
    for (const root of [diagramElement.current, canvas.current]) {
      if (!root) continue;
      let lit = false;
      for (const state of root.querySelectorAll("g.node[data-rolla-citation]")) {
        const plays = playing.has(`#${state.id}`) || playing.has(state.getAttribute("data-rolla-citation") ?? "");
        state.toggleAttribute("data-rolla-playing", plays);
        lit ||= plays;
      }
      root.toggleAttribute("data-playing", lit);
    }
  }, [playingIds, svg, viewing, fullScreen.mounted]);

  useLayoutEffect(() => {
    if (!lit.length) return;
    for (const root of [diagramElement.current, canvas.current])
      for (const id of lit) root?.querySelector(`g.node[id*="flowchart-${CSS.escape(id)}-"]`)?.setAttribute("data-rolla-new", "true");
    // Once, when the change is first drawn, it is brought into sight.
    const first = !viewing && !shownChange.current && diagramElement.current?.querySelector("[data-rolla-new]");
    if (!first) return;
    shownChange.current = true;
    const box = first.getBoundingClientRect();
    if (box.top < 120 || box.bottom > window.innerHeight - 40) first.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [lit, svg, viewing, fullScreen.mounted]);

  // Each view is drawn once, and ahead of time while the pointer is on the card that leads to it.
  const drawings = useRef(new Map<string, Promise<string>>());
  const drawView = useCallback((view: string): Promise<string> => {
    const key = `${layout} ${view}`;
    const drawn = drawings.current.get(key);
    if (drawn) return drawn;
    const drawing = drawMermaid(id.current, view, actors, "screen", undefined, layout);
    drawings.current.set(key, drawing);
    drawing.catch(() => drawings.current.delete(key));
    return drawing;
  }, [actors, layout]);
  const prepareSystem = (event: React.SyntheticEvent) => {
    const system = event.target instanceof Element ? event.target.closest("[data-rolla-system]")?.getAttribute("data-rolla-system") : null;
    if (!system || system === here) return;
    const view = insideSystem(normalizedSource, system);
    void drawView(showImages && allReferences.length ? reserveMermaidPreviewSpace(view) : view).catch(() => undefined);
  };
  // Frames loaded before are there at once; the others get a block that says they are on their way.
  const withFrames = (drawn: string, references: ReturnType<typeof mermaidEvidenceReferences>): string =>
    embedMermaidStateFrames(drawn, references, new Map(references.flatMap(({ citation }) =>
      citation.id ? [[citation.id, frames.current.get(citation.id) ?? { frameUrl: PREVIEW_PLACEHOLDER }]] : [])));

  useEffect(() => {
    let cancelled = false;

    // A code block is rebuilt for every streamed response chunk. Mermaid logs a
    // parser error for each incomplete intermediate block, so wait for the final
    // response before asking it to render.
    if (streaming) {
      setBase(null);
      setSvg("");
      setError(null);
      return () => {
        cancelled = true;
      };
    }

    // Without frames, states are drawn without the room kept for them, so the diagram is compact.
    const withImages = showImages && stateReferences.length > 0;
    const drawnSource = withImages ? presentationSource : shownSource;
    const render = async () => {
      try {
        const decorated = await drawView(drawnSource);
        if (!cancelled) {
          if (passage.current) passage.current.drawn = true;
          if (returning.current) returning.current.drawn = true;
          setBase({ svg: decorated, hasImageSpace: withImages, references: stateReferences });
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
  }, [shownSource, presentationSource, drawView, showImages, stateReferences, streaming]);

  useEffect(() => {
    let cancelled = false;
    if (!base || !base.references.length || !showImages || !base.hasImageSpace) {
      setFramesLoading(false);
      return;
    }
    setFramesLoading(true);
    const uniqueReferences = [
      ...new Map(
        base.references.map((reference) => [reference.citation.id, reference]),
      ).values(),
    ].filter(({ citation }) => citation.id && !frames.current.has(citation.id));
    if (!uniqueReferences.length) {
      setSvg(embedMermaidStateFrames(base.svg, base.references, frames.current));
      setFramesLoading(false);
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
        setFramesLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [base, showImages]);

  // Where a drawing is wider than the room for it and scrolls sideways (the website on a phone), it
  // starts at the state the reading starts from.
  useLayoutEffect(() => {
    const box = diagramElement.current;
    if (!box || box.scrollWidth <= box.clientWidth) return;
    const first = box.querySelector(".rolla-start-tag, .cluster.rollaInside")?.closest("g.node, .cluster")?.getBoundingClientRect();
    if (first) box.scrollLeft += first.left + first.width / 2 - box.getBoundingClientRect().left - box.clientWidth / 2;
  }, [drawing.count]);

  // On the website the chart is part of a page, and is pinched larger where it is.
  useEffect(() => {
    const box = diagramElement.current;
    if (inApp || minimised || !box) return;
    return zoomInPlace(box, MAX_ZOOM);
  }, [drawing.count, inApp, minimised]);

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
      // Someone writing a request types these for themselves; Escape then leaves the line they write in.
      if (event.target instanceof HTMLInputElement) { if (event.key === "Escape") event.target.blur(); return; }
      if (event.key === "Escape") {
        // One step back at a time: a clip over the chart first, then to the view come from, as it was left.
        const clip = floatingPlayers.at(-1);
        if (clip) setFloatingPlayers(clip.maximized ? [...floatingPlayers.slice(0, -1), { ...clip, maximized: false }] : floatingPlayers.slice(0, -1));
        else goBack();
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

  const toggleImages = () => {
    const next = !showImages;
    setShowImages(next);
    try {
      window.localStorage.setItem(IMAGES_KEY, next ? "on" : "off");
    } catch {
      // Not remembered, but still applied to this diagram.
    }
  };

  const switchLayout = () => {
    const next = layout === "elk" ? "dagre" : "elk";
    // Everything is somewhere else in the new drawing, so this view and those gone back to start as they
    // are first seen, with the chart itself staying where it is in the page.
    const afresh = (view: ChartView): ChartView => ({ ...view, zoom: 1, pan: { x: 0, y: 0 }, left: 0 });
    returning.current = { view: afresh(leftAs()), drawn: false };
    setViews(views.map(afresh));
    setLayout(next);
    storeChartLayout(next);
  };

  // What is on show is what is saved, so a system's PDF is named after it.
  const chartTitle = [diagramTitle(normalizedSource), ...path.map((system) => system.title)].join(", ");
  const videoIds = [...new Set(allReferences.map(({ citation }) => citation.videoId))];
  // The diagram as shown, drawn again to leave the app: with the state frames when they are on,
  // without them (and without their room) when they are off.
  const drawCopy = async (palette: DiagramPalette): Promise<string> => {
    const withImages = showImages && stateReferences.length > 0;
    const copy = await drawMermaid(
      `${id.current}-${palette}-${nextDiagramId++}`,
      withImages ? presentationSource : shownSource,
      actors,
      palette,
      true,
      layout,
    );
    return withImages ? embedMermaidStateFrames(copy, stateReferences, frames.current) : copy;
  };
  const savePdf = async (): Promise<string | null> => {
    const printSvg = await drawCopy("print");
    return window.rolla.diagrams.exportMermaidPdf(chartTitle, printSvg, measureDiagramBoxes(printSvg), videoIds);
  };
  const exportPdf = async () => {
    setExporting(true);
    await reportPdfExport(chartTitle, savePdf, () => void exportPdf());
    setExporting(false);
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.append(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
  };

  const copySource = async () => {
    await copyText(normalizedSource);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2_000);
  };

  const copyPicture = async () => {
    setCopying(true);
    try {
      await window.rolla.diagrams.copyPicture(chartTitle, await drawCopy("screen"), videoIds);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch (copyError) {
      notifyError("Couldn’t copy the picture", copyError);
    }
    setCopying(false);
  };

  const copyDiagramNode = (
    event: React.MouseEvent<HTMLDivElement>,
  ): boolean => {
    const target =
      event.target instanceof Element
        ? event.target.closest<SVGGElement>("[data-rolla-copy-node]")
        : null;
    const text = target?.getAttribute("data-rolla-copy-node");
    if (!target || !text) return false;
    event.preventDefault();
    event.stopPropagation();
    void copyText(text);
    target.setAttribute("data-rolla-copied", "true");
    window.setTimeout(() => target.removeAttribute("data-rolla-copied"), 1_200);
    return true;
  };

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

  const openDiagramCitation = (event: React.MouseEvent<HTMLDivElement>) => {
    const target =
      event.target instanceof Element
        ? event.target.closest("[data-rolla-citation]")
        : null;
    const citation = target
      ? citationsById.get(target.getAttribute("data-rolla-citation") ?? "")
      : undefined;
    if (!citation) return;
    event.preventDefault();
    event.stopPropagation();
    openFloatingPlayer(citation, target?.closest("g.node"));
  };
  // Enter or Space on a focused state plays its clip, as a click does.
  const openDiagramCitationWithKey = (event: React.KeyboardEvent<HTMLDivElement>): boolean => {
    if (event.key !== "Enter" && event.key !== " ") return false;
    const target = event.target instanceof Element ? event.target.closest("[data-rolla-citation]") : null;
    const citation = target ? citationsById.get(target.getAttribute("data-rolla-citation") ?? "") : undefined;
    if (!citation) return false;
    event.preventDefault();
    event.stopPropagation();
    openFloatingPlayer(citation, target?.closest("g.node"));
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
      <ChartKey actors={actors} yours={normalizedSource.includes(YOURS_MARK)} />
    </div>
  );
  const passageNote = note && <PassageNote key={note.count} direction={note.direction} title={note.title} top={note.top} />;
  const imagesButton = inApp && stateReferences.length > 0 && (
    <button
      type="button"
      onClick={toggleImages}
      aria-pressed={showImages}
      title={showImages ? "Hide the clips inside the states" : "Show the clips inside the states"}
    >
      {showImages ? <ImageOff /> : <ImageIcon />} {showImages ? "Hide clips" : "Show clips"}
    </button>
  );
  // Named after what pressing it gives, like the buttons beside it.
  const layoutButton = inApp && hasLayouts(normalizedSource) && (
    <button
      type="button"
      onClick={switchLayout}
      title={layout === "elk" ? "Draw the arrows as short as they can be, though more of them cross" : "Lead the arrows around each other, though some take a longer way"}
    >
      <Route /> {layout === "elk" ? "Shorter arrows" : "Fewer crossings"}
    </button>
  );
  const copyButton = inApp && (
    <button
      type="button"
      onClick={() => void copyPicture()}
      disabled={!svg || copying || framesLoading}
      aria-busy={copying || undefined}
      title="Copy the whole chart as a picture, to paste in a message or a post"
    >
      {copying ? <LoaderCircle className="spin" /> : <Copy />} {copying ? "Copying…" : copied ? "Copied" : "Copy picture"}
    </button>
  );
  const exportButton = inApp && (
    <button
      type="button"
      onClick={() => void exportPdf()}
      // While frames load the drawing still has placeholders in their place; wait for the real ones.
      disabled={!svg || exporting || framesLoading}
      aria-busy={exporting || undefined}
      title="Save the diagram as a PDF that prints on A4"
    >
      {exporting ? <LoaderCircle className="spin" /> : <FileDown />}{" "}
      {exporting ? "Creating…" : framesLoading ? "Loading clips…" : "PDF"}
    </button>
  );
  const hasClips = inApp && stateReferences.length > 0;
  const states = allReferences.length;

  // While the answer streams the diagram is still being written; after that it takes a moment to
  // draw. Either way, a placeholder of its shape holds its place.
  if (!svg && (streaming || !error)) {
    return (
      <div className="diagram-shell">
        <DiagramSkeleton
          label={streaming ? "Writing the diagram" : "Drawing the diagram"}
          status={streaming ? "Writing the diagram…" : undefined}
          height={220}
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className="diagram-shell">
        <div className="diagram diagram-error fade-in" role="status">
          <AlertTriangle />
          <div>
            <p>This Mermaid diagram could not be rendered.</p>
            <small>
              {error || "Copy the source to inspect or correct it."}
            </small>
            {/* The source still says what the diagram meant, so it can be read even when it can't be drawn. */}
            <details className="diagram-source">
              <summary>Show the source</summary>
              <pre>{normalizedSource}</pre>
            </details>
          </div>
        </div>
        <div className="diagram-actions">
          <button
            type="button"
            onClick={() => void copySource()}
            aria-label="Copy Mermaid source"
          >
            <Copy /> {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="diagram-shell">
        <div className="diagram-bar">
          <span className="diagram-hint">
            {minimised ? (
              `${diagramTitle(normalizedSource)} · ${states} ${states === 1 ? "state" : "states"}`
            ) : systems.length > 0 && !here && !spread ? (
              diagramTitle(normalizedSource)
            ) : hasClips && showImages ? (
              <>
                <Play aria-hidden="true" /> Click a state to play its clip
              </>
            ) : (
              diagramTitle(normalizedSource)
            )}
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
            {!minimised && layoutButton}
            {!minimised && imagesButton}
            {!minimised && copyButton}
            {!minimised && exportButton}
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
            if (copyDiagramNode(event) || passSystem(event)) return;
            openDiagramCitation(event);
            if (!event.defaultPrevented && svg) openFullScreen();
          }}
          onKeyDown={(event) => {
            if (!minimised && (passSystem(event) || openDiagramCitationWithKey(event))) return;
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
        {!minimised && canChange && <ChartAsk source={source} inside={path.at(-1)?.title ?? null} changes={changes} onChanged={showChange} />}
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
                onClick={(event) => {
                  if (copyDiagramNode(event) || passSystem(event)) return;
                  openDiagramCitation(event);
                }}
                onKeyDown={(event) => void (passSystem(event) || openDiagramCitationWithKey(event))}
                dangerouslySetInnerHTML={svgHtml}
              />
              </div>
              <div className="diagram-ghosts" ref={fullGhosts} aria-hidden="true" />
              {passageNote}
            </div>
            {canChange && <ChartAsk source={source} inside={path.at(-1)?.title ?? null} changes={changes} onChanged={showChange} />}
            <div className="diagram-modal-actions">
              {copyButton}
              {systemButtons}
              {layoutButton}
              {imagesButton}
              {exportButton}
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
      {connectors.length > 0 && (
        <svg className="video-player-connectors" aria-hidden="true">
          {connectors.map((connector) => (
            <g key={connector.id}>
              <path d={connector.path} />
              <circle cx={connector.end.x} cy={connector.end.y} r="4" />
            </g>
          ))}
        </svg>
      )}
      <FloatingVideoPlayers
        players={floatingPlayers}
        onClose={(id) =>
          setFloatingPlayers((current) =>
            current.filter((item) => item.id !== id),
          )
        }
        onUpdate={(id, patch) =>
          setFloatingPlayers((current) =>
            current.map((item) =>
              item.id === id ? { ...item, ...patch } : item,
            ),
          )
        }
        onFocus={(id) =>
          setFloatingPlayers((current) => [
            ...current.filter((item) => item.id !== id),
            current.find((item) => item.id === id)!,
          ])
        }
      />
    </>
  );
}

export function MarkdownPre({
  children,
  streaming,
  citationsById,
}: {
  children?: ReactNode;
  streaming: boolean;
  citationsById: Map<string, Citation>;
}): ReactElement {
  const child = Children.toArray(children)[0];
  if (
    isValidElement<{ className?: string; children?: ReactNode }>(child) &&
    /(?:^|\s)language-mermaid(?:\s|$)/.test(child.props.className ?? "")
  ) {
    const source = String(child.props.children ?? "").replace(/\n$/, "");
    return (
      <MermaidDiagram
        source={source}
        streaming={streaming}
        citationsById={citationsById}
      />
    );
  }
  return <pre>{children}</pre>;
}
