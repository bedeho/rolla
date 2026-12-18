import { createRoot } from "react-dom/client";
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import mermaid from "mermaid";
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CloudOff,
  Copy,
  Film,
  GitBranch,
  ImageOff,
  ImagePlus,
  KeyRound,
  LayoutGrid,
  List,
  Languages,
  LoaderCircle,
  ListChecks,
  MessageSquare,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Play,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Tag,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  ANALYSIS_MODELS,
  CLAUDE_ANALYSIS_MODELS,
  DEFAULT_ANALYSIS_MODEL,
  DEFAULT_REASONING_EFFORT,
  isAnalysisModel,
  isClaudeAnalysisModel,
  type PickableModel,
} from "../../shared/models";
import type {
  AnalysisModel,
  ApiKeyCheck,
  ChatMessage,
  ChatSession,
  Citation,
  CitationCue,
  FolderImportJob,
  FolderImportPreview,
  Instructional,
  ProcessingLogEntry,
  QuizAnswerFeedback,
  QuizAttempt,
  QuizDetail,
  QuizSummary,
  Video,
  ReasoningEffort,
} from "../../shared/types";
import {
  diagramActorFromText,
  diagramActorsInSource,
  type DiagramActor,
} from "../../shared/diagram-actors";
import {
  addFlowchartStartMarker,
  namespaceCollidingMermaidSubgraphs,
} from "../../shared/mermaid";
import { mediaUrl } from "../../shared/media-url";
import {
  apiAvailability,
  claudeAvailability,
  usableModel,
  type ApiAvailability,
  type ApiKeyFix,
  type ApiKeyStatus,
} from "../../shared/api-key";
import { displayTitle } from "../../shared/instructional-title";
import { stillAnnotationSvg } from "../../shared/still-annotations";
import {
  canonicalizeCitationLinks,
  consolidateCitations,
} from "../../shared/citations";
import { DiagramWorkspace } from "./diagram-workspace";
import { AnthropicKeySection } from "./anthropic-key";
import { InstructionalTabStrip, InstructionalWatch } from "./watch-view";
import { closeTab, keepTabs, openTab, type TabState } from "../../shared/watch-tabs";
import { LabelEditor, LabelsPage, SelectedLabels, useLabelFilter, useLabels, type LabelState } from "./labels";
import { LibraryRail, type LibraryView } from "./library-browse";
import { buildShelves, LIBRARY_AREA_SORTS, LIBRARY_GROUPS, LIBRARY_SORTS, runtimeLabel, sortEntries, type LibraryAreaSort, type LibraryEntry, type LibraryGroupBy, type LibrarySort } from "../../shared/library-view";
import { FanaticsPanel } from "./fanatics-panel";
import rollaMark from "../../../resources/brand/rolla-mark.svg";
import rollaWordmark from "../../../resources/brand/rolla-wordmark-bone.svg";
import "./styles.css";
import { CreditBadge, CreditPanel, LowCreditNotice } from "./ai-access";
import { CommunityButtons } from "./community";
import { useFitTopbar } from "./topbar-fit";
import type { CreditStatus } from "../../shared/credit";

const time = (ms: number) => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
};
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const date = (value: string) => dateFormatter.format(new Date(value));


type LibraryPhase = "processing" | "ready" | "attention" | "empty";
type LibraryLayout = "grid" | "list";
const INSTRUCTIONAL_PAGE_SIZE = 24;
// Cards are at least this wide, and this far apart; see .instructional-grid.
const CARD_MIN_WIDTH = 150;
const CARD_GAP = 20;
// Rows a shelf shows in list layout before "Show all".
const LIST_SHELF_ROWS = 5;
const LIBRARY_PREFERENCES_KEY = "rolla-library-view";
// Technique-area shelves keep a sort of their own, which starts as the most relevant first.
const libraryPreferences = (): { groupBy: LibraryGroupBy; sort: LibrarySort; areaSort: LibraryAreaSort; layout: LibraryLayout } => {
  const fallback = { groupBy: "instructor" as LibraryGroupBy, sort: "title" as LibrarySort, areaSort: "relevance" as LibraryAreaSort, layout: "grid" as LibraryLayout };
  try {
    const saved = JSON.parse(window.localStorage.getItem(LIBRARY_PREFERENCES_KEY) ?? "{}") as Record<string, unknown>;
    return {
      groupBy: LIBRARY_GROUPS.find((item) => item.id === saved.groupBy)?.id ?? fallback.groupBy,
      sort: LIBRARY_SORTS.find((item) => item.id === saved.sort)?.id ?? fallback.sort,
      areaSort: LIBRARY_AREA_SORTS.find((item) => item.id === saved.areaSort)?.id ?? fallback.areaSort,
      layout: saved.layout === "list" ? "list" : "grid",
    };
  } catch {
    return fallback;
  }
};
const instructionalPhase = (videos: Video[]): LibraryPhase => {
  if (!videos.length) return "empty";
  if (
    videos.some((video) =>
      ["warning", "failed", "cancelled"].includes(video.stage),
    )
  )
    return "attention";
  if (videos.every((video) => video.stage === "ready")) return "ready";
  return "processing";
};

const reuseShallowEqualArray = <T extends object>(current: T[], next: T[]) => {
  if (current.length !== next.length) return next;
  for (let index = 0; index < current.length; index += 1) {
    const previousItem = current[index];
    const nextItem = next[index];
    const previousKeys = Object.keys(previousItem) as Array<keyof T>;
    const nextKeys = Object.keys(nextItem) as Array<keyof T>;
    if (
      previousKeys.length !== nextKeys.length ||
      previousKeys.some((key) => !Object.is(previousItem[key], nextItem[key]))
    )
      return next;
  }
  return current;
};

function ProgressBar({
  value,
  state = "active",
  label,
  indeterminate = false,
}: {
  value: number;
  state?: "active" | "ready" | "attention" | "muted";
  label: string;
  indeterminate?: boolean;
}): ReactElement {
  const progress = Math.max(0, Math.min(100, value));
  return (
    <div
      className={`progress-bar ${state}${indeterminate ? " indeterminate" : ""}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(progress)}
    >
      <span style={indeterminate ? undefined : { width: `${progress}%` }} />
    </div>
  );
}

const SESSION_LIST_MIN_WIDTH = 200;
const SESSION_LIST_MAX_WIDTH = 480;
const ANALYSIS_SPLASH_EXIT_MS = 300;

const clampSessionListWidth = (width: number) =>
  Math.min(SESSION_LIST_MAX_WIDTH, Math.max(SESSION_LIST_MIN_WIDTH, width));

type SetupState = {
  known: boolean;
  total: number;
  ready: number;
  attention: number;
  processing: number;
  /** Answers can be paid for: a key is saved and works (or is being checked), or free credit is left. */
  hasKey: boolean;
  /** Free Rolla credit pays for answers, because no key is saved. */
  usingCredit: boolean;
  /** Why answers cannot be paid for; null when they can, or when only a key is missing. */
  keyProblem: string | null;
};
type ChatBlocker = { message: string; action: string; onAction: () => void };
/** An error from the main process, without the wrapper Electron puts around its message. */
const ipcErrorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        "",
      )
    : String(error);
const KEY_FIX_LABELS: Record<ApiKeyFix, string> = {
  "add-key": "Add API key",
  "replace-key": "Replace API key",
  "add-credit": "Add credit at OpenAI",
  "check-again": "Check again",
};

function SetupChecklist({
  setup,
  onAddInstructional,
  onTrySample,
  samplePending,
  sampleError,
  onShowLibrary,
  keyAction,
  onFinish,
  onSkip,
}: {
  setup: SetupState;
  onAddInstructional: () => void;
  onTrySample: () => void;
  samplePending: boolean;
  sampleError: string;
  onShowLibrary: () => void;
  keyAction: { label: string; onAction: () => void };
  onFinish: () => void;
  onSkip: () => void;
}): ReactElement {
  const videosLabel = (count: number) =>
    `${count} ${count === 1 ? "video" : "videos"}`;
  const steps: Array<{
    done: boolean;
    title: string;
    detail: string;
    progress?: ReactNode;
    error?: string;
    action?: { label: string; icon?: ReactNode; onClick: () => void };
    secondary?: ReactNode;
  }> = [
    {
      done: setup.total > 0,
      title: "Add an instructional",
      detail:
        setup.total > 0
          ? `${videosLabel(setup.total)} added.`
          : samplePending
            ? "Creating a short sample instructional…"
            : "Choose a folder of videos you own. Rolla reads them where they are and never copies or uploads them. No videos to hand? Try the sample.",
      error: setup.total > 0 ? undefined : sampleError || undefined,
      secondary:
        setup.total > 0 ? undefined : (
          <SampleButton pending={samplePending} onClick={onTrySample} />
        ),
      action:
        setup.total > 0
          ? undefined
          : {
              label: "Add instructional",
              icon: <Upload />,
              onClick: onAddInstructional,
            },
    },
    {
      done: setup.ready > 0,
      title: "Let Rolla transcribe it",
      detail: !setup.total
        ? "Rolla makes a timestamped transcript on this Mac, from the video’s subtitles or by listening to it. This is free and nothing is uploaded."
        : setup.ready
          ? `${setup.ready} of ${videosLabel(setup.total)} ready.`
          : setup.processing
            ? `${setup.ready} of ${videosLabel(setup.total)} ready. This runs on your Mac and can take a few minutes per video, so add your key meanwhile.`
            : `${videosLabel(setup.attention)} could not be transcribed.`,
      progress:
        setup.total > 0 && !setup.ready && setup.processing > 0 ? (
          <ProgressBar
            value={(setup.ready / setup.total) * 100}
            label="Videos transcribed"
            indeterminate
          />
        ) : undefined,
      action:
        setup.total > 0 && !setup.ready
          ? {
              label: setup.processing ? "View progress" : "See what went wrong",
              onClick: onShowLibrary,
            }
          : undefined,
    },
    {
      done: setup.hasKey,
      title:
        setup.usingCredit && setup.hasKey
          ? "Start with free credit"
          : setup.keyProblem && !setup.usingCredit
            ? "Fix your OpenAI API key"
            : "Add your OpenAI API key",
      detail:
        setup.usingCredit && setup.hasKey
          ? "Rolla gives you free credit to ask questions, make quizzes and draw diagrams. When it runs low, add your own API key."
          : setup.hasKey
            ? "Key saved and working."
            : "Needed to ask questions, make quizzes and draw diagrams. OpenAI bills your account for each answer. You can create a key at platform.openai.com/api-keys. To chat with Claude instead, add an Anthropic key in the same place.",
      error: setup.keyProblem ?? undefined,
      action: setup.hasKey
        ? undefined
        : {
            label: keyAction.label,
            icon: <KeyRound />,
            onClick: keyAction.onAction,
          },
    },
  ];
  const current = steps.findIndex((step) => !step.done);
  const finished = current === -1;
  return (
    <section className="setup" aria-labelledby="setup-title">
      <p className="eyebrow">GET STARTED</p>
      <h2 id="setup-title">
        {finished ? "You’re all set" : "Set up Rolla in three steps"}
      </h2>
      <p className="setup-intro">
        {finished ? "Now" : "Then"} ask anything about your instructionals.
        Every answer links to the exact moments in your videos.
      </p>
      <ol className="setup-steps">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className={
              step.done ? "done" : index === current ? "current" : undefined
            }
          >
            <span className="setup-marker" aria-hidden="true">
              {step.done ? <CircleCheck size={18} /> : index + 1}
            </span>
            <div className="setup-body">
              <h3>
                {step.title}
                {step.done && <span className="visually-hidden"> (done)</span>}
              </h3>
              <p>{step.detail}</p>
              {step.error && (
                <p className="setup-error" role="alert">
                  {step.error}
                </p>
              )}
              {step.progress}
            </div>
            {(step.action || step.secondary) && (
              <div className="setup-actions">
                {step.action && (
                  <button
                    type="button"
                    className={index === current ? "new" : "setup-secondary"}
                    onClick={step.action.onClick}
                  >
                    {step.action.icon} {step.action.label}
                  </button>
                )}
                {step.secondary}
              </div>
            )}
          </li>
        ))}
      </ol>
      {finished ? (
        <button type="button" className="new setup-finish" onClick={onFinish}>
          <MessageSquare /> Ask your first question
        </button>
      ) : (
        <button type="button" className="setup-skip" onClick={onSkip}>
          Skip for now
        </button>
      )}
    </section>
  );
}

// Adds the generated sample instructional (two short lessons) for people without videos to hand.
function SampleButton({
  pending,
  onClick,
}: {
  pending: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      className="setup-secondary"
      onClick={onClick}
      disabled={pending}
      title="Two short closed guard lessons with test-pattern pictures and real narration. Ask about what is said, not what is shown."
    >
      {pending ? <LoaderCircle className="spin" /> : <PlayCircle />}{" "}
      {pending ? "Creating sample…" : "Try with a sample"}
    </button>
  );
}

function App(): ReactElement {
  const [view, setView] = useState<"analyses" | "quizzes" | "videos" | "labels">("analyses");
  const labels = useLabels();
  // Labels the library is filtered by; the Labels page sets it to show one label's instructionals.
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  // The Get started page: shown in place of the current view, not as a tab of its own.
  const [setupOpen, setSetupOpen] = useState(false);
  // Instructionals open in watch mode, as tabs after the app's pages; none is in front while a page is.
  const [watchTabs, setWatchTabs] = useState<TabState>({ tabs: [], active: null });
  const watching = watchTabs.active;
  const leaveWatch = () => setWatchTabs((current) => ({ ...current, active: null }));
  const openWatch = (id: string) => setWatchTabs((current) => openTab(current, id));
  const closeWatch = (id: string) => setWatchTabs((current) => closeTab(current, id));
  const showView = (next: typeof view) => {
    setSetupOpen(false);
    leaveWatch();
    setView(next);
  };
  const [instructionals, setInstructionals] = useState<Instructional[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState<PickableModel>(DEFAULT_ANALYSIS_MODEL);
  const [effort, setEffort] = useState<ReasoningEffort>(
    DEFAULT_REASONING_EFFORT,
  );
  const [keyOpen, setKeyOpen] = useState(false);
  const [apiKey, setApiKey] = useState("");
  // What the main process knows about the saved OpenAI key; null until it has answered.
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus | null>(null);
  const [recheckingKey, setRecheckingKey] = useState(false);
  const [confirmRemoveKey, setConfirmRemoveKey] = useState(false);
  // Free Rolla credit, which pays for answers while no key is saved; null until the main process has answered.
  const [creditStatus, setCreditStatus] = useState<CreditStatus | null>(null);
  const [lowCreditDismissed, setLowCreditDismissed] = useState(false);
  const hasApiKey = keyStatus ? keyStatus.state !== "missing" : null;
  const availability: ApiAvailability | null = useMemo(
    () => (keyStatus && creditStatus ? apiAvailability(keyStatus, creditStatus) : null),
    [keyStatus, creditStatus],
  );
  // The credit account while free credit pays for answers: for the meter and the low-credit notice.
  const creditAccount =
    availability?.source === "credit" && creditStatus?.state === "ready" ? creditStatus.account : null;
  // What the main process knows about the saved Anthropic key, for Claude models; null until it has answered.
  const [anthropicStatus, setAnthropicStatus] = useState<ApiKeyStatus | null>(null);
  useEffect(() => {
    void window.rolla.settings.anthropicStatus().then(setAnthropicStatus);
    return window.rolla.settings.onAnthropicStatus(setAnthropicStatus);
  }, []);
  const claude = useMemo(
    () => (anthropicStatus && creditStatus ? claudeAvailability(anthropicStatus, creditStatus) : null),
    [anthropicStatus, creditStatus],
  );
  // Quizzes and diagrams use OpenAI models only: with Claude picked for chat, they use the OpenAI default.
  const openaiModel = isAnalysisModel(model)
    ? model
    : availability
      ? usableModel(DEFAULT_ANALYSIS_MODEL, availability)
      : DEFAULT_ANALYSIS_MODEL;
  // Offer only models the account can use: move off one it cannot, to the other provider if need be.
  useEffect(() => {
    if (!availability || !claude) return;
    if (isClaudeAnalysisModel(model)) {
      if (claude.usable && !claude.models.includes(model)) setModel(claude.models[0]);
      else if (!claude.usable && availability.usable) setModel(usableModel(DEFAULT_ANALYSIS_MODEL, availability));
    } else if (availability.usable) {
      if (!availability.models.includes(model)) setModel(usableModel(model, availability));
    } else if (claude.usable) setModel(claude.models[0]);
  }, [availability, claude, model]);
  const [keyCheck, setKeyCheck] = useState<ApiKeyCheck | null>(null);
  const [checkingKey, setCheckingKey] = useState(false);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [importRequested, setImportRequested] = useState(false);
  // The sample instructional: pending from the click until its first video shows up.
  const [sampleJobId, setSampleJobId] = useState<string | null>(null);
  const [samplePending, setSamplePending] = useState(false);
  const [sampleError, setSampleError] = useState("");
  useEffect(() => {
    void window.rolla.settings.keyStatus().then(setKeyStatus);
    return window.rolla.settings.onKeyStatus(setKeyStatus);
  }, []);
  useEffect(() => {
    void window.rolla.settings.creditStatus().then(setCreditStatus);
    return window.rolla.settings.onCreditStatus(setCreditStatus);
  }, []);
  const recheckKey = async () => {
    setRecheckingKey(true);
    try {
      if (availability?.source === "credit") await window.rolla.settings.refreshCredit();
      else await window.rolla.settings.refreshKey();
    } finally {
      setRecheckingKey(false);
    }
  };
  // A check that failed for lack of a connection may pass once the Mac is back online.
  useEffect(() => {
    const onOnline = () => {
      void window.rolla.settings.refreshKey();
      void window.rolla.settings.refreshCredit();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);
  const verifyApiKey = async (value?: string) => {
    setCheckingKey(true);
    setKeyCheck(null);
    try {
      const result = await window.rolla.settings.checkApiKey(value);
      setKeyCheck(result);
      return result;
    } finally {
      setCheckingKey(false);
    }
  };
  const [busy, setBusy] = useState(false);
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const [enteringAnalysis, setEnteringAnalysis] = useState(false);
  const [toolStatus, setToolStatus] = useState("");
  const [draft, setDraft] = useState("");
  const [pendingUserScroll, setPendingUserScroll] = useState(false);
  const [startError, setStartError] = useState("");
  const [copiedSessionId, setCopiedSessionId] = useState<string | null>(null);
  const [playingCitation, setPlayingCitation] = useState<Citation | null>(null);
  const [diagramDrawerOpen, setDiagramDrawerOpen] = useState(false);
  const [diagramCount, setDiagramCount] = useState(0);
  const [sessionListWidth, setSessionListWidth] = useState(() => {
    const savedValue = window.localStorage.getItem("rolla-session-list-width");
    const saved = Number(savedValue);
    return savedValue !== null && Number.isFinite(saved)
      ? clampSessionListWidth(saved)
      : 250;
  });
  const [resizingSessionList, setResizingSessionList] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLElement>(null);
  useFitTopbar(topbarRef, 4);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const pinnedToBottomRef = useRef(true);
  const messageScrollPositionsRef = useRef(new Map<string, number>());
  const restoreScrollForSessionRef = useRef<string | null>(null);
  const load = async () => {
    const library = await window.rolla.library.list();
    setInstructionals(library.instructionals);
    setVideos(library.videos);
    setLibraryLoaded(true);
    const all = await window.rolla.sessions.list();
    setSessions(all);
    if (!active && all[0]) setActive(all[0].id);
  };
  useEffect(() => {
    void load();
    const timer = window.setInterval(
      () =>
        void window.rolla.library
          .list()
          .then((library) =>
            {
              setInstructionals((current) =>
                reuseShallowEqualArray(current, library.instructionals),
              );
              setVideos((current) =>
                reuseShallowEqualArray(current, library.videos),
              );
            },
          ),
      1200,
    );
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!active) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setMessages([]);
    void window.rolla.sessions.messages(active).then((loadedMessages) => {
      if (cancelled) return;
      restoreScrollForSessionRef.current = active;
      setMessages(loadedMessages);
    });
    return () => {
      cancelled = true;
    };
  }, [active]);
  useEffect(() => {
    if (active || startingAnalysis) return;
    const frame = window.requestAnimationFrame(() =>
      promptRef.current?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [active, startingAnalysis]);
  useEffect(() => {
    if (!enteringAnalysis) return;
    const timer = window.setTimeout(() => setEnteringAnalysis(false), 420);
    return () => window.clearTimeout(timer);
  }, [enteringAnalysis]);
  useEffect(() => {
    window.localStorage.setItem(
      "rolla-session-list-width",
      String(sessionListWidth),
    );
  }, [sessionListWidth]);
  useEffect(() => {
    let current = true;
    setDiagramDrawerOpen(false);
    setDiagramCount(0);
    if (active)
      void window.rolla.diagrams.list(active).then((items) => {
        if (current) setDiagramCount(items.length);
      });
    return () => {
      current = false;
    };
  }, [active]);
  useEffect(
    () =>
      window.rolla.sessions.onEvent((event) => {
        if (event.type === "tool") {
          setBusy(true);
          setToolStatus(
            event.text || "Researching your instructional library…",
          );
        }
        if (event.type === "delta")
          setDraft((current) => current + (event.text || ""));
        if (event.type === "replace") setDraft(event.text || "");
        if (event.type === "complete" && event.message) {
          setMessages((current) => [...current, event.message!]);
          setDraft("");
          setBusy(false);
          setToolStatus("");
          void load();
        }
        if (event.type === "error") {
          setDraft("");
          setMessages((current) => [
            ...current,
            {
              id: crypto.randomUUID(),
              sessionId: active || "",
              role: "system",
              text: event.text || "Analysis failed",
              citations: [],
              createdAt: new Date().toISOString(),
            },
          ]);
          setBusy(false);
          setToolStatus("");
        }
      }),
    [active],
  );
  useEffect(() => {
    const textarea =
      document.querySelector<HTMLTextAreaElement>(".composer textarea");
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [view, prompt]);
  useEffect(() => {
    const textarea =
      document.querySelector<HTMLTextAreaElement>(".composer textarea");
    if (!textarea) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        textarea.form?.requestSubmit();
      }
    };
    textarea.addEventListener("keydown", onKeyDown);
    return () => textarea.removeEventListener("keydown", onKeyDown);
  }, [view]);
  useEffect(() => {
    const messagesElement = messagesRef.current;
    if (!messagesElement) return;
    const updatePinnedState = () => {
      const remaining =
        messagesElement.scrollHeight -
        messagesElement.scrollTop -
        messagesElement.clientHeight;
      pinnedToBottomRef.current = remaining < 24;
      if (active)
        messageScrollPositionsRef.current.set(
          active,
          messagesElement.scrollTop,
        );
    };
    updatePinnedState();
    messagesElement.addEventListener("scroll", updatePinnedState, {
      passive: true,
    });
    return () => {
      if (active)
        messageScrollPositionsRef.current.set(
          active,
          messagesElement.scrollTop,
        );
      messagesElement.removeEventListener("scroll", updatePinnedState);
    };
  }, [active, view]);
  useLayoutEffect(() => {
    if (active && restoreScrollForSessionRef.current === active) {
      const messagesElement = messagesRef.current;
      if (messagesElement) {
        const savedPosition = messageScrollPositionsRef.current.get(active);
        messagesElement.scrollTop =
          savedPosition ?? messagesElement.scrollHeight;
        pinnedToBottomRef.current =
          messagesElement.scrollHeight -
            messagesElement.scrollTop -
            messagesElement.clientHeight <
          24;
      }
      restoreScrollForSessionRef.current = null;
      return;
    }
    if (!pinnedToBottomRef.current) return;
    const messagesElement = messagesRef.current;
    if (messagesElement)
      messagesElement.scrollTop = messagesElement.scrollHeight;
  }, [messages, draft, busy]);
  useEffect(() => {
    if (!pendingUserScroll) return;
    const messagesElement = messagesRef.current;
    const userMessages =
      messagesElement?.querySelectorAll<HTMLElement>(".message.user");
    const message = userMessages?.[userMessages.length - 1];
    if (messagesElement && message)
      messagesElement.scrollTo({
        top:
          messagesElement.scrollTop +
          message.getBoundingClientRect().top -
          messagesElement.getBoundingClientRect().top,
        behavior: "smooth",
      });
    setPendingUserScroll(false);
  }, [messages, pendingUserScroll]);
  const grouped = useMemo(() => {
    const videosByInstructional = new Map<string, Video[]>();
    for (const video of videos) {
      const instructionalVideos =
        videosByInstructional.get(video.instructionalId) ?? [];
      instructionalVideos.push(video);
      videosByInstructional.set(video.instructionalId, instructionalVideos);
    }
    return instructionals.map((instructional) => ({
      ...instructional,
      videos: videosByInstructional.get(instructional.id) ?? [],
    }));
  }, [instructionals, videos]);
  // Close the tab of an instructional that has been deleted.
  useEffect(() => {
    if (libraryLoaded) setWatchTabs((current) => keepTabs(current, (id) => grouped.some((item) => item.id === id)));
  }, [grouped, libraryLoaded]);
  const setup = useMemo((): SetupState => {
    const ready = videos.filter((video) => video.stage === "ready").length;
    const attention = videos.filter((video) =>
      ["warning", "failed", "cancelled"].includes(video.stage),
    ).length;
    return {
      known: libraryLoaded && availability !== null && claude !== null,
      total: videos.length,
      ready,
      attention,
      processing: videos.length - ready - attention,
      // Chat works with either key; quizzes check for OpenAI on their own.
      hasKey: availability?.usable === true || claude?.usable === true,
      usingCredit: availability?.source === "credit",
      keyProblem:
        availability && !availability.usable && (availability.fix !== "add-key" || availability.source === "credit")
          ? availability.message
          : null,
    };
  }, [videos, libraryLoaded, availability, claude]);
  const openKeyDialog = () => {
    setKeyCheck(null);
    setConfirmRemoveKey(false);
    setKeyOpen(true);
  };
  const openImport = () => {
    showView("videos");
    setImportRequested(true);
  };
  const showLibrary = () => showView("videos");
  const trySample = async () => {
    if (samplePending) return;
    setSamplePending(true);
    setSampleError("");
    try {
      const job = await window.rolla.library.importSample();
      setSampleJobId(job.id);
      await load();
    } catch (error) {
      setSamplePending(false);
      setSampleError(
        `Couldn’t create the sample: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  useEffect(() => {
    if (samplePending && videos.length) setSamplePending(false);
  }, [samplePending, videos.length]);
  useEffect(
    () =>
      window.rolla.library.onImport((job) => {
        if (job.id !== sampleJobId) return;
        if (job.status === "failed" || job.status === "paused") {
          setSamplePending(false);
          setSampleError(job.error || "Couldn’t import the sample.");
        }
        if (job.status === "completed") setSamplePending(false);
      }),
    [sampleJobId],
  );
  // What fixes a key that cannot be used: a new key, or another check of the same one.
  const keyFix = availability?.fix ?? "add-key";
  const keyAction = {
    label:
      keyFix === "check-again" && recheckingKey
        ? "Checking…"
        : KEY_FIX_LABELS[keyFix],
    onAction:
      keyFix === "check-again"
        ? () => void recheckKey()
        : keyFix === "add-credit"
          ? () => void window.rolla.settings.openBilling()
          : openKeyDialog,
  };
  // Credit is added in the browser. Coming back to Rolla checks the account again, so the
  // features turn on without another click.
  useEffect(() => {
    if (keyFix !== "add-credit") return;
    const onFocus = () => void window.rolla.settings.refreshKey();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [keyFix]);
  // Why the chat can't be used yet, in the order a new user meets the steps.
  // Null while the library and key status are still loading, so nothing flashes.
  const chatBlocker: ChatBlocker | null = !setup.known
    ? null
    : !setup.total
      ? {
          message: "Add an instructional to start asking questions.",
          action: "Add instructional",
          onAction: openImport,
        }
      : !setup.hasKey
        ? {
            message:
              setup.keyProblem ?? "Add your OpenAI API key to ask questions.",
            action: keyAction.label,
            onAction: keyAction.onAction,
          }
        : !setup.ready
          ? setup.processing
            ? {
                message: `Your videos are still being transcribed (${setup.processing} left). You can ask once one is ready.`,
                action: "View progress",
                onAction: showLibrary,
              }
            : {
                message: "None of your videos has a transcript yet.",
                action: "See what went wrong",
                onAction: showLibrary,
              }
          : null;
  const chatLocked = chatBlocker !== null;
  // A question with no answer after it: the request failed, or the app closed while it ran.
  // Error notes are shown as system messages and are not answers.
  const lastExchange = messages.findLast((message) => message.role !== "system");
  const unanswered =
    !busy && lastExchange?.role === "user" && lastExchange.sessionId === active
      ? lastExchange
      : null;
  // Quizzes need a working OpenAI key or credit; they check for ready transcripts themselves.
  const quizBlocker: ChatBlocker | null =
    setup.known && !availability?.usable
      ? {
          message:
            setup.keyProblem ?? "Add your OpenAI API key to make quizzes.",
          action: keyAction.label,
          onAction: keyAction.onAction,
        }
      : null;
  const setupStepsDone = [setup.total > 0, setup.ready > 0, setup.hasKey].filter(
    Boolean,
  ).length;
  // Open Get started when the app starts with setup unfinished. Decided once, when the library
  // and key status have loaded, so finishing a step never moves the user to another page.
  const startPageDecidedRef = useRef(false);
  useEffect(() => {
    if (!setup.known || startPageDecidedRef.current) return;
    startPageDecidedRef.current = true;
    if (chatLocked) setSetupOpen(true);
  }, [setup.known, chatLocked]);
  const examplePrompts = useMemo(() => {
    const readyInstructionals = new Set(
      videos
        .filter((video) => video.stage === "ready")
        .map((video) => video.instructionalId),
    );
    const title = instructionals.find((item) =>
      readyInstructionals.has(item.id),
    )?.title;
    return [
      ...(title ? [`What are the key ideas in “${title}”?`] : []),
      "Which positions does my library cover, and how do they connect?",
      "What common mistakes do the instructors warn about?",
    ];
  }, [instructionals, videos]);
  const newAnalysis = () => {
    setActive(null);
    setMessages([]);
    setPrompt("");
    setDraft("");
    setStartError("");
    setStartingAnalysis(false);
    setEnteringAnalysis(false);
    setDiagramDrawerOpen(false);
  };
  const deleteSession = async (id: string) => {
    const session = sessions.find((item) => item.id === id);
    if (
      !session ||
      !window.confirm(
        `Delete “${session.title}”? This permanently removes its chat history.`,
      )
    )
      return;
    try {
      if (await window.rolla.sessions.delete(id)) {
        const remaining = sessions.filter((item) => item.id !== id);
        setSessions(remaining);
        if (active === id) {
          setActive(remaining[0]?.id ?? null);
          setMessages([]);
          setDiagramDrawerOpen(false);
        }
      }
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
    }
  };
  const addInstructional = async (title: string) => {
    const instructional = await window.rolla.library.createInstructional(title);
    await load();
    return instructional;
  };
  // retry: the question is already in the chat and got no answer; ask it again without adding it.
  const send = useCallback(
    async (textOverride?: string, retry = false) => {
      const text = (textOverride ?? prompt).trim();
      if (!text || busy || chatLocked) return;
      let sentTo: string | null = null;
      const isNewAnalysis = !active;
      const splashExitStartedAt = isNewAnalysis ? performance.now() : 0;
      // Naming a session involves a model call. Begin the transition before that
      // call; the intermediate loader remains visible until the chat can enter.
      if (isNewAnalysis) setStartingAnalysis(true);
      if (!textOverride) setPrompt("");
      setDraft("");
      setStartError("");
      setBusy(true);
      setToolStatus("Researching your instructional library…");
      try {
        let sessionId = active;
        if (!sessionId) {
          const session = await window.rolla.sessions.start(text, model);
          sessionId = session.id;
          setSessions((current) => [session, ...current]);
          const remainingExitTime = Math.max(
            0,
            ANALYSIS_SPLASH_EXIT_MS - (performance.now() - splashExitStartedAt),
          );
          if (remainingExitTime)
            await new Promise<void>((resolve) =>
              window.setTimeout(resolve, remainingExitTime),
            );
          setActive(session.id);
          setStartingAnalysis(false);
          setEnteringAnalysis(true);
        }
        if (!retry)
          setMessages((current) => [
            ...current,
            {
              id: crypto.randomUUID(),
              sessionId: sessionId!,
              role: "user",
              text,
              citations: [],
              createdAt: new Date().toISOString(),
            },
          ]);
        setPendingUserScroll(true);
        sentTo = sessionId;
        await window.rolla.sessions.send(sessionId, text, model, effort, retry);
      } catch (error) {
        const message = ipcErrorMessage(error);
        // In an open chat the reason goes under the question, which stays there to ask again.
        if (sentTo)
          setMessages((current) => [
            ...current,
            {
              id: crypto.randomUUID(),
              sessionId: sentTo!,
              role: "system",
              text: message,
              citations: [],
              createdAt: new Date().toISOString(),
            },
          ]);
        else {
          setStartError(message);
          if (!textOverride) setPrompt(text);
        }
        setStartingAnalysis(false);
        setEnteringAnalysis(false);
        setBusy(false);
        setToolStatus("");
      }
    },
    [active, busy, chatLocked, effort, model, prompt],
  );
  const compactifyDiagram = useCallback(
    (source: string) => {
      void send(
        `Compactify the Mermaid diagram below into a more hierarchical model. Return a replacement Mermaid diagram, not an explanation. Preserve its perspective, evidence markers, supported claims, and meaningful branches. Use 2–5 labelled subgraphs for the major tactical phases or control systems, nest only when it clarifies a genuine internal sequence, and keep the top-level overview easy to read.\n\n\`\`\`mermaid\n${source}\n\`\`\``,
      );
    },
    [send],
  );
  const copySessionId = async () => {
    if (!active) return;
    try {
      await navigator.clipboard.writeText(active);
      setCopiedSessionId(active);
      window.setTimeout(() => setCopiedSessionId(null), 1600);
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <main
      className={`shell${resizingSessionList ? " resizing-session-list" : ""}`}
      style={
        { "--session-list-width": `${sessionListWidth}px` } as CSSProperties
      }
    >
      <nav className="topbar" ref={topbarRef}>
        <div className="brand">
          <img className="mark" src={rollaMark} alt="" />
          <img className="wordmark" src={rollaWordmark} alt="Rolla" />
        </div>
        <div className="view-switcher">
          <button
            className={!setupOpen && !watching && view === "analyses" ? "nav selected" : "nav"}
            onClick={() => showView("analyses")}
            title="Analyses"
          >
            <MessageSquare /> <span className="nav-label">Analyses</span>
          </button>
          <button
            className={!setupOpen && !watching && view === "quizzes" ? "nav selected" : "nav"}
            onClick={() => showView("quizzes")}
            title="Quizzes"
          >
            <CircleHelp /> <span className="nav-label">Quizzes</span>
          </button>
          <button
            className={!setupOpen && !watching && view === "videos" ? "nav selected" : "nav"}
            onClick={() => showView("videos")}
            title="Instructionals"
          >
            <Film /> <span className="nav-label">Instructionals</span>
          </button>
          <button
            className={!setupOpen && !watching && view === "labels" ? "nav selected" : "nav"}
            onClick={() => showView("labels")}
            title="Labels"
          >
            <Tag /> <span className="nav-label">Labels</span>
          </button>
        </div>
        <InstructionalTabStrip
          items={watchTabs.tabs.flatMap((id) => grouped.find((item) => item.id === id) ?? [])}
          active={watching}
          onSelect={openWatch}
          onClose={closeWatch}
        />
        {chatLocked && !setupOpen && (
          <button
            type="button"
            className="nav setup-pill"
            onClick={() => {
              setSetupOpen(true);
              leaveWatch();
            }}
          >
            <ListChecks /> <span className="nav-label">Finish setup</span>
            <span className="setup-count">{setupStepsDone}/3</span>
          </button>
        )}
        <button
          className="nav key-button"
          onClick={openKeyDialog}
          title={availability?.source === "credit" ? "Free credit" : "API key"}
        >
          {availability?.source === "credit" && creditStatus ? (
            <CreditBadge status={creditStatus} />
          ) : (
            <KeyRound />
          )}
          {availability?.source === "credit" && creditStatus ? null : <span className="nav-label">API key</span>}
          {availability?.source === "credit" ? null : hasApiKey === false ? (
            <span className="key-missing">not set</span>
          ) : availability && !availability.usable ? (
            <span className="key-missing">
              {availability.fix === "add-credit" ? "no credit" : "not working"}
            </span>
          ) : null}
        </button>
        <CommunityButtons />
      </nav>
      <div className={`workspace${watching ? " behind-watch" : ""}`}>
        {setupOpen ? (
          <div className="start-page">
            <SetupChecklist
              setup={setup}
              onAddInstructional={openImport}
              onTrySample={() => void trySample()}
              samplePending={samplePending}
              sampleError={sampleError}
              onShowLibrary={showLibrary}
              keyAction={keyAction}
              onFinish={() => {
                newAnalysis();
                showView("analyses");
              }}
              onSkip={() => setSetupOpen(false)}
            />
          </div>
        ) : view === "analyses" ? (
          <>
            <aside className="session-list">
              <button className="new" onClick={newAnalysis}>
                <Plus /> New analysis
              </button>
              <p className="eyebrow">YOUR ANALYSES</p>
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className={
                    s.id === active ? "session-row active" : "session-row"
                  }
                >
                  <button
                    onClick={() => {
                      setActive(s.id);
                      setStartError("");
                    }}
                    className="session"
                  >
                    <span className="session-title">{s.title}</span>
                    <small>Entire library</small>
                  </button>
                  <button
                    className="delete-session"
                    aria-label={`Delete ${s.title}`}
                    title="Delete analysis"
                    onClick={() => void deleteSession(s.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </aside>
            <div
              className="session-list-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize analysis list"
              onPointerDown={(event) => {
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                setResizingSessionList(true);
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId))
                  return;
                setSessionListWidth(clampSessionListWidth(event.clientX));
              }}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId);
                setResizingSessionList(false);
              }}
              onPointerCancel={() => setResizingSessionList(false)}
            />
            <section
              className={`chat${active ? "" : " new-analysis"}${startingAnalysis ? " starting-analysis" : ""}${enteringAnalysis ? " entering-analysis" : ""}`}
            >
              {active && diagramCount > 0 && (
                <button
                  type="button"
                  className="chat-diagram-toggle"
                  onClick={() => setDiagramDrawerOpen((open) => !open)}
                  aria-expanded={diagramDrawerOpen}
                >
                  <GitBranch size={16} /> Diagrams <span>{diagramCount}</span>
                </button>
              )}
              <div className="messages" ref={messagesRef}>
                {!active && chatBlocker && (
                  <div className="empty" aria-hidden={startingAnalysis}>
                    <Bot size={42} />
                    <h2>Almost ready to analyze</h2>
                    <p>{chatBlocker.message}</p>
                    <button
                      type="button"
                      className="new"
                      onClick={() => setSetupOpen(true)}
                    >
                      <ListChecks /> Finish setting up
                    </button>
                  </div>
                )}
                {!active && !chatBlocker && (
                  <div className="empty" aria-hidden={startingAnalysis}>
                    <Bot size={42} />
                    <h2>What would you like to analyze?</h2>
                    <p>
                      Start with a question about your instructionals. We’ll
                      name the analysis from your prompt and create it once you
                      send.
                    </p>
                    {startError && <p className="start-error">{startError}</p>}
                    {setup.known && (
                      <div
                        className="example-prompts"
                        aria-label="Example questions"
                      >
                        {examplePrompts.map((text) => (
                          <button
                            type="button"
                            key={text}
                            onClick={() => {
                              setPrompt(text);
                              promptRef.current?.focus();
                            }}
                          >
                            {text}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {messages.map((m) => (
                  <Message
                    key={m.id}
                    message={m}
                    onOpenEvidence={setPlayingCitation}
                    onCompactifyDiagram={compactifyDiagram}
                    compactifyingDisabled={busy || chatLocked}
                  />
                ))}
                {draft && (
                  <Message
                    streaming
                    message={{
                      id: "draft",
                      sessionId: active || "",
                      role: "assistant",
                      text: draft,
                      citations: [],
                      createdAt: "",
                    }}
                    onOpenEvidence={setPlayingCitation}
                    onCompactifyDiagram={compactifyDiagram}
                    compactifyingDisabled
                  />
                )}{" "}
                {busy && (
                  <div className="tool-status">
                    <RefreshCw className="spin" />{" "}
                    {toolStatus ||
                      (active
                        ? "Researching your instructional library…"
                        : "Creating your analysis…")}
                  </div>
                )}
              </div>
              {startingAnalysis && (
                <div
                  className="analysis-start-loader"
                  role="status"
                  aria-live="polite"
                >
                  <LoaderCircle className="spin" />
                  <strong>Creating your analysis…</strong>
                  <span>Preparing your chat and instructional context.</span>
                </div>
              )}
              {active && chatBlocker && (
                <div className="composer-blocker" role="status">
                  <span>{chatBlocker.message}</span>
                  <button type="button" onClick={chatBlocker.onAction}>
                    {chatBlocker.action}
                  </button>
                </div>
              )}
              {!chatBlocker && creditAccount?.usable && creditAccount.low && !lowCreditDismissed && (
                <LowCreditNotice
                  account={creditAccount}
                  onAddKey={openKeyDialog}
                  onDismiss={() => setLowCreditDismissed(true)}
                />
              )}
              {active && !chatBlocker && unanswered && (
                <div className="composer-blocker" role="status">
                  <span>Your last question was not answered.</span>
                  <button
                    type="button"
                    onClick={() => void send(unanswered.text, true)}
                  >
                    Try again
                  </button>
                </div>
              )}
              <form
                className="composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                <textarea
                  ref={promptRef}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    chatBlocker
                      ? chatBlocker.message
                      : active
                        ? "Ask about your instructional library…"
                        : "Ask a question to start a new analysis"
                  }
                  disabled={busy || chatLocked}
                />
                <div
                  className="composer-settings"
                  aria-label="Analysis settings"
                >
                  <label className="composer-setting">
                    <span>Model</span>
                    <select
                      value={model}
                      onChange={(event) =>
                        setModel(event.target.value as PickableModel)
                      }
                      disabled={busy}
                    >
                      {ANALYSIS_MODELS.map((option) => {
                        const unavailable = availability?.usable
                          ? !availability.models.includes(option.id)
                          : claude?.usable === true;
                        return (
                          <option
                            key={option.id}
                            value={option.id}
                            disabled={unavailable}
                          >
                            {option.label}
                            {unavailable
                              ? !availability?.usable
                                ? " (needs an OpenAI key)"
                                : availability.source === "credit"
                                  ? " (needs your own API key)"
                                  : " (not on your account)"
                              : ""}
                          </option>
                        );
                      })}
                      <optgroup label="Claude">
                        {CLAUDE_ANALYSIS_MODELS.map((option) => {
                          const unavailable = !claude?.usable || !claude.models.includes(option.id);
                          return (
                            <option
                              key={option.id}
                              value={option.id}
                              disabled={unavailable}
                            >
                              {option.label}
                              {unavailable
                                ? claude?.usable
                                  ? claude.source === "credit"
                                    ? " (needs your own API key)"
                                    : " (not on your account)"
                                  : claude?.source === "own-key"
                                    ? " (Anthropic key not working)"
                                    : " (needs an Anthropic key)"
                                : ""}
                            </option>
                          );
                        })}
                      </optgroup>
                    </select>
                  </label>
                  <label className="composer-setting">
                    <span>Effort</span>
                    <select
                      value={effort}
                      onChange={(event) =>
                        setEffort(event.target.value as ReasoningEffort)
                      }
                      disabled={busy}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="xhigh">Extra high</option>
                      <option value="max">Max</option>
                    </select>
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busy || chatLocked || !prompt.trim()}
                  aria-label="Send"
                >
                  <Send />
                </button>
              </form>
              {active && (
                <button
                  type="button"
                  className="session-id"
                  onClick={() => void copySessionId()}
                  title="Copy session ID"
                  aria-label="Copy session ID"
                >
                  {copiedSessionId === active
                    ? "Session ID copied"
                    : `Session ID: ${active}`}
                </button>
              )}
            </section>
          </>
        ) : view === "quizzes" ? (
          <Quizzes onOpenClip={setPlayingCitation} blocker={quizBlocker} />
        ) : view === "labels" ? (
          <LabelsPage
            state={labels}
            onShowInstructionals={(labelId) => {
              setLabelFilter([labelId]);
              showView("videos");
            }}
          />
        ) : (
          <Videos
            grouped={grouped}
            addInstructional={addInstructional}
            reload={load}
            importRequested={importRequested}
            onImportRequestHandled={() => setImportRequested(false)}
            onTrySample={() => void trySample()}
            samplePending={samplePending}
            sampleError={sampleError}
            labels={labels}
            labelFilter={labelFilter}
            onLabelFilterChange={setLabelFilter}
            onWatch={openWatch}
          />
        )}{" "}
      </div>
      {watchTabs.tabs.length > 0 && (
        // Every open instructional stays mounted, so each keeps its parts while another is in front.
        <div className="watch-area" hidden={!watching}>
          {watchTabs.tabs.map((id) => {
            const item = grouped.find((entry) => entry.id === id);
            return item ? <InstructionalWatch key={id} instructional={item} videos={item.videos} active={id === watching} /> : null;
          })}
        </div>
      )}
      {active && !watching && diagramCount > 0 && (
        <DiagramDrawer
          open={diagramDrawerOpen}
          session={sessions.find((session) => session.id === active) ?? null}
          instructionals={instructionals}
          model={openaiModel}
          effort={effort}
          onClose={() => setDiagramDrawerOpen(false)}
        />
      )}
      {keyOpen && (
        <div className="modal-backdrop">
          <div className="modal">
            <button className="close" onClick={() => setKeyOpen(false)}>
              ×
            </button>
            {!hasApiKey && creditStatus && creditStatus.state !== "off" ? (
              <>
                <h2>AI access</h2>
                <CreditPanel status={creditStatus} />
                <h3 className="key-heading">Your own OpenAI API key</h3>
              </>
            ) : (
              <>
                <KeyRound />
                <h2>OpenAI API key</h2>
              </>
            )}
            <p>
              Your keys are encrypted with your operating system&apos;s secure
              storage and stay on this device. Analysis chat sends relevant
              transcript excerpts and requested video stills to OpenAI, or to
              Anthropic when you pick a Claude model. Your videos and audio
              never leave this computer.
            </p>
            {hasApiKey && <p>A key is saved. Enter a new one to replace it.</p>}
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-…"
            />
            <div className="key-actions">
              <button
                className="new"
                disabled={!apiKey.trim() || checkingKey}
                onClick={async () => {
                  // The key is checked first, and one OpenAI refuses is not saved.
                  setCheckingKey(true);
                  setKeyCheck(null);
                  try {
                    const result =
                      await window.rolla.settings.saveApiKey(apiKey);
                    setKeyCheck(result);
                    if (
                      result.problem !== "rejected" &&
                      result.problem !== "missing"
                    )
                      setApiKey("");
                    if (result.ok) setKeyOpen(false);
                  } catch (error) {
                    setKeyCheck({
                      ok: false,
                      problem: "error",
                      message:
                        error instanceof Error ? error.message : String(error),
                      missingModels: [],
                    });
                  } finally {
                    setCheckingKey(false);
                  }
                }}
              >
                Save key
              </button>
              <button
                className="key-test"
                disabled={(!apiKey.trim() && !hasApiKey) || checkingKey}
                onClick={() => void verifyApiKey(apiKey)}
              >
                {checkingKey ? "Checking…" : "Test key"}
              </button>
            </div>
            {hasApiKey &&
              (confirmRemoveKey ? (
                <div className="key-remove-confirm" role="alert">
                  <p>
                    Remove the saved key from this Mac? Questions, quizzes and
                    diagrams stay off until you add a key again.
                  </p>
                  <div className="key-actions">
                    <button
                      className="key-remove-confirm-button"
                      disabled={checkingKey}
                      onClick={async () => {
                        try {
                          await window.rolla.settings.removeApiKey();
                          setConfirmRemoveKey(false);
                          setKeyCheck(null);
                        } catch (error) {
                          setKeyCheck({
                            ok: false,
                            problem: "error",
                            message:
                              error instanceof Error
                                ? error.message
                                : String(error),
                            missingModels: [],
                          });
                        }
                      }}
                    >
                      Remove key
                    </button>
                    <button
                      className="key-test"
                      onClick={() => setConfirmRemoveKey(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  className="key-remove"
                  disabled={checkingKey}
                  onClick={() => setConfirmRemoveKey(true)}
                >
                  Remove saved key
                </button>
              ))}
            {keyCheck && (
              <p
                className={keyCheck.ok ? "key-status ok" : "key-status error"}
                role="status"
              >
                {keyCheck.message}
              </p>
            )}
            <AnthropicKeySection status={anthropicStatus} />
          </div>
        </div>
      )}
      <VideoPlayerOverlay
        citation={playingCitation}
        onClose={() => setPlayingCitation(null)}
      />
    </main>
  );
}
function DiagramDrawer({
  open,
  session,
  instructionals,
  model,
  effort,
  onClose,
}: {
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
    >
      <DiagramWorkspace
        session={session}
        instructionals={instructionals}
        model={model}
        effort={effort}
        onClose={onClose}
      />
    </aside>
  );
}
let nextDiagramId = 0;

const ACTOR_COLORS: Record<DiagramActor, string> = {
  you: "#4DB8FF",
  opponent: "#FF9A4D",
  both: "#C69BFF",
  result: "#B8C0CC",
};

const ACTOR_LEGEND: Record<DiagramActor, string> = {
  you: "You initiate",
  opponent: "Opponent initiates",
  both: "Contested / simultaneous",
  result: "Result / automatic consequence",
};

const drawableEdgeSelector = "path, line, polyline";

type ParsedSvg = { document: Document; root: SVGSVGElement };

function parseDiagramSvg(svg: string): ParsedSvg | null {
  const parser = new DOMParser();
  const xml = parser.parseFromString(svg, "image/svg+xml");
  if (
    xml.documentElement.localName === "svg" &&
    !xml.querySelector("parsererror")
  )
    return {
      document: xml,
      root: xml.documentElement as unknown as SVGSVGElement,
    };
  const html = parser.parseFromString(svg, "text/html");
  const root = html.querySelector("svg");
  return root ? { document: html, root: root as SVGSVGElement } : null;
}

const serializeDiagramSvg = ({ root }: ParsedSvg): string =>
  new XMLSerializer().serializeToString(root);

// Mermaid nodes contain both the visible container rect and, in some render
// modes, nested label/layout rects. Decorations must only change the direct
// child: altering a nested label rect makes the state text disappear while
// leaving the visible state boundary untouched.
function nodeContainerBox(node: Element): SVGRectElement | null {
  return (
    Array.from(node.children).find(
      (child): child is SVGRectElement => child.localName === "rect",
    ) ?? null
  );
}

function colorArrowMarker(
  svgDocument: Document,
  edge: Element,
  actor: DiagramActor,
): void {
  const markerEnd = edge.getAttribute("marker-end");
  const markerId = markerEnd?.match(/url\(#([^)]+)\)/)?.[1];
  if (!markerId) return;
  const marker = svgDocument.getElementById(markerId);
  if (!marker || !marker.parentElement) return;
  const coloredMarkerId = `${markerId}-rolla-${actor}`;
  if (!svgDocument.getElementById(coloredMarkerId)) {
    const coloredMarker = marker.cloneNode(true) as Element;
    coloredMarker.setAttribute("id", coloredMarkerId);
    for (const shape of coloredMarker.querySelectorAll<SVGElement>(
      "path, polygon, polyline",
    )) {
      shape.style.setProperty("fill", ACTOR_COLORS[actor], "important");
      shape.style.setProperty("stroke", ACTOR_COLORS[actor], "important");
    }
    marker.parentElement.append(coloredMarker);
  }
  edge.setAttribute("marker-end", `url(#${coloredMarkerId})`);
}

function decorateActorTransitions(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  let decorated = false;
  const labels = Array.from(
    svgDocument.querySelectorAll<SVGGElement>(".edgeLabel"),
  );
  // Mermaid's generated IDs differ between diagram types and releases. Keep
  // the ID lookup when it is available, but pair labels with edge paths by
  // render order as a reliable fallback. A missing ID must not stop label
  // colouring: that was making the whole ownership palette disappear.
  const edgePaths = Array.from(
    svgDocument.querySelectorAll<SVGElement>(".edgePath, .edgePaths > [id]"),
  );
  for (const [index, label] of labels.entries()) {
    const actor = diagramActorFromText(label.textContent ?? "");
    if (!actor) continue;
    decorated = true;
    label.setAttribute("data-rolla-actor", actor);
    for (const text of label.querySelectorAll<SVGElement>(
      "text, tspan, foreignObject, foreignObject *",
    )) {
      text.style.setProperty("color", ACTOR_COLORS[actor], "important");
      text.style.setProperty("fill", ACTOR_COLORS[actor], "important");
    }
    // Mermaid stores the link identifier on the edge-label group itself. Older
    // versions put it on a descendant, so retain that fallback for saved SVGs.
    const edgeId =
      label.getAttribute("data-id") ??
      label.querySelector("[data-id]")?.getAttribute("data-id");
    const edge =
      (edgeId
        ? Array.from(
            svgDocument.querySelectorAll<SVGElement>("[id], [data-id]"),
          ).find(
            (element) =>
              element.getAttribute("id") === edgeId ||
              element.getAttribute("data-id") === edgeId,
          )
        : undefined) ?? edgePaths[index];
    if (!edge) continue;
    edge.setAttribute("data-rolla-actor", actor);
    const drawableEdges = edge.matches(drawableEdgeSelector)
      ? [edge]
      : Array.from(edge.querySelectorAll<SVGElement>(drawableEdgeSelector));
    for (const drawableEdge of drawableEdges) {
      drawableEdge.setAttribute("data-rolla-actor", actor);
      drawableEdge.style.setProperty(
        "stroke",
        ACTOR_COLORS[actor],
        "important",
      );
      drawableEdge.style.setProperty("stroke-width", "2.7px", "important");
      if (actor === "result")
        drawableEdge.style.setProperty("stroke-dasharray", "7 4", "important");
      colorArrowMarker(svgDocument, drawableEdge, actor);
    }
  }
  return decorated ? serializeDiagramSvg(parsed) : svg;
}

function embedActorLegend(svg: string, actors: DiagramActor[]): string {
  if (!actors.length) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  const root = parsed.root;
  const namespace = "http://www.w3.org/2000/svg";
  const viewBox = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(/\s+/)
    .map(Number);
  if (viewBox.length !== 4 || viewBox.some((value) => !Number.isFinite(value)))
    return svg;
  const [x, y, width, height] = viewBox;
  const rowHeight = 20;
  const legendHeight = actors.length * rowHeight + 18;
  const legend = svgDocument.createElementNS(namespace, "g");
  legend.setAttribute("class", "diagram-actor-legend-svg");
  legend.setAttribute("aria-label", "Transition ownership legend");
  legend.setAttribute("transform", `translate(${x + 14} ${y + height + 12})`);
  const background = svgDocument.createElementNS(namespace, "rect");
  background.setAttribute("x", "-8");
  background.setAttribute("y", "-7");
  background.setAttribute("width", String(Math.max(160, width - 12)));
  background.setAttribute("height", String(legendHeight));
  background.setAttribute("rx", "5");
  background.setAttribute("fill", "#172017");
  background.setAttribute("stroke", "#475445");
  legend.append(background);
  for (const [index, actor] of actors.entries()) {
    const item = svgDocument.createElementNS(namespace, "g");
    item.setAttribute("transform", `translate(0 ${index * rowHeight + 7})`);
    const line = svgDocument.createElementNS(namespace, "line");
    line.setAttribute("x1", "0");
    line.setAttribute("x2", "18");
    line.setAttribute("stroke", ACTOR_COLORS[actor]);
    line.setAttribute("stroke-width", "3");
    if (actor === "result") line.setAttribute("stroke-dasharray", "7 4");
    const text = svgDocument.createElementNS(namespace, "text");
    text.setAttribute("x", "25");
    text.setAttribute("y", "4");
    text.setAttribute("fill", ACTOR_COLORS[actor]);
    text.setAttribute("font-size", "13");
    text.setAttribute("font-family", "system-ui, sans-serif");
    text.textContent = ACTOR_LEGEND[actor];
    item.append(line, text);
    legend.append(item);
  }
  root.setAttribute(
    "viewBox",
    `${x} ${y} ${width} ${height + legendHeight + 8}`,
  );
  return serializeDiagramSvg(parsed);
}

function decorateDiagramCitations(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  let decorated = false;
  const citationId = (value: string | null): string | null =>
    value?.match(/(?:citation:|CITATION_)([A-Za-z0-9_-]+)/i)?.[1] ?? null;

  // Mermaid normally preserves Markdown links as SVG anchors. Turn its custom
  // citation scheme into an explicit interaction target rather than navigating
  // to an inert URL.
  for (const link of svgDocument.querySelectorAll<SVGAElement>(
    "a[href], a[xlink\\:href]",
  )) {
    const id = citationId(
      link.getAttribute("href") ?? link.getAttribute("xlink:href"),
    );
    if (!id) continue;
    link.setAttribute("data-rolla-citation", id);
    link.setAttribute("role", "button");
    link.setAttribute("tabindex", "0");
    link.style.setProperty("cursor", "pointer");
    decorated = true;
  }

  // Some Mermaid label modes render raw citation text inside a foreignObject.
  // The surrounding element contains the *entire* state label, so replacing
  // its textContent with a play icon also deletes the state name. Mark the
  // label for interaction, while removing only the citation-token text node.
  const tokenPattern =
    /\s*(?:\[▶\]\(citation:[A-Za-z0-9_-]+\)|citation:[A-Za-z0-9_-]+|CITATION_[A-Za-z0-9_-]+)\s*/gi;
  for (const element of svgDocument.querySelectorAll<SVGElement>(
    "text, foreignObject *",
  )) {
    const id = citationId(element.textContent);
    if (!id || element.closest("[data-rolla-citation]")) continue;
    element.setAttribute("data-rolla-citation", id);
    element.setAttribute("data-rolla-citation-token", "true");
    element.setAttribute("role", "button");
    element.setAttribute("tabindex", "0");
    element.style.setProperty("cursor", "pointer");
    const textWalker = svgDocument.createTreeWalker(
      element,
      NodeFilter.SHOW_TEXT,
    );
    const textNodes: Text[] = [];
    for (let text = textWalker.nextNode(); text; text = textWalker.nextNode())
      textNodes.push(text as Text);
    for (const text of textNodes)
      text.data = text.data.replace(tokenPattern, " ");
    decorated = true;
  }
  return decorated ? serializeDiagramSvg(parsed) : svg;
}

function decorateDiagramNodeCopyButtons(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  const namespace = "http://www.w3.org/2000/svg";

  for (const node of svgDocument.querySelectorAll<SVGGElement>("g.node")) {
    const text =
      node.querySelector(".label")?.textContent?.replace(/\s+/g, " ").trim() ??
      node.textContent?.replace(/\s+/g, " ").trim();
    const box = nodeContainerBox(node);
    if (!text || !box || node.querySelector("[data-rolla-copy-node]")) continue;

    const x = Number(box.getAttribute("x"));
    const y = Number(box.getAttribute("y"));
    const width = Number(box.getAttribute("width"));
    if (![x, y, width].every(Number.isFinite)) continue;

    const button = svgDocument.createElementNS(namespace, "g");
    button.setAttribute("class", "diagram-node-copy");
    button.setAttribute("data-rolla-copy-node", text);
    button.setAttribute("role", "button");
    button.setAttribute("tabindex", "0");
    button.setAttribute("aria-label", "Copy box content");
    button.setAttribute("transform", `translate(${x + width - 11} ${y + 11})`);
    const title = svgDocument.createElementNS(namespace, "title");
    title.textContent = "Copy box content";
    const background = svgDocument.createElementNS(namespace, "circle");
    background.setAttribute("r", "8");
    const icon = svgDocument.createElementNS(namespace, "path");
    icon.setAttribute("d", "M-3-4h6v7h-6z M-1-2h5v7h-6v-5");
    button.append(title, background, icon);
    node.append(button);
  }
  return serializeDiagramSvg(parsed);
}

function normalizeMermaidSource(source: string): string {
  // Model output occasionally serializes line breaks twice ("\\n"). Mermaid
  // then treats the entire diagram as one line and displays the escape text.
  // Markdown links in state-diagram edge labels can cause Mermaid to emit
  // malformed SVG. Keep the citation identifier as plain label text instead;
  // decorateDiagramCitations turns it into the same clickable play marker
  // after Mermaid has produced valid SVG.
  return addFlowchartStartMarker(
    namespaceCollidingMermaidSubgraphs(
      source
        .replace(/\\(?:r\\)?n/g, "\n")
        // Mermaid's state-diagram renderer can produce malformed SVG when labels
        // contain Markdown links. Keep a safe token, then restore the interaction
        // only after Mermaid has generated the SVG.
        // Match only the citation control itself. A broad Markdown-link matcher
        // can begin at Mermaid's node opener (`A["...") and consume the whole
        // node up to a nested citation link, leaving invalid Mermaid behind.
        .replace(/\[▶\]\(\s*citation:([A-Za-z0-9_-]+)\s*\)/gi, "CITATION_$1")
        .replace(/citation:([A-Za-z0-9_-]+)/gi, "CITATION_$1")
        // Mermaid link support differs by diagram type; retain the label but never
        // send Markdown link syntax to the renderer.
        .replace(/\[([^[]\]\r\n]*)\]\([^)\r\n]*\)/g, "$1"),
    ),
  );
}

// Mermaid calculates node positions before we embed the media previews. Reserve
// a deliberately invisible label area first, then replace that area with the
// preview once the SVG exists. This keeps adjacent nodes, decision diamonds,
// and connectors outside the preview's footprint.
const PREVIEW_SPACER = "ROLLA_PREVIEW_SPACE";
const PREVIEW_SPACER_LINES = Array.from(
  { length: 10 },
  () => `<br/>${PREVIEW_SPACER}`,
).join("");

function reserveMermaidPreviewSpace(source: string): string {
  return source.replace(
    /(\b[A-Za-z][\w-]*\s*\[\s*"[^"\r\n]*CITATION_[A-Za-z0-9_-]+[^"\r\n]*)("\s*\])/g,
    (declaration, label: string, closer: string) => {
      if (label.includes(PREVIEW_SPACER)) return declaration;
      return `${label}${PREVIEW_SPACER_LINES}${closer}`;
    },
  );
}

function removeMermaidPreviewSpacers(svg: string): string {
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const walker = parsed.document.createTreeWalker(
    parsed.document,
    NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.data.includes(PREVIEW_SPACER))
      text.data = text.data.replaceAll(PREVIEW_SPACER, "");
  }
  return serializeDiagramSvg(parsed);
}

function hasWellFormedSvg(svg: string): boolean {
  // Mermaid uses foreignObject labels in flowcharts. Chromium renders those
  // SVGs correctly, even when XML parsing reports a strictness issue, so
  // rejecting them here turns valid diagrams into a false render failure.
  // Its error documents do not begin with an SVG root.
  return /^\s*<svg(?:\s|>)/i.test(svg) && !/<parsererror\b/i.test(svg);
}

function classicFlowchartSource(source: string): string | null {
  // Mermaid's newer flowchart renderer is more capable, but large generated
  // diagrams with many HTML labels can fail during layout in Chromium. Its
  // established `graph` renderer accepts the same flowchart syntax and is a
  // useful, deliberately conservative retry path.
  const classic = source.replace(
    /^(\s*)flowchart(\s+(?:TB|TD|BT|RL|LR)\b)/im,
    "$1graph$2",
  );
  return classic === source ? null : classic;
}

function decorateMermaidSvg(svg: string, actors: DiagramActor[]): string {
  // Decorations are conveniences, never a reason to hide a diagram that
  // Mermaid itself successfully rendered. Return the original SVG if an SVG
  // variation from Mermaid cannot be safely post-processed.
  try {
    const decorated = embedActorLegend(
      decorateDiagramNodeCopyButtons(
        decorateDiagramCitations(
          decorateActorTransitions(removeMermaidPreviewSpacers(svg)),
        ),
      ),
      actors,
    );
    return hasWellFormedSvg(decorated) ? decorated : svg;
  } catch {
    return svg;
  }
}

type MermaidEvidenceReference = { citation: Citation; stateLabel: string };
type MermaidStatePreview = { frameUrl: string };
type FloatingPlayer = {
  id: string;
  citation: Citation;
  x: number;
  y: number;
  width?: number;
  height?: number;
  maximized: boolean;
};
type PlayerConnector = { id: string; path: string };

function mermaidEvidenceReferences(
  source: string,
  citationsById: Map<string, Citation>,
): MermaidEvidenceReference[] {
  const references: MermaidEvidenceReference[] = [];
  const seen = new Set<string>();
  // Match every explicit rectangle declaration, including nodes introduced on
  // a transition line (`A --> B["…"]`). The former line-start matcher skipped
  // exactly those states in large generated diagrams.
  for (const node of source.matchAll(
    /\b([A-Za-z][\w-]*)\s*\[\s*"([^"\r\n]*)"\s*\]/g,
  )) {
    const stateLabel = node[2]
      .replace(/<br\s*\/?>(?:\s*)/gi, " ")
      .replace(/CITATION_[A-Za-z0-9_-]+/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    for (const match of node[2].matchAll(/CITATION_([A-Za-z0-9_-]+)/gi)) {
      const citation = citationsById.get(match[1]);
      if (!citation) continue;
      const key = `${citation.videoId}:${citation.startMs}:${node[1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      references.push({ citation, stateLabel });
    }
  }
  return references;
}

function embedMermaidStateFrames(
  svg: string,
  references: MermaidEvidenceReference[],
  frameUrls: Map<string, MermaidStatePreview>,
): string {
  if (!references.length || !frameUrls.size) return svg;
  const parsed = parseDiagramSvg(svg);
  if (!parsed) return svg;
  const svgDocument = parsed.document;
  const namespace = "http://www.w3.org/2000/svg";
  const claimedNodes = new Set<Element>();
  for (const reference of references) {
    const citationId = reference.citation.id;
    const resources = citationId ? frameUrls.get(citationId) : undefined;
    if (!citationId || !resources) continue;
    const marker = [
      ...svgDocument.querySelectorAll<SVGElement>("[data-rolla-citation]"),
    ].find(
      (element) => element.getAttribute("data-rolla-citation") === citationId,
    );
    const node = marker?.closest("g.node");
    const box = node ? nodeContainerBox(node) : null;
    if (
      !marker ||
      !node ||
      !box ||
      claimedNodes.has(node) ||
      node.querySelector("[data-rolla-video-preview]")
    )
      continue;
    const x = Number(box.getAttribute("x"));
    const y = Number(box.getAttribute("y"));
    const width = Number(box.getAttribute("width"));
    const height = Number(box.getAttribute("height"));
    if (![x, y, width, height].every(Number.isFinite) || height < 28) continue;
    const previewWidth = Math.max(30, width - 16);
    const previewHeight = Math.max(
      42,
      Math.min(previewWidth * (9 / 16), height - 20),
    );
    // Linked citation controls are distinct SVG anchors and would otherwise
    // duplicate the play affordance. Raw tokens were removed text-node by
    // text-node above, so never hide their parent label.
    if (!marker.hasAttribute("data-rolla-citation-token"))
      marker.style.setProperty("opacity", "0");
    const previewGroup = svgDocument.createElementNS(namespace, "g");
    previewGroup.setAttribute("class", "rolla-state-preview");
    const footer = svgDocument.createElementNS(namespace, "rect");
    footer.setAttribute("class", "rolla-state-preview-footer");
    const previewX = x + 8;
    const previewY = y + height - previewHeight - 8;
    footer.setAttribute("x", String(x + 7));
    footer.setAttribute("y", String(previewY - 4));
    footer.setAttribute("width", String(Math.max(0, width - 14)));
    footer.setAttribute("height", String(previewHeight + 8));
    footer.setAttribute("rx", "4");
    const divider = svgDocument.createElementNS(namespace, "line");
    divider.setAttribute("class", "rolla-state-preview-divider");
    divider.setAttribute("x1", String(x + 8));
    divider.setAttribute("x2", String(x + width - 8));
    divider.setAttribute("y1", String(previewY - 5));
    divider.setAttribute("y2", String(previewY - 5));
    const previewBorder = svgDocument.createElementNS(namespace, "rect");
    previewBorder.setAttribute("class", "rolla-state-preview-border");
    previewBorder.setAttribute("x", String(previewX - 1));
    previewBorder.setAttribute("y", String(previewY - 1));
    previewBorder.setAttribute("width", String(previewWidth + 2));
    previewBorder.setAttribute("height", String(previewHeight + 2));
    previewBorder.setAttribute("rx", "3");
    const image = svgDocument.createElementNS(namespace, "image");
    image.setAttribute("x", String(previewX));
    image.setAttribute("y", String(previewY));
    image.setAttribute("width", String(previewWidth));
    image.setAttribute("height", String(previewHeight));
    image.setAttribute("preserveAspectRatio", "xMidYMid meet");
    image.setAttribute("href", resources.frameUrl);
    image.setAttribute("data-rolla-video-preview", citationId);
    image.setAttribute("data-rolla-citation", citationId);
    image.setAttribute("role", "button");
    image.setAttribute("tabindex", "0");
    image.setAttribute(
      "aria-label",
      `Play clip: ${reference.citation.label ?? reference.stateLabel}`,
    );
    image.style.setProperty("cursor", "pointer");
    const play = svgDocument.createElementNS(namespace, "g");
    play.setAttribute("class", "rolla-state-preview-play");
    play.setAttribute("data-rolla-citation", citationId);
    play.setAttribute("role", "button");
    play.setAttribute("tabindex", "0");
    play.setAttribute(
      "aria-label",
      `Play clip: ${reference.citation.label ?? reference.stateLabel}`,
    );
    play.setAttribute(
      "transform",
      `translate(${previewX + previewWidth / 2} ${previewY + previewHeight / 2})`,
    );
    play.style.setProperty("cursor", "pointer");
    const title = svgDocument.createElementNS(namespace, "title");
    title.textContent = "Play video clip";
    const badge = svgDocument.createElementNS(namespace, "circle");
    badge.setAttribute("r", String(Math.max(7, previewHeight * 0.09)));
    const triangle = svgDocument.createElementNS(namespace, "path");
    triangle.setAttribute("d", "M-3.5-5.5 L6 0 L-3.5 5.5 Z");
    play.append(title, badge, triangle);
    previewGroup.append(footer, divider, previewBorder, image, play);
    node.append(previewGroup);
    claimedNodes.add(node);
  }
  return serializeDiagramSvg(parsed);
}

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
  const [svg, setSvg] = useState("");
  const [floatingPlayers, setFloatingPlayers] = useState<FloatingPlayer[]>([]);
  const [connectors, setConnectors] = useState<PlayerConnector[]>([]);
  const [copied, setCopied] = useState(false);
  const [viewing, setViewing] = useState(false);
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

    const render = async () => {
      try {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "dark",
          themeVariables: {
            primaryColor: "#485535",
            primaryTextColor: "#f0f3ec",
            primaryBorderColor: "#93a37f",
            lineColor: "#b7c5ac",
            secondaryColor: "#202720",
            tertiaryColor: "#121812",
          },
        });
        let svg: string;
        try {
          ({ svg } = await mermaid.render(id.current, presentationSource));
        } catch (firstError) {
          const fallbackSource = classicFlowchartSource(presentationSource);
          if (!fallbackSource) throw firstError;
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: "dark",
            flowchart: { defaultRenderer: "dagre-d3", htmlLabels: false },
          });
          ({ svg } = await mermaid.render(
            `${id.current}-classic`,
            fallbackSource,
          ));
        }
        const decorated = decorateMermaidSvg(svg, actors);
        // Avoid injecting Mermaid's XML error document: Chromium otherwise
        // displays it as “This page contains the following errors”.
        if (!hasWellFormedSvg(decorated))
          throw new Error("Mermaid produced malformed SVG.");
        if (!cancelled) {
          setBaseSvg(decorated);
          setSvg(decorated);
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
  }, [normalizedSource, actors]);

  useEffect(() => {
    let cancelled = false;
    if (!baseSvg || !stateReferences.length) return;
    const uniqueReferences = [
      ...new Map(
        stateReferences.map((reference) => [reference.citation.id, reference]),
      ).values(),
    ];
    const workers = Math.min(3, uniqueReferences.length);
    let nextIndex = 0;
    const loadPreview = async (): Promise<
      Array<[string, MermaidStatePreview]>
    > => {
      const entries: Array<[string, MermaidStatePreview]> = [];
      while (nextIndex < uniqueReferences.length) {
        const reference = uniqueReferences[nextIndex++];
        const id = reference.citation.id;
        if (!id) continue;
        const frameUrl = await window.rolla.media.frame(
          reference.citation.videoId,
          reference.citation.startMs,
        );
        if (frameUrl) entries.push([id, { frameUrl }]);
      }
      return entries;
    };
    void Promise.all(Array.from({ length: workers }, loadPreview)).then(
      (groups) => {
        if (cancelled) return;
        const frames = new Map(groups.flat());
        setSvg(embedMermaidStateFrames(baseSvg, stateReferences, frames));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [baseSvg, stateReferences]);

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
  }, [viewing]);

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

  if (streaming && !svg) {
    return (
      <div className="diagram diagram-loading" role="status" aria-live="polite">
        <LoaderCircle />
      </div>
    );
  }

  if (error) {
    return (
      <div className="diagram-shell">
        <div className="diagram diagram-error" role="status">
          <AlertTriangle />
          <div>
            <p>This Mermaid diagram could not be rendered.</p>
            <small>
              {error || "Copy the source to inspect or correct it."}
            </small>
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
          className="diagram"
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
        </div>
      </div>
      {viewing && (
        <div
          className="diagram-modal"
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

function MarkdownPre({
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

const snippetCache = new Map<string, Promise<string | null>>();
const cachedSnippet = (citation: Citation) => {
  const start = Math.max(0, citation.startMs - 3000);
  const end = citation.endMs + 3000;
  const key = `${citation.videoId}:${start}:${end}`;
  if (!snippetCache.has(key)) {
    const request = window.rolla.media
      .snippet(citation.videoId, start, end)
      .then((url) => {
        if (url) {
          const preload = document.createElement("video");
          preload.preload = "auto";
          preload.src = url;
          preload.load();
        }
        return url;
      })
      // A source can disappear after analysis. Keep callers out of a permanent
      // loading state when the local conversion fails.
      .catch(() => null);
    snippetCache.set(key, request);
  }
  return snippetCache.get(key)!;
};

function FloatingVideoPlayers({
  players,
  onClose,
  onUpdate,
  onFocus,
}: {
  players: FloatingPlayer[];
  onClose: (id: string) => void;
  onUpdate: (
    id: string,
    patch: Partial<
      Pick<FloatingPlayer, "x" | "y" | "width" | "height" | "maximized">
    >,
  ) => void;
  onFocus: (id: string) => void;
}): ReactElement | null {
  if (!players.length) return null;
  return (
    <div
      className="floating-player-layer"
      aria-label="Open diagram video players"
    >
      {players.map((player, index) => (
        <FloatingVideoPlayer
          key={player.id}
          player={player}
          layer={index}
          onClose={onClose}
          onUpdate={onUpdate}
          onFocus={onFocus}
        />
      ))}
    </div>
  );
}

type ResizeCorner = "nw" | "ne" | "sw" | "se";

function FloatingVideoPlayer({
  player: item,
  layer,
  onClose,
  onUpdate,
  onFocus,
}: {
  player: FloatingPlayer;
  layer: number;
  onClose: (id: string) => void;
  onUpdate: (
    id: string,
    patch: Partial<
      Pick<FloatingPlayer, "x" | "y" | "width" | "height" | "maximized">
    >,
  ) => void;
  onFocus: (id: string) => void;
}): ReactElement {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const player = useRef<HTMLVideoElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const resize = useRef<{
    corner: ResizeCorner;
    x: number;
    y: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setUrl(null);
    void cachedSnippet(item.citation).then((next) => {
      if (current) {
        setUrl(next);
        setLoading(false);
      }
    });
    return () => {
      current = false;
    };
  }, [item.citation]);
  const startDrag = (event: React.PointerEvent<HTMLElement>) => {
    onFocus(item.id);
    if (item.maximized || event.button !== 0) return;
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: item.x,
      top: item.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    onUpdate(item.id, {
      x: Math.max(0, drag.current.left + event.clientX - drag.current.x),
      y: Math.max(0, drag.current.top + event.clientY - drag.current.y),
    });
  };
  const stopDrag = (event: React.PointerEvent<HTMLElement>) => {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const startResize = (
    corner: ResizeCorner,
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (item.maximized || event.button !== 0) return;
    const box = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!box) return;
    event.preventDefault();
    event.stopPropagation();
    onFocus(item.id);
    resize.current = {
      corner,
      x: event.clientX,
      y: event.clientY,
      left: box.left,
      top: box.top,
      right: box.right,
      bottom: box.bottom,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = resize.current;
    if (!active) return;
    const minWidth = 340;
    const minHeight = 250;
    const margin = 8;
    let left = active.corner.includes("w")
      ? active.left + event.clientX - active.x
      : active.left;
    let right = active.corner.includes("e")
      ? active.right + event.clientX - active.x
      : active.right;
    let top = active.corner.includes("n")
      ? active.top + event.clientY - active.y
      : active.top;
    let bottom = active.corner.includes("s")
      ? active.bottom + event.clientY - active.y
      : active.bottom;
    if (right - left < minWidth) {
      if (active.corner.includes("w")) left = right - minWidth;
      else right = left + minWidth;
    }
    if (bottom - top < minHeight) {
      if (active.corner.includes("n")) top = bottom - minHeight;
      else bottom = top + minHeight;
    }
    if (left < margin) {
      left = margin;
      if (!active.corner.includes("w"))
        right = Math.max(right, left + minWidth);
    }
    if (top < margin) {
      top = margin;
      if (!active.corner.includes("n"))
        bottom = Math.max(bottom, top + minHeight);
    }
    if (right > window.innerWidth - margin) {
      right = window.innerWidth - margin;
      if (!active.corner.includes("e")) left = Math.min(left, right - minWidth);
    }
    if (bottom > window.innerHeight - margin) {
      bottom = window.innerHeight - margin;
      if (!active.corner.includes("s")) top = Math.min(top, bottom - minHeight);
    }
    onUpdate(item.id, {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    });
  };
  const stopResize = (event: React.PointerEvent<HTMLDivElement>) => {
    resize.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const playerStyle: CSSProperties = item.maximized
    ? { zIndex: 1200 + layer }
    : {
        left: item.x,
        top: item.y,
        width: item.width,
        height: item.height,
        zIndex: 1200 + layer,
      };
  return (
    <section
      data-floating-player-id={item.id}
      className={`floating-video-player${item.maximized ? " maximized" : ""}`}
      style={playerStyle}
      onPointerDown={() => onFocus(item.id)}
      role="dialog"
      aria-label={`Video clip: ${item.citation.label ?? time(item.citation.startMs)}. Drag a highlighted corner to resize.`}
    >
      <header
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
      >
        <span>
          <Play size={13} /> {item.citation.label ?? "Diagram clip"} ·{" "}
          {time(item.citation.startMs)}
        </span>
        <div>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onUpdate(item.id, { maximized: !item.maximized })}
            aria-label={
              item.maximized ? "Restore player size" : "Maximize player"
            }
            title={item.maximized ? "Restore" : "Maximize"}
          >
            {item.maximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onClose(item.id)}
            aria-label="Close player"
            title="Close"
          >
            <X size={17} />
          </button>
        </div>
      </header>
      <div className="floating-video-frame">
        {loading && (
          <div className="player-loading">
            <LoaderCircle className="spin" /> Preparing clip…
          </div>
        )}
        {url && (
          <video
            ref={player}
            src={url}
            controls
            autoPlay
            preload="auto"
            onCanPlay={() => void player.current?.play().catch(() => undefined)}
            onError={() => {
              setUrl(null);
              setLoading(false);
            }}
          />
        )}
        {!loading && !url && <p>That local video is no longer available.</p>}
      </div>
      {!item.maximized &&
        (["nw", "ne", "sw", "se"] as const).map((corner) => (
          <div
            key={corner}
            className={`floating-resize-handle ${corner}`}
            title={`Drag to resize from the ${corner === "nw" ? "top-left" : corner === "ne" ? "top-right" : corner === "sw" ? "bottom-left" : "bottom-right"} corner`}
            onPointerDown={(event) => startResize(corner, event)}
            onPointerMove={moveResize}
            onPointerUp={stopResize}
            onPointerCancel={stopResize}
          />
        ))}
    </section>
  );
}

function CitationChip({
  citation,
  onOpen,
}: {
  citation: Citation;
  onOpen: (citation: Citation) => void;
}): ReactElement {
  const [frameUrl, setFrameUrl] = useState<string | null | undefined>(
    undefined,
  );
  useEffect(() => {
    let current = true;
    void cachedSnippet(citation);
    void window.rolla.media
      .frame(citation.videoId, citation.startMs)
      .then((url) => {
        if (current) setFrameUrl(url);
      })
      .catch(() => {
        if (current) setFrameUrl(null);
      });
    return () => {
      current = false;
    };
  }, [citation]);
  const isStill = citation.kind === "visual";
  const title = citation.label ?? (isStill ? "Still from the demonstration" : "Watch the clip");
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  // The marks use fractions of the frame, so they line up with this smaller
  // preview once its pixel size is known.
  const annotationSvg = useMemo(
    () =>
      isStill && citation.annotations?.length && frameSize
        ? stillAnnotationSvg(citation.annotations, frameSize.width, frameSize.height)
        : "",
    [isStill, citation.annotations, frameSize],
  );
  return (
    <button
      className="clip-preview"
      data-kind={citation.kind}
      type="button"
      onClick={() => onOpen(citation)}
      title={`${title} · ${time(citation.startMs)}`}
      aria-label={`Play clip: ${title}`}
    >
      {frameUrl ? (
        <span className="clip-preview-frame">
          <img
            src={frameUrl}
            alt={`Video frame: ${title}`}
            onLoad={(event) =>
              setFrameSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
            onError={() => setFrameUrl(null)}
          />
          {annotationSvg && (
            <span
              className="clip-preview-annotations"
              dangerouslySetInnerHTML={{ __html: annotationSvg }}
            />
          )}
        </span>
      ) : (
        <span className="clip-preview-loading">
          {frameUrl === undefined
            ? "Preparing video preview…"
            : "Video preview unavailable"}
        </span>
      )}
      <span className="clip-preview-caption">
        <Play className="clip-preview-play" size={isStill ? 18 : 42} aria-hidden="true" />
        <span className="clip-preview-title">{title}</span>
        <time>{time(citation.startMs)}</time>
      </span>
    </button>
  );
}

function VideoPlayerOverlay({
  citation,
  onClose,
}: {
  citation: Citation | null;
  onClose: () => void;
}): ReactElement | null {
  const [visibleCitation, setVisibleCitation] = useState<Citation | null>(
    citation,
  );
  const [closing, setClosing] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cues, setCues] = useState<CitationCue[]>([]);
  const [playbackMs, setPlaybackMs] = useState(0);
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (citation) {
      setVisibleCitation(citation);
      setClosing(false);
      return;
    }
    if (!visibleCitation) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setVisibleCitation(null);
      setUrl(null);
      setLoading(false);
    }, 180);
    return () => clearTimeout(timer);
  }, [citation, visibleCitation]);
  useEffect(() => {
    if (!visibleCitation) return;
    let current = true;
    const clipStart = Math.max(0, visibleCitation.startMs - 3000);
    const clipEnd = visibleCitation.endMs + 3000;
    setLoading(true);
    setUrl(null);
    setCues([]);
    setPlaybackMs(clipStart);
    void cachedSnippet(visibleCitation).then((next) => {
      if (current) {
        setUrl(next);
        setLoading(false);
      }
    });
    void window.rolla.media
      .citationCues(visibleCitation.videoId, clipStart, clipEnd)
      .then((next) => {
        if (current) setCues(next);
      });
    return () => {
      current = false;
    };
  }, [visibleCitation]);
  useEffect(() => {
    if (!visibleCitation) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [visibleCitation, onClose]);
  if (!visibleCitation) return null;
  const clipStart = Math.max(0, visibleCitation.startMs - 3000);
  const activeCue =
    cues.find((cue) => playbackMs >= cue.startMs && playbackMs <= cue.endMs) ??
    cues.reduce<CitationCue | undefined>(
      (closest, cue) =>
        !closest ||
        Math.abs(cue.startMs - playbackMs) <
          Math.abs(closest.startMs - playbackMs)
          ? cue
          : closest,
      undefined,
    );
  const inEvidence =
    playbackMs >= visibleCitation.startMs &&
    playbackMs <= visibleCitation.endMs;
  const cueHeading = inEvidence
    ? (visibleCitation.label ?? "Focus moment")
    : playbackMs < visibleCitation.startMs
      ? "Lead-in"
      : "Follow-through";
  return (
    <div
      className={`player-backdrop${closing ? " closing" : ""}`}
      role="presentation"
      onMouseDown={onClose}
    >
      <section
        className="player-overlay"
        role="dialog"
        aria-modal="true"
        aria-label={`Clip at ${time(visibleCitation.startMs)}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <span>
            <Play size={14} /> {visibleCitation.label ?? "Video clip"} ·{" "}
            {time(visibleCitation.startMs)}
          </span>
          <button type="button" aria-label="Close player" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="player-frame">
          {loading && (
            <div className="player-loading">
              <LoaderCircle className="spin" /> Preparing clip…
            </div>
          )}
          {url && (
            <video
              ref={player}
              src={url}
              controls
              autoPlay
              preload="auto"
              onCanPlay={() =>
                void player.current?.play().catch(() => undefined)
              }
              onError={() => {
                setUrl(null);
                setLoading(false);
              }}
              onTimeUpdate={(event) =>
                setPlaybackMs(
                  clipStart + event.currentTarget.currentTime * 1000,
                )
              }
            />
          )}
          {!loading && !url && <p>That local video is no longer available.</p>}
        </div>
        <div className="citation-cue" aria-live="polite">
          <span>{cueHeading}</span>
          <p>{activeCue?.text ?? visibleCitation.excerpt}</p>
        </div>
      </section>
    </div>
  );
}
function AssistantMessageMenu({
  message,
}: {
  message: ChatMessage;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"content" | "id" | null>(null);
  const copy = async (value: string, kind: "content" | "id") => {
    await navigator.clipboard.writeText(value);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1400);
  };
  return (
    <div className="message-menu">
      <button
        className="message-menu-trigger"
        type="button"
        aria-label="Message options"
        title="Message options"
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal size={17} />
      </button>
      {open && (
        <div className="message-menu-popover" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => void copy(message.text, "content")}
          >
            {copied === "content" ? "Response copied" : "Copy response"}
          </button>
          <button
            type="button"
            role="menuitem"
            className="message-id"
            title={message.id}
            onClick={() => void copy(message.id, "id")}
          >
            <span>
              {copied === "id" ? "Message ID copied" : "Copy message ID"}
            </span>
            <code>{message.id}</code>
          </button>
        </div>
      )}
    </div>
  );
}

function addLegacyCitationLinks(text: string, citations: Citation[]): string {
  const parts = text.split(/(\n\s*\n)/);
  const contentIndexes = parts
    .map((part, index) => ({ part, index }))
    .filter(({ part }) => part.trim() && !/^\n\s*\n$/.test(part));
  for (const [citationIndex, citation] of citations.entries()) {
    const terms = new Set(
      (citation.excerpt.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(
        (term) =>
          ![
            "that",
            "this",
            "with",
            "from",
            "some",
            "were",
            "have",
            "into",
            "they",
          ].includes(term),
      ),
    );
    const target = contentIndexes.reduce<{
      index: number;
      score: number;
    } | null>((best, candidate) => {
      const lower = candidate.part.toLowerCase();
      const score = [...terms].reduce(
        (total, term) => total + (lower.includes(term) ? 1 : 0),
        0,
      );
      return !best || score > best.score
        ? { index: candidate.index, score }
        : best;
    }, null) ?? { index: parts.length - 1, score: 0 };
    parts[target.index] +=
      ` [▶](citation:${citation.id ?? `legacy-${citationIndex}`})`;
  }
  return parts.join("");
}

function Message({
  message,
  streaming = false,
  onOpenEvidence,
  onCompactifyDiagram,
  compactifyingDisabled,
}: {
  message: ChatMessage;
  streaming?: boolean;
  onOpenEvidence: (citation: Citation) => void;
  onCompactifyDiagram: (source: string) => void;
  compactifyingDisabled: boolean;
}): ReactElement {
  const hasInlineCitations = /\]\(citation:[^)]+\)/.test(message.text);
  const consolidated = useMemo(
    () => consolidateCitations(message.citations),
    [message.citations],
  );
  const citationsById = useMemo(() => {
    const map = new Map(consolidated.citationById);
    for (const [index, citation] of consolidated.citations.entries())
      if (!citation.id) map.set(`legacy-${index}`, citation);
    return map;
  }, [consolidated]);
  // Older saved answers predate positional citation links. Place each control by
  // the paragraph with the strongest overlap with its saved transcript excerpt.
  const text = canonicalizeCitationLinks(
    addLegacyCitationLinks(
      message.text.replace(/\[source:[^\]]+\]/g, ""),
      hasInlineCitations ? [] : consolidated.citations,
    ),
    citationsById,
  );
  const markdownComponents = useMemo(
    () => ({
      pre: (props: { children?: ReactNode }) => (
        <MarkdownPre
          {...props}
          streaming={streaming}
          citationsById={citationsById}
          onCompactifyDiagram={onCompactifyDiagram}
          compactifyingDisabled={compactifyingDisabled}
        />
      ),
      a: ({ href }: { href?: string }) => {
        const citation = href?.startsWith("citation:")
          ? citationsById.get(href.slice("citation:".length))
          : undefined;
        return citation ? (
          <CitationChip citation={citation} onOpen={onOpenEvidence} />
        ) : (
          <a href={href} target="_blank" rel="noreferrer">
            Link
          </a>
        );
      },
    }),
    [
      citationsById,
      onOpenEvidence,
      streaming,
      onCompactifyDiagram,
      compactifyingDisabled,
    ],
  );
  return (
    <article className={`message ${message.role}`}>
      {message.role === "assistant" && !streaming && (
        <AssistantMessageMenu message={message} />
      )}
      <div className="bubble">
        {message.role === "assistant" ? (
          <div className="markdown">
            <ReactMarkdown
              components={markdownComponents}
              remarkPlugins={[remarkGfm]}
              // react-markdown removes unknown URI schemes by default. Citations
              // are internal UI actions, not navigable URLs, so retain only this
              // one additional scheme and keep its normal URL sanitisation for
              // everything else.
              urlTransform={(url) =>
                url.startsWith("citation:") ? url : defaultUrlTransform(url)
              }
            >
              {text}
            </ReactMarkdown>
          </div>
        ) : (
          <p>{text}</p>
        )}
      </div>
      {message.legacyUnverified && (
        <small className="legacy-warning">
          Unverified legacy answer — no preserved evidence trace.
        </small>
      )}
    </article>
  );
}
type QuizPage = "library" | "create" | "detail" | "take" | "review";

function QuizBlocker({ blocker }: { blocker: ChatBlocker }): ReactElement {
  return (
    <div className="composer-blocker quiz-blocker" role="status">
      <span>{blocker.message}</span>
      <button type="button" onClick={blocker.onAction}>
        {blocker.action}
      </button>
    </div>
  );
}

function Quizzes({
  onOpenClip,
  blocker,
}: {
  onOpenClip: (citation: Citation) => void;
  /** Why quizzes cannot be created now, if they cannot. */
  blocker: ChatBlocker | null;
}): ReactElement {
  const [page, setPage] = useState<QuizPage>("library");
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [detail, setDetail] = useState<QuizDetail | null>(null);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<QuizAnswerFeedback | null>(null);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2>(1);
  const [topic, setTopic] = useState("");
  const [learningGoal, setLearningGoal] = useState("");
  const [questionCount, setQuestionCount] = useState(10);
  const [generating, setGenerating] = useState(false);
  const [generationStatus, setGenerationStatus] = useState("");
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const load = useCallback(async () => setQuizzes(await window.rolla.quizzes.list()), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => window.rolla.quizzes.onGenerationEvent(event => setGenerationStatus(event.status)), []);

  const openQuiz = async (id: string) => {
    const [nextDetail, nextAttempts] = await Promise.all([
      window.rolla.quizzes.get(id),
      window.rolla.quizzes.attempts(id),
    ]);
    if (!nextDetail) return;
    setDetail(nextDetail);
    setAttempts(nextAttempts);
    setAttempt(null);
    setFeedback(null);
    setPage("detail");
  };
  const begin = async () => {
    if (!detail) return;
    const next = await window.rolla.quizzes.startAttempt(detail.quiz.id);
    setAttempt(next);
    const answered = new Set(next.answers.map(answer => answer.questionId));
    setQuestionId(detail.questions.find(question => !answered.has(question.id))?.id ?? null);
    setSelectedOption(null);
    setFeedback(null);
    setPage(next.status === "completed" ? "review" : "take");
    await load();
  };
  const generate = async () => {
    if (blocker) return;
    setGenerating(true); setError(""); setSuggestions([]); setGenerationStatus("Preparing quiz request");
    try {
      const result = await window.rolla.quizzes.generate({ topic: topic.trim(), learningGoal: learningGoal.trim(), questionCount });
      if (!result.feasible) {
        setError(result.reason); setSuggestions(result.suggestedGoals); setWizardStep(1); return;
      }
      setDetail(result.quiz); setAttempts([]); setPage("detail"); await load();
    } catch (nextError) {
      setError(ipcErrorMessage(nextError));
    } finally { setGenerating(false); setGenerationStatus(""); }
  };
  const submit = async (optionId: string) => {
    if (!attempt || !questionId || submittingAnswer) return;
    setSelectedOption(optionId);
    setSubmittingAnswer(true);
    try {
      const nextFeedback = await window.rolla.quizzes.submitAnswer(attempt.id, questionId, optionId);
      setFeedback(nextFeedback);
      setAttempt(await window.rolla.quizzes.getAttempt(attempt.id));
    } catch (nextError) { setError(nextError instanceof Error ? nextError.message : String(nextError)); }
    finally { setSubmittingAnswer(false); }
  };
  const nextQuestion = async () => {
    if (!attempt || !detail) return;
    const refreshed = await window.rolla.quizzes.getAttempt(attempt.id);
    if (!refreshed) return;
    setAttempt(refreshed);
    if (refreshed.status === "completed") {
      setPage("review"); setFeedback(null); await load(); return;
    }
    const answered = new Set(refreshed.answers.map(answer => answer.questionId));
    setQuestionId(detail.questions.find(question => !answered.has(question.id))?.id ?? null);
    setSelectedOption(null); setFeedback(null); setSubmittingAnswer(false);
  };
  const review = (selectedAttempt: QuizAttempt) => { setAttempt(selectedAttempt); setFeedback(null); setPage("review"); };
  const currentQuestion = detail?.questions.find(question => question.id === questionId) ?? null;
  const answeredCount = attempt?.answers.length ?? 0;

  if (page === "create") return (
    <section className="quiz-workspace">
      <header className="quiz-header">
        <div><p className="eyebrow">QUIZ WIZARD</p><h1>Create an evidence-backed quiz</h1><p>The quiz agent will check your ready instructionals before creating anything.</p></div>
        <button className="quiz-secondary" type="button" onClick={() => setPage("library")} disabled={generating}>Cancel</button>
      </header>
      <div className="quiz-wizard">
        <div className="quiz-steps"><span className={wizardStep === 1 ? "active" : "done"}>1 · Goal</span><span className={wizardStep === 2 ? "active" : ""}>2 · Review</span></div>
        {wizardStep === 1 ? (
          <form onSubmit={event => { event.preventDefault(); setError(""); setSuggestions([]); setWizardStep(2); }}>
            <label>Topic<input value={topic} onChange={event => setTopic(event.target.value)} minLength={3} maxLength={160} required placeholder="Example: knee-cut passing" /></label>
            <label>Narrow learning goal<textarea value={learningGoal} onChange={event => setLearningGoal(event.target.value)} minLength={10} maxLength={500} required placeholder="Example: Recognize when to switch from the knee cut to a back step based on the bottom player's knee position." /></label>
            <label>Number of questions<input type="number" value={questionCount} onChange={event => setQuestionCount(Number(event.target.value))} min={5} max={20} step={1} required /></label>
            {blocker && <QuizBlocker blocker={blocker} />}
            {error && <div className="quiz-error"><AlertTriangle size={18} /><div><strong>That quiz cannot be created yet.</strong><p>{error}</p></div></div>}
            {suggestions.length > 0 && <div className="quiz-suggestions"><strong>Try a supported, narrower goal</strong>{suggestions.map(suggestion => <button type="button" key={suggestion} onClick={() => { setLearningGoal(suggestion); setError(""); setSuggestions([]); }}>{suggestion}</button>)}</div>}
            <button className="new" type="submit">Review request</button>
          </form>
        ) : (
          <div className="quiz-review-request">
            <p className="eyebrow">TOPIC</p><h2>{topic.trim()}</h2>
            <p className="eyebrow">LEARNING GOAL</p><p>{learningGoal.trim()}</p>
            <p className="eyebrow">LENGTH</p><p>{questionCount} multiple-choice questions</p>
            {blocker && !generating && <QuizBlocker blocker={blocker} />}
            {generating ? <div className="quiz-generating"><LoaderCircle className="spin" /><strong>{generationStatus || "Researching your instructionals"}</strong><span>This may take a few minutes for a well-grounded quiz.</span></div> : <div className="quiz-actions"><button className="quiz-secondary" type="button" onClick={() => setWizardStep(1)}>Edit</button><button className="new" type="button" disabled={Boolean(blocker)} onClick={() => void generate()}>Create quiz</button></div>}
          </div>
        )}
      </div>
    </section>
  );

  if (page === "take" && detail && attempt && currentQuestion) {
    const ordinal = detail.questions.findIndex(question => question.id === currentQuestion.id);
    return <section className="quiz-workspace quiz-taking">
      <header className="quiz-header"><div><p className="eyebrow">{detail.quiz.title}</p><h1>Question {ordinal + 1} of {detail.questions.length}</h1></div><button className="quiz-secondary" type="button" onClick={() => void openQuiz(detail.quiz.id)}>Save and leave</button></header>
      <div className="quiz-progress"><span style={{ width: `${((answeredCount + (feedback ? 0 : 0)) / detail.questions.length) * 100}%` }} /></div>
      <article className="quiz-question-card">
        <h2>{currentQuestion.prompt}</h2>
        <div className="quiz-options">{currentQuestion.options.map(option => {
          const isSelected = selectedOption === option.id;
          const isCorrect = feedback?.correctOptionId === option.id;
          const isWrong = Boolean(feedback && isSelected && !feedback.correct);
          return <button type="button" key={option.id} disabled={Boolean(feedback) || submittingAnswer} className={`${isSelected ? "selected" : ""}${isCorrect ? " correct" : ""}${isWrong ? " wrong" : ""}`} onClick={() => void submit(option.id)}><span>{String.fromCharCode(65 + option.ordinal)}</span>{option.text}{isCorrect && <CircleCheck size={20} />}</button>;
        })}</div>
        {feedback ? <div className={`quiz-feedback ${feedback.correct ? "correct" : "wrong"}`}><h3>{feedback.correct ? "Correct" : "Not quite"}</h3><p>{feedback.explanation}</p><CitationChip citation={feedback.citation} onOpen={onOpenClip} /><button className="new" type="button" onClick={() => void nextQuestion()}>{attempt.status === "completed" ? "View results" : "Next question"}</button></div> : submittingAnswer ? <p className="quiz-answering"><LoaderCircle className="spin" size={16} /> Checking your answer…</p> : null}
        {error && <p className="start-error">{error}</p>}
      </article>
    </section>;
  }

  if (page === "review" && detail && attempt) return (
    <section className="quiz-workspace">
      <header className="quiz-header"><div><p className="eyebrow">RESULTS</p><h1>{detail.quiz.title}</h1><p>{attempt.completedAt ? date(attempt.completedAt) : "In progress"}</p></div><button className="quiz-secondary" type="button" onClick={() => void openQuiz(detail.quiz.id)}>Back to quiz</button></header>
      <div className="quiz-score"><strong>{attempt.score ?? attempt.answers.filter(answer => answer.correct).length}/{attempt.total}</strong><span>{Math.round(((attempt.score ?? 0) / attempt.total) * 100)}% correct</span></div>
      <div className="quiz-result-list">{detail.questions.map((question, index) => {
        const answer = attempt.answers.find(item => item.questionId === question.id); if (!answer) return null;
        const selected = question.options.find(option => option.id === answer.selectedOptionId)?.text;
        const correct = question.options.find(option => option.id === answer.correctOptionId)?.text;
        return <article key={question.id} className="quiz-result"><h3><span>{index + 1}</span>{question.prompt}</h3><p className={answer.correct ? "result-correct" : "result-wrong"}>{answer.correct ? "Correct" : `Your answer: ${selected}`}</p>{!answer.correct && <p><strong>Correct answer:</strong> {correct}</p>}<p>{answer.explanation}</p><CitationChip citation={answer.citation} onOpen={onOpenClip} /></article>;
      })}</div>
      {attempt.status === "completed" && <button className="new" type="button" onClick={() => void begin()}>Take again</button>}
    </section>
  );

  if (page === "detail" && detail) return (
    <section className="quiz-workspace">
      <header className="quiz-header"><div><p className="eyebrow">{detail.quiz.topic}</p><h1>{detail.quiz.title}</h1><p>{detail.quiz.learningGoal}</p></div><button className="quiz-secondary" type="button" onClick={() => setPage("library")}>All quizzes</button></header>
      <div className="quiz-detail-grid"><article className="quiz-overview"><h2>{detail.quiz.questionCount} questions</h2><p>Each answer includes immediate teaching feedback and a clip from your instructionals.</p><button className="new" type="button" onClick={() => void begin()}>{detail.quiz.inProgressAttemptId ? "Resume quiz" : attempts.some(item => item.status === "completed") ? "Take again" : "Start quiz"}</button></article><section><p className="eyebrow">ATTEMPT HISTORY</p>{attempts.length ? <div className="quiz-attempts">{attempts.map(item => <button type="button" key={item.id} onClick={() => item.status === "in_progress" ? void begin() : review(item)}><span>{item.status === "completed" ? `${item.score}/${item.total}` : `${item.answers.length}/${item.total} answered`}</span><small>{item.status === "completed" ? date(item.completedAt!) : "Ready to resume"}</small></button>)}</div> : <p className="quiz-muted">No attempts yet.</p>}</section></div>
    </section>
  );

  return (
    <section className="quiz-workspace">
      <header className="quiz-header"><div><p className="eyebrow">QUIZZES</p><h1>Practice what your instructionals teach</h1><p>Create focused, evidence-backed quizzes and track each attempt.</p></div><button className="new" type="button" disabled={Boolean(blocker)} onClick={() => { setTopic(""); setLearningGoal(""); setQuestionCount(10); setError(""); setSuggestions([]); setWizardStep(1); setPage("create"); }}><Plus /> Create quiz</button></header>
      {blocker && <QuizBlocker blocker={blocker} />}
      {quizzes.length ? <div className="quiz-library">{quizzes.map(quiz => <button type="button" key={quiz.id} className="quiz-card" onClick={() => void openQuiz(quiz.id)}><div><p className="eyebrow">{quiz.topic}</p><h2>{quiz.title}</h2><p>{quiz.learningGoal}</p></div><footer><span>{quiz.questionCount} questions · {quiz.attemptCount ? `${quiz.attemptCount} ${quiz.attemptCount === 1 ? "attempt" : "attempts"} · Best ${quiz.bestScore}/${quiz.questionCount}` : "Not started"}</span>{quiz.inProgressAttemptId ? <strong>Resume</strong> : quiz.latestScore !== null ? <strong>Latest {quiz.latestScore}/{quiz.questionCount}</strong> : <strong>Start</strong>}</footer></button>)}</div> : <div className="quiz-empty"><CircleHelp size={44} /><h2>No quizzes yet</h2><p>Choose a narrow BJJ learning goal and the quiz agent will check it against your ready instructionals.</p></div>}
    </section>
  );
}

function Videos({
  grouped,
  addInstructional,
  reload,
  importRequested,
  onImportRequestHandled,
  onTrySample,
  samplePending,
  sampleError,
  labels,
  labelFilter,
  onLabelFilterChange,
  onWatch,
}: {
  grouped: Array<Instructional & { videos: Video[] }>;
  addInstructional: (title: string) => Promise<Instructional>;
  reload: () => Promise<void>;
  // Set by the first-run checklist: open the import picker as soon as this
  // page shows, then clear it so returning to the page doesn't reopen it.
  importRequested: boolean;
  onImportRequestHandled: () => void;
  onTrySample: () => void;
  samplePending: boolean;
  sampleError: string;
  labels: LabelState;
  labelFilter: string[];
  onLabelFilterChange: (next: string[]) => void;
  /** Open an instructional in its watch tab. */
  onWatch: (instructionalId: string) => void;
}): ReactElement {
  const [dragging, setDragging] = useState(false);
  // The instructional whose labels are being edited.
  const [editingLabels, setEditingLabels] = useState<string | null>(null);
  const [fanaticsOpen, setFanaticsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<LibraryView>("all");
  // The technique area filter: a category id.
  const [area, setArea] = useState<string | null>(null);
  const [preferences, setPreferences] = useState(libraryPreferences);
  const { groupBy, sort, areaSort, layout } = preferences;
  const prefer = (change: Partial<typeof preferences>) =>
    setPreferences((current) => {
      const next = { ...current, ...change };
      window.localStorage.setItem(LIBRARY_PREFERENCES_KEY, JSON.stringify(next));
      return next;
    });
  const [expandedShelves, setExpandedShelves] = useState<Set<string>>(() => new Set());
  // How many cards fit in a row: collapsed shelves show exactly one.
  const [columns, setColumns] = useState(5);
  const mainRef = useRef<HTMLDivElement>(null);
  const [visibleInstructionals, setVisibleInstructionals] = useState(
    INSTRUCTIONAL_PAGE_SIZE,
  );
  const paginationSentinelRef = useRef<HTMLDivElement>(null);
  const [logs, setLogs] = useState<ProcessingLogEntry[]>([]);
  const [nameDialog, setNameDialog] = useState<{
    title: string;
    paths: string[];
    coverPaths: string[];
    coverPath: string | null;
  } | null>(null);
  const [pendingLooseMedia, setPendingLooseMedia] =
    useState<typeof nameDialog>(null);
  const [folderDialog, setFolderDialog] = useState<Array<
    FolderImportPreview & { selected: boolean }
  > | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pausedImports, setPausedImports] = useState<FolderImportJob[]>([]);
  useEffect(() => {
    let disposed = false;
    const changes = new Map<string, FolderImportJob>();
    const unsubscribe = window.rolla.library.onImport((job) => {
      changes.set(job.id, job);
      setPausedImports((current) => {
        const matches = current.some((item) => item.id === job.id);
        if (!matches && job.status !== "paused") return current;
        const others = current.filter((item) => item.id !== job.id);
        return job.status === "paused" ? [...others, job] : others;
      });
    });
    void window.rolla.library.imports().then((initial) => {
      if (disposed) return;
      const jobs = new Map(initial.map((job) => [job.id, job]));
      for (const [id, job] of changes) jobs.set(id, job);
      setPausedImports([...jobs.values()].filter((job) => job.status === "paused"));
    }).catch((error) => { if (!disposed) setImportError(String(error)); });
    return () => { disposed = true; unsubscribe(); };
  }, []);
  // The processing log, refreshed as videos move through processing.
  useEffect(() => {
    let disposed = false;
    let refreshTimer: number | undefined;
    let refreshRunning = false;
    let refreshQueued = false;
    const scheduleRefresh = () => {
      refreshQueued = true;
      if (refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        refreshQueued = false;
        void refresh();
      }, 200);
    };
    const refresh = async () => {
      if (refreshRunning) {
        refreshQueued = true;
        return;
      }
      refreshRunning = true;
      try {
        const nextLogs = await window.rolla.library.logs();
        if (!disposed) setLogs((current) => reuseShallowEqualArray(current, nextLogs));
      } catch (error) {
        if (!disposed) setImportError(String(error));
      } finally {
        refreshRunning = false;
        if (refreshQueued && !disposed) scheduleRefresh();
      }
    };
    void refresh();
    const progress = window.rolla.library.onProgress(scheduleRefresh);
    const events = window.rolla.library.onJobEvent(scheduleRefresh);
    return () => {
      disposed = true;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      progress();
      events();
    };
  }, []);
  const phaseByInstructional = useMemo(() => {
    const phases = new Map<string, LibraryPhase>();
    for (const item of grouped)
      phases.set(item.id, instructionalPhase(item.videos));
    return phases;
  }, [grouped]);
  const statusCounts = useMemo(() => {
    const counts = { processing: 0, ready: 0, attention: 0, empty: 0 };
    for (const itemPhase of phaseByInstructional.values())
      counts[itemPhase] += 1;
    return counts;
  }, [phaseByInstructional]);
  // What ordering and grouping read of each instructional.
  const entryById = useMemo(() => {
    const entries = new Map<string, LibraryEntry>();
    for (const item of grouped)
      entries.set(item.id, {
        id: item.id,
        title: displayTitle(item.title).title,
        createdAt: item.createdAt,
        runtimeMs: item.videos.reduce((total, video) => total + (video.durationMs ?? 0), 0),
        labels: (labels.applied.get(item.id) ?? []).flatMap((assignment) => {
          const label = labels.byId.get(assignment.labelId);
          return label ? [{ id: label.id, kind: label.kind, name: label.name, category: label.category, score: assignment.score }] : [];
        }),
      });
    return entries;
  }, [grouped, labels.applied, labels.byId]);
  const itemById = useMemo(() => new Map(grouped.map((item) => [item.id, item])), [grouped]);
  // View and search, before labels: the rail counts within these.
  const searchedGrouped = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return grouped.filter(
      (item) =>
        (view === "all" || view === "recent" || phaseByInstructional.get(item.id) === view) &&
        (!term ||
          item.title.toLocaleLowerCase().includes(term) ||
          item.videos.some((video) =>
            `${video.title} ${video.sourcePath}`
              .toLocaleLowerCase()
              .includes(term),
          ) ||
          (labels.applied.get(item.id) ?? []).some((assignment) =>
            labels.byId.get(assignment.labelId)?.name.toLocaleLowerCase().includes(term),
          )),
    );
  }, [grouped, view, phaseByInstructional, query, labels.applied, labels.byId]);
  const passesLabels = useLabelFilter(labels, labelFilter);
  const filteredGrouped = useMemo(
    () =>
      searchedGrouped.filter(
        (item) =>
          passesLabels(item.id) &&
          (!area || (entryById.get(item.id)?.labels ?? []).some((label) => label.kind === "technique" && label.category === area)),
      ),
    [searchedGrouped, passesLabels, area, entryById],
  );
  const searchedIds = useMemo(() => searchedGrouped.map((item) => item.id), [searchedGrouped]);
  const toggleLabelFilter = (labelId: string) =>
    onLabelFilterChange(labelFilter.includes(labelId) ? labelFilter.filter((id) => id !== labelId) : [...labelFilter, labelId]);
  // "Recently added" is the whole list, newest first, whatever the saved order and grouping.
  const byArea = groupBy === "area" && view !== "recent";
  const activeSort: LibraryAreaSort = view === "recent" ? "recent" : byArea ? areaSort : sort;
  const sortedEntries = useMemo(
    () => sortEntries(filteredGrouped.flatMap((item) => entryById.get(item.id) ?? []), activeSort),
    [filteredGrouped, entryById, activeSort],
  );
  const shelves = useMemo(
    () => (view === "all" && !query.trim() ? buildShelves(sortedEntries, groupBy, labels.library?.categories ?? [], activeSort === "relevance") : []),
    [view, query, sortedEntries, groupBy, labels.library, activeSort],
  );
  // One shelf is no grouping: list it whole.
  const shelved = shelves.length > 1;
  const newest = useMemo(
    () => (shelved && !labelFilter.length && !area && activeSort !== "recent" ? sortEntries(sortedEntries, "recent") : []),
    [shelved, labelFilter, area, activeSort, sortedEntries],
  );
  const shelfLimit = layout === "list" ? LIST_SHELF_ROWS : columns;
  const displayedEntries = useMemo(
    () => (shelved ? [] : sortedEntries.slice(0, visibleInstructionals)),
    [shelved, sortedEntries, visibleInstructionals],
  );
  useEffect(() => {
    setVisibleInstructionals(INSTRUCTIONAL_PAGE_SIZE);
  }, [view, query, labelFilter, area, activeSort, groupBy]);
  useEffect(() => {
    setExpandedShelves(new Set());
  }, [groupBy]);
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const measure = () => {
      const style = getComputedStyle(main);
      const width = main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setColumns(Math.max(1, Math.floor((width + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const sentinel = paginationSentinelRef.current;
    if (!sentinel || displayedEntries.length >= sortedEntries.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleInstructionals((count) =>
          Math.min(count + INSTRUCTIONAL_PAGE_SIZE, sortedEntries.length),
        );
      },
      { rootMargin: "320px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [displayedEntries.length, sortedEntries.length]);
  const importPaths = async (paths: string[]) => {
    setImportError(null);
    setImporting("Reviewing selected media…");
    try {
      if (!paths.length) return;
      const folders = await window.rolla.library.previewFolders(paths);
      const media = await window.rolla.library.inspectFiles(paths);
      const looseMedia = media.videoPaths.length
        ? {
            title:
              media.videoPaths[0]
                .split("/")
                .pop()
                ?.replace(/\.[^.]+$/, "") || "New instructional",
            paths: media.videoPaths,
            coverPaths: media.imagePaths,
            coverPath: media.coverPath,
          }
        : null;
      if (folders.length) {
        setPendingLooseMedia(looseMedia);
        setFolderDialog(
          folders.map((folder) => ({ ...folder, selected: true })),
        );
        return;
      }
      if (!looseMedia)
        throw new Error(
          "No decodable video files were found in the selected items.",
        );
      setNameDialog(looseMedia);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(null);
    }
  };
  const chooseImportItems = async () => {
    const paths = await window.rolla.library.chooseImportItems();
    if (paths.length) await importPaths(paths);
  };
  useEffect(() => {
    if (!importRequested) return;
    onImportRequestHandled();
    void chooseImportItems();
  }, [importRequested]);
  const confirmFolders = async () => {
    if (!folderDialog) return;
    const selected = folderDialog
      .filter((folder) => folder.selected && folder.title.trim())
      .map((folder) => ({ folder: folder.folder, title: folder.title.trim() }));
    if (!selected.length) return;
    setImportError(null);
    setImporting("Adding instructional videos…");
    try {
      await window.rolla.library.queueFolders(selected);
      setFolderDialog(null);
      if (pendingLooseMedia) setNameDialog(pendingLooseMedia);
      setPendingLooseMedia(null);
      await reload();
      setLogs(await window.rolla.library.logs());
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(null);
    }
  };
  const confirmName = async () => {
    if (!nameDialog?.title.trim()) return;
    setImportError(null);
    setImporting("Adding instructional videos…");
    try {
      const instructional = nameDialog.coverPath
        ? await window.rolla.library.createInstructional(
            nameDialog.title.trim(),
            nameDialog.coverPath,
          )
        : await addInstructional(nameDialog.title.trim());
      if (nameDialog.paths.length)
        await window.rolla.library.importFiles(
          instructional.id,
          nameDialog.paths,
        );
      setNameDialog(null);
      await reload();
      setLogs(await window.rolla.library.logs());
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(null);
    }
  };
  return (
    <section
      className={`videos-page${dragging ? " dragging" : ""}`}
      onDragOver={(event) => {
        // Files from outside the app; the rail's own drags are not an import.
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(false);
        void importPaths(
          Array.from(event.dataTransfer.files)
            .map((file) => window.rolla.files.path(file))
            .filter(Boolean),
        );
      }}
    >
      {grouped.length > 0 && (
        <LibraryRail
          labels={labels}
          scope={searchedIds}
          total={grouped.length}
          statusCounts={statusCounts}
          view={view}
          onView={setView}
          selected={labelFilter}
          onToggleLabel={toggleLabelFilter}
          area={area}
          onArea={setArea}
          onReset={() => {
            setView("all");
            setArea(null);
            onLabelFilterChange([]);
          }}
        />
      )}
      <div className="library-main" ref={mainRef} style={{ "--library-columns": columns } as CSSProperties}>
      <div className="library-head">
        <div>
          <h1>Instructionals</h1>
          {grouped.length > 0 && <LibrarySummary grouped={grouped} />}
        </div>
        <button
          className="import-media"
          onClick={() => setFanaticsOpen(true)}
          title="Add instructionals you bought on BJJ Fanatics"
        >
          <ShoppingBag size={17} /> BJJ Fanatics
        </button>
        <button
          className="import-media primary"
          onClick={() => void chooseImportItems()}
          disabled={Boolean(importing)}
        >
          {importing ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <Upload size={17} />
          )}{" "}
          Add instructional
        </button>
      </div>
      {fanaticsOpen && (
        <FanaticsPanel
          onClose={() => setFanaticsOpen(false)}
          onLibraryChanged={() => void reload()}
        />
      )}
      {grouped.length > 0 && (
        <div className="library-list-controls">
          <label className="instructional-search">
            <Search size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search titles, instructors and techniques"
              aria-label="Search instructionals"
            />
          </label>
          {filteredGrouped.length !== grouped.length && (
            <span className="library-count" aria-live="polite">
              {filteredGrouped.length} of {grouped.length}
            </span>
          )}
          <div className="library-view-controls">
          <label className="library-pick">
            <span>Group</span>
            <select
              value={view === "recent" ? "none" : groupBy}
              disabled={view === "recent"}
              onChange={(event) => prefer({ groupBy: event.target.value as LibraryGroupBy })}
            >
              {LIBRARY_GROUPS.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <ChevronDown size={14} />
          </label>
          <label className="library-pick">
            <span>Sort</span>
            <select
              value={activeSort}
              disabled={view === "recent"}
              onChange={(event) =>
                prefer(byArea ? { areaSort: event.target.value as LibraryAreaSort } : { sort: event.target.value as LibrarySort })
              }
            >
              {(byArea ? LIBRARY_AREA_SORTS : LIBRARY_SORTS).map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <ChevronDown size={14} />
          </label>
          <div className="library-layout" role="group" aria-label="Layout">
            <button type="button" className={layout === "grid" ? "selected" : ""} aria-pressed={layout === "grid"} aria-label="Grid" title="Grid" onClick={() => prefer({ layout: "grid" })}>
              <LayoutGrid size={16} />
            </button>
            <button type="button" className={layout === "list" ? "selected" : ""} aria-pressed={layout === "list"} aria-label="List" title="List" onClick={() => prefer({ layout: "list" })}>
              <List size={16} />
            </button>
          </div>
          </div>
        </div>
      )}
      <SelectedLabels state={labels} selected={labelFilter} onChange={onLabelFilterChange} />
      {importError && (
        <p className="import-error" role="alert">
          {importError}
        </p>
      )}
      {pausedImports.length > 0 && (
        <div className="import-error" role="status">
          {pausedImports.map((job) => (
            <p key={job.id}><strong>{job.title}</strong> — {job.error || "Import paused."}</p>
          ))}
          <button type="button" onClick={() => void window.rolla.library.resumeImports().catch((error) => setImportError(String(error)))}>
            Retry paused imports
          </button>
        </div>
      )}
      {!grouped.length && (
        <div className="drop-empty">
          <Upload size={42} />
          <h2>Add your first instructional</h2>
          <p>Add videos or folders, or drop them anywhere on this page.</p>
          <div className="drop-empty-actions">
            <button
              className="new"
              type="button"
              onClick={() => void chooseImportItems()}
              disabled={Boolean(importing)}
            >
              <Upload size={17} /> Add instructional
            </button>
            <button
              type="button"
              className="setup-secondary"
              onClick={() => setFanaticsOpen(true)}
            >
              <ShoppingBag size={17} /> Add from BJJ Fanatics
            </button>
            <SampleButton pending={samplePending} onClick={onTrySample} />
          </div>
          {sampleError && (
            <p className="setup-error" role="alert">
              {sampleError}
            </p>
          )}
        </div>
      )}
      {grouped.length > 0 && !filteredGrouped.length && (
        <div className="drop-empty search-empty">
          <Search size={42} />
          <h2>No matching instructionals</h2>
          <p>Try another search, or fewer filters.</p>
        </div>
      )}
      {editingLabels && (() => {
        const item = grouped.find((entry) => entry.id === editingLabels);
        return item ? <LabelEditor instructionalId={item.id} title={item.title} state={labels} onClose={() => setEditingLabels(null)} /> : null;
      })()}
      {(() => {
        const card = (id: string, subline: "instructor" | "techniques") => {
          const item = itemById.get(id);
          if (!item) return null;
          return (
            <InstructionalCard
              key={id}
              item={item}
              layout={layout}
              subline={subline}
              onWatch={() => onWatch(id)}
              onChanged={() => void reload()}
              labels={labels}
              onEditLabels={() => setEditingLabels(id)}
              onAdd={() =>
                void window.rolla.library.addVideos(id).then(reload)
              }
              onDelete={() =>
                void window.rolla.library
                  .deleteInstructional(id)
                  .then((deleted) => {
                    if (deleted) void reload();
                  })
              }
            />
          );
        };
        const listClass = layout === "list" ? "instructional-list" : "instructional-grid";
        // Filtered to one instructor, every card would repeat the name.
        const oneInstructor = labelFilter.filter((id) => labels.byId.get(id)?.kind === "instructor").length === 1;
        if (!shelved)
          return (
            <div className={`${listClass} library-flat`}>
              {displayedEntries.map((entry) => card(entry.id, oneInstructor ? "techniques" : "instructor"))}
            </div>
          );
        return (
          <>
            {newest.length > shelfLimit && (
              <section className="library-shelf" aria-label="Recently added">
                <div className="library-shelf-head">
                  <h2>Recently added</h2>
                  <button type="button" onClick={() => setView("recent")}>
                    Show all <ChevronRight size={15} />
                  </button>
                </div>
                <div className={listClass}>
                  {newest.slice(0, shelfLimit).map((entry) => card(entry.id, "instructor"))}
                </div>
              </section>
            )}
            {shelves.map((shelf) => {
              const open = expandedShelves.has(shelf.id);
              const runtime = shelf.items.reduce((total, id) => total + (entryById.get(id)?.runtimeMs ?? 0), 0);
              return (
                <section className="library-shelf" key={shelf.id} aria-label={shelf.name}>
                  <div className="library-shelf-head">
                    <h2>{shelf.name}</h2>
                    <span>
                      {shelf.items.length} instructional{shelf.items.length === 1 ? "" : "s"}
                      {runtime >= 3_600_000 ? ` · ${Math.round(runtime / 3_600_000)}h` : ""}
                    </span>
                    {shelf.items.length > shelfLimit && (
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() =>
                          setExpandedShelves((current) => {
                            const next = new Set(current);
                            if (open) next.delete(shelf.id);
                            else next.add(shelf.id);
                            return next;
                          })
                        }
                      >
                        {open ? "Show fewer" : `Show all ${shelf.items.length}`}
                        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </button>
                    )}
                  </div>
                  <div className={listClass}>
                    {(open ? shelf.items : shelf.items.slice(0, shelfLimit)).map((id) =>
                      card(id, groupBy === "instructor" && shelf.id !== "other" ? "techniques" : "instructor"),
                    )}
                  </div>
                </section>
              );
            })}
          </>
        );
      })()}
      {!shelved && displayedEntries.length < sortedEntries.length && (
        <div
          ref={paginationSentinelRef}
          className="instructional-pagination"
          aria-live="polite"
        >
          Showing {displayedEntries.length} of {sortedEntries.length}
        </div>
      )}
      {view === "processing" && logs.length > 0 && (
        <details className="processing-log">
          <summary>Processing activity</summary>
          {logs.slice(0, 8).map((entry, index) => (
            <div key={`${entry.at}-${index}`}>
              <time>{entry.at}</time>
              {entry.message}
            </div>
          ))}
        </details>
      )}
      {nameDialog && (
        <div className="modal-backdrop">
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault();
              void confirmName();
            }}
          >
            <button
              type="button"
              className="close"
              onClick={() => setNameDialog(null)}
            >
              ×
            </button>
            <Upload />
            <h2>Name instructional</h2>
            <p>
              {nameDialog.paths.length
                ? `${nameDialog.paths.length} dropped videos will be added to this instructional.`
                : "Create an empty instructional, then add videos."}
            </p>
            <input
              autoFocus
              value={nameDialog.title}
              onChange={(event) =>
                setNameDialog(
                  (current) =>
                    current && { ...current, title: event.target.value },
                )
              }
              placeholder="e.g. Guard Passing Fundamentals"
            />
            {nameDialog.coverPaths.length > 1 && (
              <label className="cover-picker">
                Choose the instructional cover image
                <select
                  value={nameDialog.coverPath ?? ""}
                  onChange={(event) =>
                    setNameDialog(
                      (current) =>
                        current && {
                          ...current,
                          coverPath: event.target.value || null,
                        },
                    )
                  }
                >
                  <option value="">No cover image</option>
                  {nameDialog.coverPaths.map((path) => (
                    <option key={path} value={path}>
                      {path.split("/").pop()}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="submit" className="new">
              {importing ? "Adding…" : "Create instructional"}
            </button>
          </form>
        </div>
      )}
      {folderDialog && (
        <div className="modal-backdrop" role="presentation">
          <form
            className="modal folder-import-modal"
            onSubmit={(event) => {
              event.preventDefault();
              void confirmFolders();
            }}
          >
            <button
              type="button"
              className="close"
              onClick={() => {
                setFolderDialog(null);
                setPendingLooseMedia(null);
              }}
            >
              ×
            </button>
            <Upload />
            <h2>Import folders as instructionals</h2>
            <p>
              Review the detected folders before adding them. They will scan and
              validate safely in the background.
            </p>
            <div className="folder-import-list">
              {folderDialog.map((folder, index) => (
                <label
                  className={
                    folder.selected
                      ? "folder-import-row"
                      : "folder-import-row unchecked"
                  }
                  key={folder.folder}
                >
                  <input
                    type="checkbox"
                    checked={folder.selected}
                    onChange={(event) =>
                      setFolderDialog(
                        (current) =>
                          current?.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, selected: event.target.checked }
                              : item,
                          ) ?? null,
                      )
                    }
                    aria-label={`Import ${folder.title}`}
                  />
                  {folder.coverPath ? (
                    <img src={mediaUrl(folder.coverPath)} alt="" />
                  ) : (
                    <div className="folder-cover-placeholder">
                      <Film />
                    </div>
                  )}
                  <span className="folder-import-details">
                    <input
                      value={folder.title}
                      onChange={(event) =>
                        setFolderDialog(
                          (current) =>
                            current?.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, title: event.target.value }
                                : item,
                            ) ?? null,
                        )
                      }
                      aria-label="Instructional name"
                    />
                    <small>
                      {folder.videoCount === null
                        ? "Video count will be checked in the background"
                        : `${folder.videoCount} validated ${folder.videoCount === 1 ? "video" : "videos"}`}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            <div className="folder-import-actions">
              <button
                type="button"
                onClick={() => {
                  setFolderDialog(null);
                  setPendingLooseMedia(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="new"
                disabled={
                  Boolean(importing) ||
                  !folderDialog.some(
                    (folder) => folder.selected && folder.title.trim(),
                  )
                }
              >
                {importing
                  ? "Queueing…"
                  : `Add selected (${folderDialog.filter((folder) => folder.selected && folder.title.trim()).length})`}
              </button>
            </div>
          </form>
        </div>
      )}
      </div>
    </section>
  );
}

/** The library in one line, under the page title. */
function LibrarySummary({ grouped }: { grouped: Array<Instructional & { videos: Video[] }> }): ReactElement {
  const videos = grouped.flatMap((item) => item.videos);
  const ready = videos.filter((video) => video.stage === "ready").length;
  const runtime = videos.reduce((total, video) => total + (video.durationMs ?? 0), 0);
  const parts = [
    `${grouped.length.toLocaleString()} instructional${grouped.length === 1 ? "" : "s"}`,
    `${videos.length.toLocaleString()} video${videos.length === 1 ? "" : "s"}`,
    runtime >= 3_600_000 ? `${Math.round(runtime / 3_600_000).toLocaleString()} hours` : runtime ? runtimeLabel(runtime) : null,
    !videos.length ? null : ready === videos.length ? "all ready to analyse" : `${ready.toLocaleString()} of ${videos.length.toLocaleString()} ready to analyse`,
  ].filter(Boolean);
  return <p className="library-summary">{parts.join(" · ")}</p>;
}
const chipStage: Partial<Record<Video["stage"], string>> = {
  queued: "Queued",
  waiting_for_source: "Downloading",
  inspecting: "Inspecting",
  extracting_subtitles: "Reading subtitles",
  extracting_audio: "Preparing audio",
  transcribing: "Transcribing",
  indexing: "Indexing",
};
function InstructionalCard({
  item,
  onWatch,
  onAdd,
  onDelete,
  onChanged,
  labels,
  onEditLabels,
  layout,
  subline,
}: {
  item: Instructional & { videos: Video[] };
  onWatch: () => void;
  onAdd: () => void;
  onDelete: () => void;
  onChanged: () => void;
  labels: LabelState;
  onEditLabels: () => void;
  layout: LibraryLayout;
  /** The card's second line. A shelf that already names the instructor shows techniques instead. */
  subline: "instructor" | "techniques";
}): ReactElement {
  // A cover whose file can't be loaded falls back to the placeholder.
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const [landscape, setLandscape] = useState(false);
  const [coverVersion, setCoverVersion] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const cover =
    item.coverThumbnailPath && item.coverThumbnailPath !== failedCover
      ? item.coverThumbnailPath
      : null;
  const labelAssignments = labels.applied.get(item.id) ?? [];
  const parsed = useMemo(() => displayTitle(item.title), [item.title]);
  const title = parsed.title;
  // The title names the instructor most often; otherwise an instructor label does.
  const instructor = parsed.instructor ?? (labelAssignments
    .map((assignment) => labels.byId.get(assignment.labelId))
    .filter((label) => label?.kind === "instructor")
    .map((label) => label!.name)
    .join(" & ") || null);
  const count = item.videos.length;
  const ready = item.videos.filter((video) => video.stage === "ready").length;
  const processingVideos = item.videos.filter(
    (video) =>
      !["ready", "warning", "failed", "cancelled"].includes(video.stage),
  );
  // Videos whose processing failed, ended with a warning, or was cancelled: the ones retry runs again.
  const problemVideos = item.videos.filter((video) =>
    ["warning", "failed", "cancelled"].includes(video.stage),
  );
  const problem = problemVideos.length;
  const missing = item.videos.filter(
    (video) => video.availability !== "available",
  ).length;
  const transcribed = item.videos.some((video) => video.transcriptOrigin);
  const duration = item.videos.reduce(
    (total, video) => total + (video.durationMs ?? 0),
    0,
  );
  const progress = count
    ? item.videos.reduce(
        (total, video) =>
          total + (video.stage === "ready" ? 100 : video.progress),
        0,
      ) / count
    : 0;
  // One chip at most: what needs you first, then work in progress, then offline files.
  const chip = problem
    ? { kind: "attention", icon: <AlertTriangle aria-hidden="true" />, label: `${problem} need${problem === 1 ? "s" : ""} attention` }
    : processingVideos.length
      ? { kind: "processing", icon: <LoaderCircle aria-hidden="true" />, label: `${chipStage[processingVideos.find((video) => video.stage !== "queued")?.stage ?? "queued"] ?? "Processing"} ${ready}/${count}` }
      : missing
        ? { kind: "offline", icon: <CloudOff aria-hidden="true" />, label: `${missing} file${missing === 1 ? "" : "s"} offline` }
        : null;
  // Labels come strongest first: the two techniques the instructional is most about.
  const techniques = labelAssignments
    .map((assignment) => labels.byId.get(assignment.labelId))
    .filter((label) => label?.kind === "technique")
    .slice(0, 2)
    .map((label) => label!.name)
    .join(" · ");
  const row = layout === "list";
  const sub = row ? instructor : subline === "techniques" ? techniques || instructor : instructor || techniques;
  const chipNode = chip && (
    <span className={`instructional-chip ${chip.kind}`}>
      {chip.icon}
      {chip.label}
    </span>
  );
  const meta = [
    `${count} video${count === 1 ? "" : "s"}`,
    duration ? runtimeLabel(duration) : null,
  ].filter(Boolean).join(" · ");

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  const menuAction = (action: () => void) => () => { setMenuOpen(false); action(); };
  const changeCover = () =>
    void window.rolla.library.setCover(item.id).then((changed) => {
      if (!changed) return;
      setFailedCover(null);
      setCoverVersion(Date.now());
      onChanged();
    });
  return (
    <section className={`instructional${row ? " row" : ""}${menuOpen ? " menu-open" : ""}`} aria-label={item.title}>
      {count ? (
        <div className={`instructional-cover-frame${landscape ? " landscape" : ""}`} onClick={onWatch} title={`Watch ${item.title}`}>
          {cover ? (
            <img
              className="instructional-cover"
              src={`${mediaUrl(cover)}${coverVersion ? `?v=${coverVersion}` : ""}`}
              alt=""
              loading="lazy"
              decoding="async"
              onLoad={(event) => setLandscape(event.currentTarget.naturalWidth > event.currentTarget.naturalHeight)}
              onError={() => setFailedCover(cover)}
            />
          ) : (
            <div className="instructional-cover placeholder" role="img" aria-label={`No cover image for ${item.title}`}>
              <strong>{title}</strong>
              <span><ImageOff aria-hidden="true" /> No cover image</span>
            </div>
          )}
          {!row && chipNode}
          {processingVideos.length > 0 && (
            <div className="instructional-progress" role="progressbar" aria-label={`Processing progress for ${item.title}`} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${progress}%` }} />
            </div>
          )}
          {/* Clicking anywhere on the cover plays it; this only says so. */}
          <div className="instructional-hover" aria-hidden="true">
            <span className="instructional-play"><Play /></span>
          </div>
        </div>
      ) : (
        <div className="instructional-cover-frame empty">
          <p>No videos yet</p>
          <button className="primary" onClick={onAdd}>
            <Upload size={15} /> Add videos
          </button>
        </div>
      )}
      <div className="instructional-menu" ref={menuRef}>
        <button
          className="instructional-menu-button"
          aria-label={`More actions for ${item.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((value) => !value)}
        >
          <MoreHorizontal size={17} />
        </button>
        {menuOpen && (
          <div className="instructional-menu-list" role="menu">
            <button role="menuitem" onClick={menuAction(onAdd)}>
              <Upload size={15} /> Add videos
            </button>
            <button role="menuitem" onClick={menuAction(changeCover)}>
              <ImagePlus size={15} /> Change cover
            </button>
            <button role="menuitem" onClick={menuAction(onEditLabels)}>
              <Tag size={15} /> Edit labels
            </button>
            {problem > 0 && (
              <button
                role="menuitem"
                title="Process these videos again from the start"
                onClick={menuAction(() => void Promise.all(problemVideos.map((video) => window.rolla.library.retry(video.id))).then(onChanged))}
              >
                <RefreshCw size={15} /> Retry {problem} failed video{problem === 1 ? "" : "s"}
              </button>
            )}
            {transcribed && (
              <button
                role="menuitem"
                title="Transcribe this instructional's local Whisper videos again with the current BJJ terminology prompt; embedded subtitles are reindexed"
                onClick={menuAction(() => void window.rolla.library.refreshTerminology(item.id).then(onChanged))}
              >
                <Languages size={15} /> Refresh transcripts
              </button>
            )}
            <hr />
            <button role="menuitem" className="danger" onClick={menuAction(onDelete)}>
              <Trash2 size={15} /> Delete instructional
            </button>
          </div>
        )}
      </div>
      <button className="instructional-name" title={item.title} onClick={count ? onWatch : onAdd}>
        {title}
      </button>
      <p className="instructional-sub" title={sub ?? undefined}>{sub}</p>
      {row && <p className="instructional-techniques" title={techniques}>{techniques}</p>}
      <p className="instructional-meta" title={meta}>{meta}</p>
      {row && (
        <div className="instructional-row-actions">
          {chipNode}
          {!count && (
            <button className="primary" onClick={onAdd}>
              <Upload size={14} /> Add videos
            </button>
          )}
        </div>
      )}
    </section>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
