import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { AlertTriangle, Copy, FileDown, GitBranch, Image as ImageIcon, ImageOff, LoaderCircle, Maximize2, X } from "lucide-react";
import type { AnalysisModel, ChatSession, Citation, Instructional, ReasoningEffort } from "../../shared/types";
import { diagramActorsInSource } from "../../shared/diagram-actors";
import { DiagramSkeleton, DiagramWorkspace } from "./diagram-workspace";
import { usePresence } from "./feedback";
import { ErrorBoundary, ErrorNotice } from "./feedback-ui";
import { type FloatingPlayer, FloatingVideoPlayers, type PlayerConnector } from "./video-players";
import { drawMermaid, measureDiagramBoxes } from "./mermaid-draw";
import { embedMermaidStateFrames, mermaidEvidenceReferences, type MermaidStatePreview, normalizeMermaidSource, reserveMermaidPreviewSpace } from "./mermaid-svg";

export function DiagramDrawer({
  hidden,
  open,
  session,
  instructionals,
  model,
  effort,
  onClose,
}: {
  /** Out of sight behind another page, but kept as it is. */
  hidden?: boolean;
  open: boolean;
  session: ChatSession | null;
  instructionals: Instructional[];
  model: AnalysisModel;
  effort: ReasoningEffort;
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
          model={model}
          effort={effort}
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

// A Mermaid `title:` names the PDF; otherwise it is just "Diagram".
function diagramTitle(source: string): string {
  return source.match(/^\s*title:\s*(.+?)\s*$/m)?.[1]?.replace(/^["']|["']$/g, "") || "Diagram";
}

// Stands in for each state's video frame while the frames load: a gray block that pulses like
// the other placeholders. The frames replace it as they arrive.
const PREVIEW_PLACEHOLDER = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9" preserveAspectRatio="none"><rect width="16" height="9" fill="#1f261f"><animate attributeName="fill" values="#1f261f;#2c362c;#1f261f" dur="1.5s" repeatCount="indefinite"/></rect></svg>',
)}`;

function MermaidDiagram({
  source,
  streaming,
  citationsById,
  onCompactify,
  compactifyingDisabled,
}: {
  source: string;
  streaming: boolean;
  citationsById: Map<string, Citation>;
  onCompactify: (source: string) => void;
  compactifyingDisabled: boolean;
}): ReactElement {
  const id = useRef(`mermaid-${nextDiagramId++}`);
  const [error, setError] = useState<string | null>(null);
  const [baseSvg, setBaseSvg] = useState("");
  // Whether baseSvg was drawn with room for frames, so frames are only ever placed into a drawing
  // made for them, even while a toggle is still redrawing.
  const [baseHasImageSpace, setBaseHasImageSpace] = useState(false);
  const [showImages, setShowImages] = useState(storedShowImages);
  const [framesLoading, setFramesLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState("");
  const [exportError, setExportError] = useState<unknown>(null);
  // The state frames last loaded, reused for the print copy of the diagram.
  const frames = useRef<Map<string, MermaidStatePreview>>(new Map());
  const [svg, setSvg] = useState("");
  // Counts finished renders, so a newly drawn diagram fades in, while frames added to the same
  // drawing do not make it fade again.
  const [drawing, setDrawing] = useState(0);
  const [floatingPlayers, setFloatingPlayers] = useState<FloatingPlayer[]>([]);
  const [connectors, setConnectors] = useState<PlayerConnector[]>([]);
  const [copied, setCopied] = useState(false);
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
  const normalizedSource = useMemo(
    () => normalizeMermaidSource(source),
    [source],
  );
  const presentationSource = useMemo(
    () => reserveMermaidPreviewSpace(normalizedSource),
    [normalizedSource],
  );
  const actors = useMemo(
    () => diagramActorsInSource(normalizedSource),
    [normalizedSource],
  );
  const stateReferences = useMemo(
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

  const openFloatingPlayer = (citation: Citation) => {
    setFloatingPlayers((current) => {
      const duplicate = current.find(
        (item) =>
          item.citation.videoId === citation.videoId &&
          item.citation.startMs === citation.startMs &&
          item.citation.endMs === citation.endMs,
      );
      if (duplicate)
        return [
          ...current.filter((item) => item.id !== duplicate.id),
          duplicate,
        ];
      const offset = current.length * 30;
      return [
        ...current,
        {
          id: crypto.randomUUID(),
          citation,
          x: Math.min(80 + offset, Math.max(18, window.innerWidth - 410)),
          y: Math.min(92 + offset, Math.max(18, window.innerHeight - 290)),
          maximized: false,
        },
      ];
    });
  };
  const closeDiagram = () => {
    setViewing(false);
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
      const marker = root.querySelector(
        `[data-rolla-citation="${citationId}"], [data-rolla-frame="${citationId}"]`,
      );
      const state = marker?.closest("g.node");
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
      const bend = Math.max(70, Math.abs(to.x - from.x) * 0.45);
      return [
        {
          id: item.id,
          path: `M ${from.x} ${from.y} C ${from.x + (to.x > from.x ? bend : -bend)} ${from.y}, ${to.x + (to.x > from.x ? -bend : bend)} ${to.y}, ${to.x} ${to.y}`,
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

  useEffect(() => {
    let cancelled = false;

    // A code block is rebuilt for every streamed response chunk. Mermaid logs a
    // parser error for each incomplete intermediate block, so wait for the final
    // response before asking it to render.
    if (streaming) {
      setBaseSvg("");
      setSvg("");
      setError(null);
      return () => {
        cancelled = true;
      };
    }

    // Without frames, states are drawn without the room kept for them, so the diagram is compact.
    const withImages = showImages && stateReferences.length > 0;
    const drawnSource = withImages ? presentationSource : normalizedSource;
    const render = async () => {
      try {
        const decorated = await drawMermaid(id.current, drawnSource, actors, "screen");
        if (!cancelled) {
          setBaseSvg(decorated);
          setBaseHasImageSpace(withImages);
          setSvg(decorated);
          setDrawing((count) => count + 1);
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
  }, [normalizedSource, presentationSource, actors, showImages, stateReferences.length]);

  useEffect(() => {
    let cancelled = false;
    if (!baseSvg || !stateReferences.length || !showImages || !baseHasImageSpace) {
      setFramesLoading(false);
      return;
    }
    setFramesLoading(true);
    const uniqueReferences = [
      ...new Map(
        stateReferences.map((reference) => [reference.citation.id, reference]),
      ).values(),
    ];
    const workers = Math.min(3, uniqueReferences.length);
    // Placeholders first, so each state shows where its frame will be.
    setSvg(
      embedMermaidStateFrames(
        baseSvg,
        stateReferences,
        new Map(
          uniqueReferences.flatMap((reference) =>
            reference.citation.id
              ? [[reference.citation.id, { frameUrl: PREVIEW_PLACEHOLDER }]]
              : [],
          ),
        ),
      ),
    );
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
        frames.current = new Map(groups.flat());
        setSvg(embedMermaidStateFrames(baseSvg, stateReferences, frames.current));
        setFramesLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [baseSvg, baseHasImageSpace, showImages, stateReferences]);

  useEffect(() => {
    if (!viewing) return;
    resetViewport();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeDiagram();
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        updateZoom(Math.min(4, zoomRef.current + 0.2));
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        updateZoom(Math.max(0.5, zoomRef.current - 0.2));
      } else if (event.key === "0") {
        event.preventDefault();
        resetViewport();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [viewing]);

  useEffect(() => {
    const element = canvas.current;
    if (!viewing || !element) return;
    const zoomWithWheel = (event: WheelEvent) => {
      event.preventDefault();
      const currentZoom = zoomRef.current;
      const nextZoom = Math.min(
        4,
        Math.max(0.5, currentZoom + (event.deltaY < 0 ? 0.1 : -0.1)),
      );
      if (nextZoom === currentZoom) return;

      // The SVG is translated after scaling around the canvas centre. Adjust
      // that translation so the diagram point under the cursor remains fixed.
      const bounds = element.getBoundingClientRect();
      const cursor = {
        x: event.clientX - bounds.left - bounds.width / 2,
        y: event.clientY - bounds.top - bounds.height / 2,
      };
      const currentPan = panRef.current;
      const zoomRatio = nextZoom / currentZoom;
      updatePan({
        x: currentPan.x + (cursor.x - currentPan.x) * (1 - zoomRatio),
        y: currentPan.y + (cursor.y - currentPan.y) * (1 - zoomRatio),
      });
      updateZoom(nextZoom);
    };
    element.addEventListener("wheel", zoomWithWheel, { passive: false });
    return () => element.removeEventListener("wheel", zoomWithWheel);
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

  const exportPdf = async () => {
    setExportStatus("");
    setExportError(null);
    setExporting(true);
    try {
      // The diagram as shown, drawn again in print colours: with the state frames when they are
      // on, without them (and without their room) when they are off.
      const withImages = showImages && stateReferences.length > 0;
      let printSvg = await drawMermaid(
        `${id.current}-print-${nextDiagramId++}`,
        withImages ? presentationSource : normalizedSource,
        actors,
        "print",
      );
      if (withImages) printSvg = embedMermaidStateFrames(printSvg, stateReferences, frames.current);
      const path = await window.rolla.diagrams.exportMermaidPdf(
        diagramTitle(normalizedSource),
        printSvg,
        measureDiagramBoxes(printSvg),
      );
      if (path) setExportStatus("PDF saved.");
    } catch (error) {
      setExportError(error);
    } finally {
      setExporting(false);
    }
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
    openFloatingPlayer(citation);
  };

  const imagesButton = stateReferences.length > 0 && (
    <button
      type="button"
      onClick={toggleImages}
      aria-pressed={showImages}
      title={showImages ? "Hide the video frames inside the states" : "Show the video frames inside the states"}
    >
      {showImages ? <ImageOff /> : <ImageIcon />} {showImages ? "Hide images" : "Show images"}
    </button>
  );
  const exportButton = (
    <button
      type="button"
      onClick={() => void exportPdf()}
      // While frames load the drawing still has placeholders in their place; wait for the real ones.
      disabled={!svg || exporting || framesLoading}
      aria-busy={exporting || undefined}
      title="Save the diagram as a PDF that prints on A4"
    >
      {exporting ? <LoaderCircle className="spin" /> : <FileDown />}{" "}
      {exporting ? "Exporting…" : framesLoading ? "Loading images…" : "Export PDF"}
    </button>
  );
  const exportFeedback = (
    <>
      {exportStatus && (
        <p className="diagram-export-status fade-in" role="status">
          {exportStatus}
        </p>
      )}
      {Boolean(exportError) && (
        <ErrorNotice
          compact
          title="Couldn’t export the PDF"
          error={exportError}
          onRetry={() => void exportPdf()}
          retrying={exporting}
        />
      )}
    </>
  );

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
          <button
            type="button"
            onClick={() => onCompactify(normalizedSource)}
            disabled={compactifyingDisabled}
            aria-label="Compactify into a hierarchical diagram"
          >
            <GitBranch /> Compactify
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="diagram-shell">
        <div
          key={drawing}
          className="diagram diagram-drawn"
          ref={diagramElement}
          aria-label="Mermaid diagram. Click to view full screen."
          role="button"
          tabIndex={svg ? 0 : -1}
          onClick={(event) => {
            if (copyDiagramNode(event)) return;
            openDiagramCitation(event);
            if (!event.defaultPrevented && svg) setViewing(true);
          }}
          onKeyDown={(event) => {
            if (svg && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              setViewing(true);
            }
          }}
          dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
        />
        <div className="diagram-actions">
          <button
            type="button"
            onClick={() => void copySource()}
            aria-label="Copy Mermaid source"
          >
            <Copy /> {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            onClick={() => onCompactify(normalizedSource)}
            disabled={compactifyingDisabled}
            aria-label="Compactify into a hierarchical diagram"
          >
            <GitBranch /> Compactify
          </button>
          <button
            type="button"
            onClick={() => setViewing(true)}
            aria-label="View diagram full screen"
            disabled={!svg}
          >
            <Maximize2 /> View
          </button>
          {imagesButton}
          {exportButton}
        </div>
        {!viewing && exportFeedback}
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
            <div
              className="diagram-modal-canvas"
              ref={canvas}
              onPointerDown={(event) => {
                if (
                  event.target instanceof Element &&
                  event.target.closest(
                    "[data-rolla-citation], [data-rolla-copy-node]",
                  )
                )
                  return;
                if (event.button !== 0) return;
                dragStart.current = {
                  x: event.clientX,
                  y: event.clientY,
                  panX: panRef.current.x,
                  panY: panRef.current.y,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
                setDragging(true);
              }}
              onPointerMove={(event) => {
                if (!dragStart.current) return;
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
              onPointerUp={(event) => {
                dragStart.current = null;
                event.currentTarget.releasePointerCapture(event.pointerId);
                setDragging(false);
              }}
              onPointerCancel={() => {
                dragStart.current = null;
                setDragging(false);
              }}
            >
              <div
                className={`diagram-modal-svg${dragging ? " dragging" : ""}`}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                }}
                onClick={(event) => {
                  if (copyDiagramNode(event)) return;
                  openDiagramCitation(event);
                }}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            </div>
            <div className="diagram-modal-actions">
              <button type="button" onClick={() => void copySource()}>
                <Copy /> {copied ? "Copied" : "Copy"}
              </button>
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
                Drag to pan · Scroll or +/− to zoom · 0 to reset
              </span>
            </div>
            {exportFeedback}
          </section>
        </div>
      )}
      {connectors.length > 0 && (
        <svg className="video-player-connectors" aria-hidden="true">
          <defs>
            <marker
              id="video-player-connector-arrow"
              markerWidth="9"
              markerHeight="9"
              refX="7"
              refY="4.5"
              orient="auto"
            >
              <path d="M 0 0 L 8 4.5 L 0 9 z" />
            </marker>
          </defs>
          {connectors.map((connector) => (
            <path
              key={connector.id}
              d={connector.path}
              markerEnd="url(#video-player-connector-arrow)"
            />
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
  onCompactifyDiagram,
  compactifyingDisabled,
}: {
  children?: ReactNode;
  streaming: boolean;
  citationsById: Map<string, Citation>;
  onCompactifyDiagram: (source: string) => void;
  compactifyingDisabled: boolean;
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
        onCompactify={onCompactifyDiagram}
        compactifyingDisabled={compactifyingDisabled}
      />
    );
  }
  return <pre>{children}</pre>;
}
