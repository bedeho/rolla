import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import {
  Bot,
  CircleHelp,
  Film,
  GitBranch,
  KeyRound,
  Sparkles,
  LoaderCircle,
  ListChecks,
  MessageSquare,
  MonitorPlay,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import {
  ANALYSIS_MODELS,
  CLAUDE_ANALYSIS_MODELS,
  CLAUDE_CREDIT_MODEL,
  CREDIT_MODEL,
  DEFAULT_ANALYSIS_MODEL,
  DEFAULT_REASONING_EFFORT,
  isAnalysisModel,
  isClaudeAnalysisModel,
  type PickableModel,
} from "../../shared/models";
import type {
  ChatMessage,
  ChatSession,
  Citation,
  Instructional,
  Video,
  ReasoningEffort,
} from "../../shared/types";
import {
  apiAvailability,
  claudeAvailability,
  usableModel,
  type ApiAvailability,
  type ApiKeyFix,
  type ApiKeyStatus,
} from "../../shared/api-key";
import { InstructionalTabStrip, InstructionalWatch, type WatchRequest } from "./watch-view";
import { forgetClips, loadWatchTabs, saveWatchTabs } from "./watch-session";
import { closeTab, keepTabs, openTab, type TabState } from "../../shared/watch-tabs";
import { useLabels } from "./label-state";
import rollaMark from "../../../resources/brand/rolla-mark.svg";
import rollaWordmark from "../../../resources/brand/rolla-wordmark-bone.svg";
import { OwnKeyCard } from "./own-key-card";
import { CreditBadge, CreditPanel, LowCreditNotice, PlanCard } from "./ai-access";
import { RollaAccount } from "./rolla-account";
import { CommunityButtons } from "./community";
import { AppStatusPill } from "./app-status";
import { useFitTopbar } from "./topbar-fit";
import type { CreditStatus } from "../../shared/credit";
import { ipcErrorMessage, reuseShallowEqualArray } from "./ui-helpers";
import { SetupChecklist, type SetupState } from "./setup-checklist";
import { type ChatBlocker, Quizzes } from "./quizzes";
import { Message } from "./message";
import { Videos } from "./videos";
import { DiagramDrawer } from "./mermaid-diagram";
import { VideoPlayerOverlay } from "./video-players";
import { WatchOpenerContext, type WatchOpener } from "./watch-opener";
import { ErrorBoundary, ErrorNotice, LoadingRegion, Skeleton, SkeletonText, Toaster } from "./feedback-ui";
import { notifyError, useDelayedFlag, usePresence, useUnhandledRejectionToasts } from "./feedback";

const SESSION_LIST_MIN_WIDTH = 200;
const SESSION_LIST_MAX_WIDTH = 480;
const ANALYSIS_SPLASH_EXIT_MS = 300;
// How long a deleted analysis takes to fold out of the list before it is removed.
const SESSION_ROW_EXIT_MS = 180;

const clampSessionListWidth = (width: number) =>
  Math.min(SESSION_LIST_MAX_WIDTH, Math.max(SESSION_LIST_MIN_WIDTH, width));
const KEY_FIX_LABELS: Record<ApiKeyFix, string> = {
  "set-up-access": "Set up AI access",
  "replace-key": "Replace API key",
  "add-credit": "Add credit at OpenAI",
  "check-again": "Check again",
};

/** A page button's count, left out while there is nothing to count. */
function NavCount({ count }: { count: number }): ReactElement | null {
  // Keyed by the number, so each change replays the small pop instead of swapping digits in place.
  return count > 0 ? <span key={count} className="nav-count">{count.toLocaleString()}</span> : null;
}

export function App(): ReactElement {
  useUnhandledRejectionToasts();
  const [view, setView] = useState<"analyses" | "quizzes" | "videos">("analyses");
  const labels = useLabels();
  // Labels the library is filtered by; the Labels tab sets it to show one label's instructionals.
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  // The Get started page: shown in place of the current view, not as a tab of its own.
  const [setupOpen, setSetupOpen] = useState(false);
  // The Watch page, and the instructionals open on it as tabs. The one in front stays in front
  // while another page is shown, so coming back to Watch finds it as it was.
  // The instructionals open on the Watch page, kept from one session to the next.
  const [watchTabs, setWatchTabs] = useState<TabState>(loadWatchTabs);
  useEffect(() => saveWatchTabs(watchTabs), [watchTabs]);
  const [watching, setWatching] = useState(false);
  // A clip's whole video, asked for from a clip player, and the page it was asked from: the
  // Watch page offers to go back there, and that page is kept as it was in the meantime.
  const [watchRequest, setWatchRequest] = useState<{ instructionalId: string; request: WatchRequest } | null>(null);
  const [watchReturn, setWatchReturn] = useState<typeof view | null>(null);
  const leaveWatch = () => setWatching(false);
  const showWatch = () => { setSetupOpen(false); setWatching(true); };
  const openWatch = (id: string) => { setWatchTabs((current) => openTab(current, id)); showWatch(); };
  const closeWatch = (id: string) => {
    forgetClips(id);
    setWatchTabs((current) => closeTab(current, id));
    // Reopened later, the tab starts afresh instead of going back to the clip it was opened for.
    setWatchRequest((current) => (current?.instructionalId === id ? null : current));
  };
  const showView = (next: typeof view) => {
    setSetupOpen(false);
    leaveWatch();
    setWatchReturn(null);
    setView(next);
  };
  // How many quizzes there are, for the Quizzes button; the Quizzes page updates it as it loads them.
  const [quizCount, setQuizCount] = useState(0);
  // Only a count: if the lookup fails the button shows none, and the Quizzes page reports why.
  useEffect(() => {
    window.rolla.quizzes.list().then((list) => setQuizCount(list.length), (error) => console.warn("Couldn’t count quizzes", error));
  }, []);
  // How many labels the Labels tab lists at first: those in use, and every label of your own.
  const labelCount = useMemo(() => {
    const used = new Set([...labels.applied.values()].flat().map((item) => item.labelId));
    return (labels.library?.labels ?? []).filter((label) => used.has(label.id) || !label.builtin).length;
  }, [labels.library, labels.applied]);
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
  // What the main process knows about the saved OpenAI key; null until it has answered.
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus | null>(null);
  const [recheckingKey, setRecheckingKey] = useState(false);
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
  const loadAnthropicStatus = () =>
    window.rolla.settings.anthropicStatus().then(setAnthropicStatus, (error) =>
      notifyError("Couldn’t check your Anthropic key", error, { label: "Try again", onAction: () => void loadAnthropicStatus() }),
    );
  useEffect(() => {
    void loadAnthropicStatus();
    return window.rolla.settings.onAnthropicStatus(setAnthropicStatus);
  }, []);
  const hasAnthropicKey = anthropicStatus ? anthropicStatus.state !== "missing" : null;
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
  // Free Rolla credit runs on the model and effort the Rolla server sets, whatever the app sends, so
  // the composer offers a choice only where the user's own key pays.
  const openaiOnCredit = availability?.source === "credit";
  const claudeOnCredit = claude?.source === "credit";
  const modelPickable = availability?.source === "own-key" || claude?.source === "own-key";
  const effortPickable = isClaudeAnalysisModel(model)
    ? claude?.source === "own-key"
    : availability?.source === "own-key";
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
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [importRequested, setImportRequested] = useState(false);
  // The sample instructional: pending from the click until its first video shows up.
  const [sampleJobId, setSampleJobId] = useState<string | null>(null);
  const [samplePending, setSamplePending] = useState(false);
  const [sampleError, setSampleError] = useState("");
  // Without these two answers the app can't tell whether AI features work, so a failure says so
  // and offers another try instead of leaving the setup state unknown.
  const loadKeyStatus = () =>
    window.rolla.settings.keyStatus().then(setKeyStatus, (error) =>
      notifyError("Couldn’t check your OpenAI key", error, { label: "Try again", onAction: () => void loadKeyStatus() }),
    );
  const loadCreditStatus = () =>
    window.rolla.settings.creditStatus().then(setCreditStatus, (error) =>
      notifyError("Couldn’t check your Rolla credit", error, { label: "Try again", onAction: () => void loadCreditStatus() }),
    );
  useEffect(() => {
    void loadKeyStatus();
    return window.rolla.settings.onKeyStatus(setKeyStatus);
  }, []);
  useEffect(() => {
    void loadCreditStatus();
    return window.rolla.settings.onCreditStatus(setCreditStatus);
  }, []);
  const recheckKey = async () => {
    setRecheckingKey(true);
    try {
      if (availability?.source === "credit") await window.rolla.settings.refreshCredit();
      else await window.rolla.settings.refreshKey();
    } catch (error) {
      notifyError("Couldn’t check AI access", error);
    } finally {
      setRecheckingKey(false);
    }
  };
  // A check that failed for lack of a connection may pass once the Mac is back online.
  // Quiet on failure: the status events report the outcome, and the Mac may still be reconnecting.
  useEffect(() => {
    const onOnline = () => {
      window.rolla.settings.refreshKey().catch((error) => console.warn("Key check after reconnecting failed", error));
      window.rolla.settings.refreshCredit().catch((error) => console.warn("Credit check after reconnecting failed", error));
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);
  const [busy, setBusy] = useState(false);
  // The analysis list, and why it or the library could not be read; null while all is well.
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [libraryError, setLibraryError] = useState<unknown>(null);
  const [retryingLibrary, setRetryingLibrary] = useState(false);
  // The open analysis's messages: loading while they are read, or why they could not be.
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<unknown>(null);
  const [messagesAttempt, setMessagesAttempt] = useState(0);
  // Messages that were already there when the analysis opened; newer ones animate in.
  const historyIdsRef = useRef(new Set<string>());
  // An analysis being deleted, and then folding out of the list once it is gone.
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [removingSessionId, setRemovingSessionId] = useState<string | null>(null);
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
  // Reads the library and the analysis list. Throws, so callers that add something can report
  // the failure where it happened; the initial load and the retry button use loadOrReport.
  const load = async () => {
    const library = await window.rolla.library.list();
    setInstructionals(library.instructionals);
    setVideos(library.videos);
    setLibraryLoaded(true);
    setLibraryError(null);
    const all = await window.rolla.sessions.list();
    setSessions(all);
    setSessionsLoaded(true);
    sessionsLoadedRef.current = true;
    if (!active && all[0]) setActive(all[0].id);
  };
  const sessionsLoadedRef = useRef(false);
  // One full read at a time: the poll may ask for one while a slow first read is still going.
  const fullLoadRunningRef = useRef(false);
  const loadOrReport = async () => {
    if (fullLoadRunningRef.current) return;
    fullLoadRunningRef.current = true;
    try {
      await load();
    } catch (error) {
      setLibraryError(error);
    } finally {
      fullLoadRunningRef.current = false;
    }
  };
  const retryLibrary = async () => {
    setRetryingLibrary(true);
    await loadOrReport();
    setRetryingLibrary(false);
  };
  // The library poll runs every 1.2 s: one failure in a row is worth reporting, the next
  // hundred are not, and a later success clears the banner by itself.
  const pollFailingRef = useRef(false);
  // A slow read must not let the next ones pile up behind it, or answer after a newer one.
  const pollRunningRef = useRef(false);
  useEffect(() => {
    void loadOrReport();
    const timer = window.setInterval(() => {
      if (pollRunningRef.current) return;
      pollRunningRef.current = true;
      void window.rolla.library
        .list()
        .then(
          (library) => {
            // Back after a failure, or the analysis list never loaded: read everything again.
            if (pollFailingRef.current || !sessionsLoadedRef.current) void loadOrReport();
            pollFailingRef.current = false;
            setLibraryError(null);
            setLibraryLoaded(true);
            setInstructionals((current) =>
              reuseShallowEqualArray(current, library.instructionals),
            );
            setVideos((current) =>
              reuseShallowEqualArray(current, library.videos),
            );
          },
          (error) => {
            if (pollFailingRef.current) return;
            pollFailingRef.current = true;
            setLibraryError(error);
          },
        )
        .finally(() => {
          pollRunningRef.current = false;
        });
    }, 1200);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!active) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setMessages([]);
    setMessagesError(null);
    setMessagesLoading(true);
    window.rolla.sessions.messages(active).then(
      (loadedMessages) => {
        if (cancelled) return;
        historyIdsRef.current = new Set(loadedMessages.map((message) => message.id));
        restoreScrollForSessionRef.current = active;
        setMessages(loadedMessages);
        setMessagesLoading(false);
      },
      (error) => {
        if (cancelled) return;
        setMessagesError(error);
        setMessagesLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [active, messagesAttempt]);
  // Placeholders only for a read that takes a moment, so switching between short chats stays calm.
  const showMessagesSkeleton = useDelayedFlag(messagesLoading, 120);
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
      window.rolla.diagrams.list(active).then(
        (items) => {
          if (current) setDiagramCount(items.length);
        },
        (error) => {
          if (current) notifyError("Couldn’t load this analysis’s diagrams", error);
        },
      );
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
          void loadOrReport();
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
  const watchOpener = useMemo((): WatchOpener => {
    const instructionalOf = (videoId: string) => {
      const id = videos.find((video) => video.id === videoId)?.instructionalId;
      return id && instructionals.some((item) => item.id === id) ? id : null;
    };
    return {
      canOpen: (videoId) => instructionalOf(videoId) !== null,
      open: (videoId, positionMs) => {
        const instructionalId = instructionalOf(videoId);
        if (!instructionalId) return;
        setPlayingCitation(null);
        setWatchReturn(setupOpen ? null : view);
        setWatchRequest((current) => ({ instructionalId, request: { key: (current?.request.key ?? 0) + 1, videoId, positionMs } }));
        openWatch(instructionalId);
      },
    };
  }, [videos, instructionals, setupOpen, view]);
  // Clips left playing on a page behind the Watch page would play over it.
  useEffect(() => {
    if (!watching) return;
    for (const video of document.querySelectorAll<HTMLVideoElement>(".workspace video, .diagram-drawer video")) video.pause();
  }, [watching]);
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
      // Chat works with either provider; quizzes check for OpenAI on their own.
      hasKey: availability?.usable === true || claude?.usable === true,
      usingCredit: availability?.source === "credit",
      keyProblem:
        availability && !availability.usable && (availability.fix !== "set-up-access" || availability.source === "credit")
          ? availability.message
          : null,
    };
  }, [videos, libraryLoaded, availability]);
  const openKeyDialog = () => setKeyOpen(true);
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
      // The sample is on its way even if this refresh fails; the next poll picks it up.
      await load().catch((error) => console.warn("Library refresh after the sample failed", error));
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
  const keyFix = availability?.fix ?? "set-up-access";
  const keyAction = {
    fix: keyFix,
    label:
      keyFix === "check-again" && recheckingKey
        ? "Checking…"
        : KEY_FIX_LABELS[keyFix],
    onAction:
      keyFix === "check-again"
        ? () => void recheckKey()
        : keyFix === "add-credit"
          ? () =>
              void window.rolla.settings
                .openBilling()
                .catch((error) => notifyError("Couldn’t open the OpenAI billing page", error))
          : openKeyDialog,
  };
  // Credit is added in the browser. Coming back to Rolla checks the account again, so the
  // features turn on without another click.
  useEffect(() => {
    if (keyFix !== "add-credit") return;
    // Quiet on failure: the status event reports the outcome, and focus can come back often.
    const onFocus = () =>
      void window.rolla.settings.refreshKey().catch((error) => console.warn("Key check on focus failed", error));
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
              setup.keyProblem ?? "Set up AI access to ask questions.",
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
  // Quizzes need a working key too; they check for ready transcripts themselves.
  const quizBlocker: ChatBlocker | null =
    setup.known && !availability?.usable
      ? {
          message:
            setup.keyProblem ??
            (claude?.usable
              ? "Quizzes use OpenAI models. Add an OpenAI key to make them."
              : "Set up AI access to make quizzes."),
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
    setDeletingSessionId(id);
    try {
      if (await window.rolla.sessions.delete(id)) {
        // Let the row fold away before the list closes the gap.
        setRemovingSessionId(id);
        await new Promise<void>((resolve) => window.setTimeout(resolve, SESSION_ROW_EXIT_MS));
        setSessions((current) => current.filter((item) => item.id !== id));
        if (active === id) {
          setActive(sessions.find((item) => item.id !== id)?.id ?? null);
          setMessages([]);
          setDiagramDrawerOpen(false);
        }
      } else notifyError(`Couldn’t delete “${session.title}”`, "It may already have been removed.");
    } catch (error) {
      notifyError(`Couldn’t delete “${session.title}”`, error);
    } finally {
      setDeletingSessionId(null);
      setRemovingSessionId(null);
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
      notifyError("Couldn’t copy the session ID", error);
    }
  };
  const accessModal = usePresence(keyOpen, 180);
  // Escape closes the AI access dialog, like the close button.
  useEffect(() => {
    if (!keyOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setKeyOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keyOpen]);
  // Each page fades up as it opens; staying on a page never replays it.
  const pageKey = setupOpen ? "setup" : view;
  return (
    <WatchOpenerContext.Provider value={watchOpener}>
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
            <NavCount count={sessions.length} />
          </button>
          <button
            className={!setupOpen && !watching && view === "quizzes" ? "nav selected" : "nav"}
            onClick={() => showView("quizzes")}
            title="Quizzes"
          >
            <CircleHelp /> <span className="nav-label">Quizzes</span>
            <NavCount count={quizCount} />
          </button>
          <button
            className={!setupOpen && !watching && view === "videos" ? "nav selected" : "nav"}
            onClick={() => showView("videos")}
            title="Instructionals"
          >
            <Film /> <span className="nav-label">Instructionals</span>
            <NavCount count={grouped.length} />
          </button>
          <button
            className={!setupOpen && watching ? "nav selected" : "nav"}
            onClick={showWatch}
            title={watchTabs.tabs.length ? `Watch (${watchTabs.tabs.length} open)` : "Watch"}
          >
            <MonitorPlay /> <span className="nav-label">Watch</span>
            <NavCount count={watchTabs.tabs.length} />
          </button>
        </div>
        <AppStatusPill />
        {/* Shown on the setup page too, as its selected tab: if it came and went with that page, the
            top bar would refit and every tab would shift whenever you left or opened it. */}
        {chatLocked && (
          <button
            type="button"
            className={setupOpen ? "nav setup-pill selected" : "nav setup-pill"}
            aria-pressed={setupOpen}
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
          title="AI access"
        >
          {availability?.source === "credit" && creditStatus ? (
            <CreditBadge status={creditStatus} />
          ) : hasApiKey ? (
            <>
              <KeyRound /> <span className="nav-label">Your key</span>
            </>
          ) : (
            // Until the key and credit are both known, the button only names itself, so nothing flashes.
            <>
              <Sparkles />{" "}
              <span className="nav-label">{availability ? "Set up AI" : "AI access"}</span>
            </>
          )}
          {availability?.source === "credit" || !hasApiKey ? null : availability && !availability.usable ? (
            <span className="key-missing">
              {availability.fix === "add-credit" ? "no credit" : "not working"}
            </span>
          ) : null}
        </button>
        <CommunityButtons />
      </nav>
      {libraryError !== null && (
        <div className="shell-banner">
          <ErrorNotice
            compact
            title="Couldn’t read your library"
            error={libraryError}
            onRetry={() => void retryLibrary()}
            retrying={retryingLibrary}
          />
        </div>
      )}
      <div key={pageKey} className={`workspace view-enter${watching && !setupOpen ? " behind-watch" : ""}`}>
        {/* A page that crashes shows the failure in its place; the top bar keeps working. */}
        <ErrorBoundary label="This page" resetKey={pageKey}>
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
              {!sessionsLoaded && libraryError === null && (
                <LoadingRegion label="Loading your analyses…" className="session-skeletons">
                  {[78, 64, 86, 58, 72].map((width, index) => (
                    <div key={index} className="session-skeleton">
                      <Skeleton width={`${width}%`} height={13} />
                      <Skeleton width="38%" height={9} />
                    </div>
                  ))}
                </LoadingRegion>
              )}
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className={`session-row${s.id === active ? " active" : ""}${s.id === removingSessionId ? " removing" : ""}`}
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
                    disabled={deletingSessionId !== null}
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
                  className="chat-diagram-toggle fade-in"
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
                {/* Until the library and AI access are known, neither welcome is shown: it would
                    say "ready" and then switch to "almost ready". */}
                {!active && !chatBlocker && setup.known && (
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
                {active && showMessagesSkeleton && (
                  <LoadingRegion label="Loading this analysis…" className="message-skeletons" delay={0}>
                    <div className="message-skeleton user">
                      <Skeleton width="min(420px, 70%)" height={44} radius="14px 4px 14px 14px" />
                    </div>
                    <div className="message-skeleton assistant">
                      <SkeletonText lines={4} lineHeight={12} gap={10} />
                    </div>
                    <div className="message-skeleton user">
                      <Skeleton width="min(320px, 55%)" height={44} radius="14px 4px 14px 14px" />
                    </div>
                    <div className="message-skeleton assistant">
                      <SkeletonText lines={3} lineHeight={12} gap={10} />
                    </div>
                  </LoadingRegion>
                )}
                {active && messagesError !== null && (
                  <ErrorNotice
                    className="messages-error"
                    title="Couldn’t open this analysis"
                    error={messagesError}
                    onRetry={() => setMessagesAttempt((attempt) => attempt + 1)}
                  />
                )}
                {messages.map((m) => (
                  <Message
                    key={m.id}
                    entering={m.role !== "assistant" && !historyIdsRef.current.has(m.id)}
                    message={m}
                    onOpenEvidence={setPlayingCitation}
                    onCompactifyDiagram={compactifyDiagram}
                    compactifyingDisabled={busy || chatLocked}
                    instructionals={instructionals}
                    onOpenInstructional={openWatch}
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
                    instructionals={instructionals}
                    onOpenInstructional={openWatch}
                  />
                )}{" "}
                {busy && (
                  <div className="tool-status fade-in" role="status">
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
                <div className="composer-blocker rise-in" role="status">
                  <span>{chatBlocker.message}</span>
                  <button type="button" onClick={chatBlocker.onAction}>
                    {chatBlocker.action}
                  </button>
                </div>
              )}
              {!chatBlocker && creditAccount?.usable && creditAccount.low && !lowCreditDismissed && (
                <LowCreditNotice
                  account={creditAccount}
                  onShowOptions={openKeyDialog}
                  onDismiss={() => setLowCreditDismissed(true)}
                />
              )}
              {active && !chatBlocker && unanswered && (
                <div className="composer-blocker rise-in" role="status">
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
                  {modelPickable ? (
                    <label className="composer-setting">
                      <span>Model</span>
                      <select
                        value={model}
                        onChange={(event) =>
                          setModel(event.target.value as PickableModel)
                        }
                        disabled={busy}
                      >
                        {openaiOnCredit ? (
                          <option value={CREDIT_MODEL} disabled={!availability?.usable}>
                            Rolla credit (OpenAI){availability?.usable ? "" : " (unavailable)"}
                          </option>
                        ) : (
                          ANALYSIS_MODELS.map((option) => {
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
                                    : " (not on your account)"
                                  : ""}
                              </option>
                            );
                          })
                        )}
                        <optgroup label="Claude">
                          {claudeOnCredit ? (
                            <option value={CLAUDE_CREDIT_MODEL} disabled={!claude?.usable}>
                              Rolla credit{claude?.usable ? "" : " (unavailable)"}
                            </option>
                          ) : (
                            CLAUDE_ANALYSIS_MODELS.map((option) => {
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
                                      ? " (not on your account)"
                                      : claude?.source === "own-key"
                                        ? " (Anthropic key not working)"
                                        : " (needs an Anthropic key)"
                                    : ""}
                                </option>
                              );
                            })
                          )}
                        </optgroup>
                      </select>
                    </label>
                  ) : (
                    <div
                      className="composer-setting composer-setting-fixed"
                      title="Free Rolla credit runs on the model and effort Rolla chooses. Add your own API key to choose them yourself."
                    >
                      <span>Model</span>
                      <strong>Set by Rolla</strong>
                    </div>
                  )}
                  {effortPickable && (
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
                  )}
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
          <Quizzes onOpenClip={setPlayingCitation} blocker={quizBlocker} onCount={setQuizCount} />
        ) : (
          <Videos
            grouped={grouped}
            libraryLoaded={libraryLoaded}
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
            labelCount={labelCount}
          />
        )}{" "}
        </ErrorBoundary>
      </div>
      {/* Every open instructional stays mounted, so each keeps its parts while another is in front. */}
      <div className="watch-area" hidden={!watching || setupOpen}>
        <InstructionalTabStrip
          items={watchTabs.tabs.flatMap((id) => grouped.find((item) => item.id === id) ?? [])}
          active={watchTabs.active}
          onSelect={openWatch}
          onClose={closeWatch}
          onBrowse={() => showView("videos")}
          back={watchReturn ? { label: watchReturn === "analyses" ? "Back to chat" : watchReturn === "quizzes" ? "Back to quiz" : "Back to Instructionals", onBack: () => showView(watchReturn) } : undefined}
        />
        {watchTabs.tabs.map((id) => {
          const item = grouped.find((entry) => entry.id === id);
          return item ? (
            <ErrorBoundary key={id} label={`“${item.title}”`} hidden={!(watching && !setupOpen && id === watchTabs.active)}>
              <InstructionalWatch
                instructional={item}
                videos={item.videos}
                active={watching && !setupOpen && id === watchTabs.active}
                request={watchRequest?.instructionalId === id ? watchRequest.request : null}
              />
            </ErrorBoundary>
          ) : null;
        })}
      </div>
      {/* Kept while the Watch page is in front, so the diagrams are as they were on coming back. */}
      {active && diagramCount > 0 && (
        <DiagramDrawer
          hidden={watching}
          open={diagramDrawerOpen}
          session={sessions.find((session) => session.id === active) ?? null}
          instructionals={instructionals}
          model={openaiModel}
          effort={effort}
          onClose={() => setDiagramDrawerOpen(false)}
        />
      )}
      {accessModal.mounted && (
        <div
          className="modal-backdrop"
          data-presence={accessModal.state}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setKeyOpen(false);
          }}
        >
          <div className="modal access-modal" role="dialog" aria-modal="true" aria-labelledby="access-title">
            <button className="close" aria-label="Close" onClick={() => setKeyOpen(false)}>
              ×
            </button>
            <h2 id="access-title">AI access</h2>
            <p>
              Questions, quizzes and diagrams use an AI model, and each answer
              costs a little. Choose how that is paid for.
            </p>
            {!(hasApiKey && hasAnthropicKey) && creditStatus && <CreditPanel status={creditStatus} />}
            {creditStatus && <RollaAccount status={creditStatus} />}
            <div className="access-options">
              <PlanCard />
              <OwnKeyCard
                statuses={{ openai: keyStatus, anthropic: anthropicStatus }}
                onSaved={() => setKeyOpen(false)}
              />
            </div>
            <p className="access-privacy">
              Only transcript excerpts and the video stills Rolla asks for are
              sent to the AI: OpenAI, or Anthropic when you pick a Claude model.
              Your videos and audio never leave this computer. Keys you add are
              encrypted with your system&apos;s secure storage and stay on this
              device. With free credit, requests go through the Rolla server,
              which keeps only what each request cost.
            </p>
          </div>
        </div>
      )}
      <VideoPlayerOverlay
        citation={playingCitation}
        onClose={() => setPlayingCitation(null)}
      />
      <Toaster />
    </main>
    </WatchOpenerContext.Provider>
  );
}
