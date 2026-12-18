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
  AlertTriangle,
  Bot,
  CircleCheck,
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
  Tag,
  Send,
  Trash2,
} from "lucide-react";
import { ANALYSIS_MODELS, DEFAULT_ANALYSIS_MODEL, DEFAULT_REASONING_EFFORT } from "../../shared/models";
import type {
  AnalysisModel,
  ApiKeyCheck,
  ChatMessage,
  ChatSession,
  Citation,
  Instructional,
  Video,
  ReasoningEffort,
} from "../../shared/types";
import {
  apiAvailability,
  usableModel,
  type ApiAvailability,
  type ApiKeyFix,
  type ApiKeyStatus,
} from "../../shared/api-key";
import { InstructionalTabStrip, InstructionalWatch } from "./watch-view";
import { forgetClips, loadWatchTabs, saveWatchTabs } from "./watch-session";
import { closeTab, keepTabs, openTab, type TabState } from "../../shared/watch-tabs";
import { LabelsPage, useLabels } from "./labels";
import rollaMark from "../../../resources/brand/rolla-mark.svg";
import rollaWordmark from "../../../resources/brand/rolla-wordmark-bone.svg";
import { checkKeyFormat, SUPPORTED_PROVIDERS } from "../../shared/api-key-format";
import { CreditBadge, CreditPanel, LowCreditNotice, PlanCard } from "./ai-access";
import { RollaAccount } from "./rolla-account";
import { CommunityButtons } from "./community";
import { useFitTopbar } from "./topbar-fit";
import type { CreditStatus } from "../../shared/credit";
import { ipcErrorMessage, reuseShallowEqualArray } from "./ui-helpers";
import { SetupChecklist, type SetupState } from "./setup-checklist";
import { type ChatBlocker, Quizzes } from "./quizzes";
import { Message } from "./message";
import { Videos } from "./videos";
import { DiagramDrawer } from "./mermaid-diagram";
import { VideoPlayerOverlay } from "./video-players";

const SESSION_LIST_MIN_WIDTH = 200;
const SESSION_LIST_MAX_WIDTH = 480;
const ANALYSIS_SPLASH_EXIT_MS = 300;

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
  return count > 0 ? <span className="nav-count">{count.toLocaleString()}</span> : null;
}

export function App(): ReactElement {
  const [view, setView] = useState<"analyses" | "quizzes" | "videos" | "labels">("analyses");
  const labels = useLabels();
  // Labels the library is filtered by; the Labels page sets it to show one label's instructionals.
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  // The Get started page: shown in place of the current view, not as a tab of its own.
  const [setupOpen, setSetupOpen] = useState(false);
  // The Watch page, and the instructionals open on it as tabs. The one in front stays in front
  // while another page is shown, so coming back to Watch finds it as it was.
  // The instructionals open on the Watch page, kept from one session to the next.
  const [watchTabs, setWatchTabs] = useState<TabState>(loadWatchTabs);
  useEffect(() => saveWatchTabs(watchTabs), [watchTabs]);
  const [watching, setWatching] = useState(false);
  const leaveWatch = () => setWatching(false);
  const showWatch = () => { setSetupOpen(false); setWatching(true); };
  const openWatch = (id: string) => { setWatchTabs((current) => openTab(current, id)); showWatch(); };
  const closeWatch = (id: string) => { forgetClips(id); setWatchTabs((current) => closeTab(current, id)); };
  const showView = (next: typeof view) => {
    setSetupOpen(false);
    leaveWatch();
    setView(next);
  };
  // How many quizzes there are, for the Quizzes button; the Quizzes page updates it as it loads them.
  const [quizCount, setQuizCount] = useState(0);
  useEffect(() => { void window.rolla.quizzes.list().then((list) => setQuizCount(list.length)); }, []);
  // How many labels the Labels page lists at first: those in use, and every label of your own.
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
  const [model, setModel] = useState<AnalysisModel>(DEFAULT_ANALYSIS_MODEL);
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
  // The shape of the key being typed, checked as it is typed and never sent anywhere.
  const keyFormat = checkKeyFormat(apiKey);
  const availability: ApiAvailability | null = useMemo(
    () => (keyStatus && creditStatus ? apiAvailability(keyStatus, creditStatus) : null),
    [keyStatus, creditStatus],
  );
  // The credit account while free credit pays for answers: for the meter and the low-credit notice.
  const creditAccount =
    availability?.source === "credit" && creditStatus?.state === "ready" ? creditStatus.account : null;
  // Offer only models the account can use: move off one it cannot.
  useEffect(() => {
    if (availability?.usable && !availability.models.includes(model))
      setModel(usableModel(model, availability));
  }, [availability, model]);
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
      known: libraryLoaded && availability !== null,
      total: videos.length,
      ready,
      attention,
      processing: videos.length - ready - attention,
      hasKey: availability?.usable === true,
      usingCredit: availability?.source === "credit",
      keyProblem:
        availability && !availability.usable && (availability.fix !== "set-up-access" || availability.source === "credit")
          ? availability.message
          : null,
    };
  }, [videos, libraryLoaded, availability]);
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
    setup.known && !setup.hasKey
      ? {
          message:
            setup.keyProblem ?? "Set up AI access to make quizzes.",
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
          const session = await window.rolla.sessions.start(text);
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
          <button
            className={!setupOpen && !watching && view === "labels" ? "nav selected" : "nav"}
            onClick={() => showView("labels")}
            title="Labels"
          >
            <Tag /> <span className="nav-label">Labels</span>
            <NavCount count={labelCount} />
          </button>
        </div>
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
      <div className={`workspace${watching && !setupOpen ? " behind-watch" : ""}`}>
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
                  onShowOptions={openKeyDialog}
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
                        setModel(event.target.value as AnalysisModel)
                      }
                      disabled={busy}
                    >
                      {ANALYSIS_MODELS.map((option) => {
                        const unavailable = Boolean(
                          availability?.usable &&
                            !availability.models.includes(option.id),
                        );
                        return (
                          <option
                            key={option.id}
                            value={option.id}
                            disabled={unavailable}
                          >
                            {option.label}
                            {unavailable
                              ? availability?.source === "credit"
                                ? " (needs your own API key)"
                                : " (not on your account)"
                              : ""}
                          </option>
                        );
                      })}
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
          <Quizzes onOpenClip={setPlayingCitation} blocker={quizBlocker} onCount={setQuizCount} />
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
      {/* Every open instructional stays mounted, so each keeps its parts while another is in front. */}
      <div className="watch-area" hidden={!watching || setupOpen}>
        <InstructionalTabStrip
          items={watchTabs.tabs.flatMap((id) => grouped.find((item) => item.id === id) ?? [])}
          active={watchTabs.active}
          onSelect={openWatch}
          onClose={closeWatch}
          onBrowse={() => showView("videos")}
        />
        {watchTabs.tabs.map((id) => {
          const item = grouped.find((entry) => entry.id === id);
          return item ? <InstructionalWatch key={id} instructional={item} videos={item.videos} active={watching && !setupOpen && id === watchTabs.active} /> : null;
        })}
      </div>
      {active && !watching && diagramCount > 0 && (
        <DiagramDrawer
          open={diagramDrawerOpen}
          session={sessions.find((session) => session.id === active) ?? null}
          instructionals={instructionals}
          model={model}
          effort={effort}
          onClose={() => setDiagramDrawerOpen(false)}
        />
      )}
      {keyOpen && (
        <div className="modal-backdrop">
          <div className="modal access-modal" role="dialog" aria-labelledby="access-title">
            <button className="close" onClick={() => setKeyOpen(false)}>
              ×
            </button>
            <h2 id="access-title">AI access</h2>
            <p>
              Questions, quizzes and diagrams use an AI model, and each answer
              costs a little. Choose how that is paid for.
            </p>
            {!hasApiKey && creditStatus && <CreditPanel status={creditStatus} />}
            {creditStatus && <RollaAccount status={creditStatus} />}
            <div className="access-options">
              <PlanCard />
              <section className="access-option" aria-labelledby="key-card-title">
                <h3 id="key-card-title">
                  <KeyRound /> Your own API key
                  {hasApiKey && <span className="access-tag">In use</span>}
                </h3>
                <p>Pay the AI company directly for what you use.</p>
                <div className="provider-list">
                  <span>Works with</span>
                  {SUPPORTED_PROVIDERS.map((provider) => (
                    <span key={provider.id} className="provider-chip">
                      {provider.name}
                    </span>
                  ))}
                </div>
                <p className="provider-pages">
                  {SUPPORTED_PROVIDERS.map((provider) => (
                    <span key={provider.id}>
                      Get a key from {provider.name} at{" "}
                      <span className="provider-page">{provider.keysPage}</span>.
                    </span>
                  ))}
                </p>
                {hasApiKey && <p>A key is saved. Enter a new one to replace it.</p>}
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setKeyCheck(null);
                  }}
                  placeholder="Paste your API key"
                  aria-label="API key"
                  aria-invalid={keyFormat.state === "invalid"}
                  aria-describedby="key-format"
                />
                {keyFormat.state !== "empty" && (
                  <p id="key-format" className={`key-format ${keyFormat.state}`} role="status">
                    {keyFormat.state === "valid" ? <CircleCheck size={14} /> : <AlertTriangle size={14} />}
                    <span>{keyFormat.message}</span>
                  </p>
                )}
                <div className="key-actions">
                  <button
                    className="new"
                    disabled={
                      keyFormat.state === "empty" ||
                      keyFormat.state === "invalid" ||
                      checkingKey
                    }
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
                          result.problem !== "missing" &&
                          result.problem !== "format"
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
                    disabled={
                      keyFormat.state === "invalid" ||
                      (keyFormat.state === "empty" && !hasApiKey) ||
                      checkingKey
                    }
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
              </section>
            </div>
            <p className="access-privacy">
              Only transcript excerpts and the video stills Rolla asks for are
              sent to the AI. Your videos and audio never leave this computer.
              A key you add is encrypted with your system&apos;s secure storage
              and stays on this device. With free credit, requests go through
              the Rolla server, which keeps only what each request cost.
            </p>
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
