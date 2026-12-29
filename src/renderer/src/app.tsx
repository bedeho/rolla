import {
  useCallback,
  useEffect,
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
  LoaderCircle,
  ListChecks,
  MessageSquare,
  MonitorPlay,
  Plus,
  Sparkles,
  Trash2,
  Eraser,
  Workflow,
} from "lucide-react";
import {
  ANALYSIS_MODELS,
  DEFAULT_ANALYSIS_MODEL,
  DEFAULT_REASONING_EFFORT,
  type AnalysisModel,
} from "../../shared/models";
import type {
  ChatSession,
  Citation,
  Instructional,
  LibraryStatus,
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
import { InstructionalTabStrip, InstructionalWatch, type WatchRequest } from "./watch-view";
import { forgetClips, loadSharedPlaces, loadWatchTabs, saveWatchTabs } from "./watch-session";
import { closeTab, keepTabs, openTab, type TabState } from "../../shared/watch-tabs";
import { useLabels } from "./label-state";
import { AccessDialog } from "./access-dialog";
import { askPerson } from "./question";
import { CreditArrivedNotice, LowCreditNotice } from "./ai-access";
import { CreditMeter } from "./credit-meter";
import { CommunityButtons } from "./community";
import { AppStatusPill } from "./app-status";
import { useFitTopbar } from "./topbar-fit";
import { creditReturn, creditWait, type CreditStatus } from "../../shared/credit";
import { followLibrary, type LibraryFeed } from "./library-feed";
import { ipcErrorMessage, libraryChanges } from "./ui-helpers";
import { SetupChecklist, type PhoneSetup, type SetupQuestion, type SetupState } from "./setup-checklist";
import { useFirstQuestion } from "./first-question";
import { payStep, type PayAction } from "../../shared/setup-pay";
import { pairPhone, phoneStepPutOff, refreshPhoneApps, savePhoneStepPutOff, usePhoneStatus } from "./phone-status";
import { inAnyStore } from "../../shared/phone-apps";
import { type ChatBlocker, Quizzes } from "./quizzes";
import { chartKey, type ShownChart } from "../../shared/agent-chart";
import type { MyChart } from "../../shared/my-chart";
import { storedMoves, storeMoves } from "./agent-chart/remembered";
import { ChartCopyContext, type CopyChart } from "./chart-copy";
import { ChartDetailsDialog } from "./chart-details-dialog";
import { Flowcharts } from "./flowcharts";
import type { WatchChatSettings } from "./watch-conversation";
import { ChatMessages, Composer } from "./chat";
import { useChat } from "./use-chat";
import { Videos } from "./videos";
import { useActivity } from "./activity-state";
import { isIdle } from "../../shared/activity";
import { DiagramDrawer } from "./mermaid-diagram";
import { VideoPlayerOverlay } from "./video-players";
import { ClipSourceContext, WatchOpenerContext, type ClipSource, type WatchOpener } from "./watch-opener";
import { ErrorBoundary, ErrorNotice, LoadingRegion, Skeleton, Toaster } from "./feedback-ui";
import { notifyError, useLastDefined, usePresence, useResource, useUnhandledRejectionToasts } from "./feedback";

const SESSION_LIST_MIN_WIDTH = 200;
const SESSION_LIST_MAX_WIDTH = 480;
const ANALYSIS_SPLASH_EXIT_MS = 300;
// How long a deleted analysis takes to fold out of the list before it is removed.
const SESSION_ROW_EXIT_MS = 180;

const clampSessionListWidth = (width: number) =>
  Math.min(SESSION_LIST_MAX_WIDTH, Math.max(SESSION_LIST_MIN_WIDTH, width));
/** The chat box's text while free credit is on its way: when it comes, and the other way meanwhile. */
function creditWaitHint(status: CreditStatus | null): string | undefined {
  const wait = status?.state === "ready" ? creditWait(status.account) : null;
  return wait ? `Free credit arrives ${creditReturn(wait.at).short}. Or add your own key to ask now.` : undefined;
}

const KEY_FIX_LABELS: Record<ApiKeyFix, string> = {
  "set-up-access": "Set up AI access",
  "replace-key": "Replace API key",
  "add-credit": "Add credit at OpenAI",
  "check-again": "Check again",
  "wait-for-credit": "Use my own key",
};

/** A page button's count, left out while there is nothing to count. */
function NavCount({ count }: { count: number }): ReactElement | null {
  // Keyed by the number, so each change replays the small pop instead of swapping digits in place.
  return count > 0 ? <span key={count} className="nav-count">{count.toLocaleString()}</span> : null;
}

export function App(): ReactElement {
  useUnhandledRejectionToasts();
  const [view, setView] = useState<"analyses" | "charts" | "quizzes" | "videos">("videos");
  // Whether the drawer at the bottom of the Instructionals page, with what Rolla is working on, is up.
  const [processingOpen, setProcessingOpen] = useState(false);
  const labels = useLabels();
  // Labels the library is filtered by; the label manager sets it to show one label's instructionals.
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  // The Get started page: shown in place of the current view, not as a tab of its own.
  const [setupOpen, setSetupOpen] = useState(false);
  // The Watch page, and the instructionals open on it as tabs. The one in front stays in front
  // while another page is shown, so coming back to Watch finds it as it was.
  // The instructionals open on the Watch page, kept from one session to the next.
  const [watchTabs, setWatchTabs] = useState<TabState>(loadWatchTabs);
  useEffect(() => saveWatchTabs(watchTabs), [watchTabs]);
  // Where each instructional was left off on a phone, so opening one here goes on from there.
  useEffect(() => { void loadSharedPlaces(); }, []);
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
  const showActivity = () => { setProcessingOpen(true); showView("videos"); };
  // How many quizzes there are, for the Quizzes button; the Quizzes page updates it as it loads them.
  const [quizCount, setQuizCount] = useState(0);
  // Only a count: if the lookup fails the button shows none, and the Quizzes page reports why.
  useEffect(() => {
    window.rolla.quizzes.list().then((list) => setQuizCount(list.length), (error) => console.warn("Couldn’t count quizzes", error));
  }, []);
  // The charts people made their own. Any chart on show can become one: a name is asked for first, and
  // the copy opens on the Flowcharts page.
  const myCharts = useResource(() => window.rolla.myCharts.list(), []);
  const [chartRequest, setChartRequest] = useState<string | null>(null);
  const chartRequestHandled = useCallback(() => setChartRequest(null), []);
  const [copying, setCopying] = useState<{ shown: ShownChart; moves: string; like?: Pick<MyChart, "cover" | "labelIds">; answer: (made: boolean) => void } | null>(null);
  const copyDialog = usePresence(copying !== null);
  const copied = useLastDefined(copying);
  const copyChart = useCallback<CopyChart>((shown, moves = chartKey(shown.chart), like) => new Promise((answer) => setCopying({ shown, moves, like, answer })), []);
  const [instructionals, setInstructionals] = useState<Instructional[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState<AnalysisModel>(DEFAULT_ANALYSIS_MODEL);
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
  // The "free credit is here" notice was closed; shown again only for a later arrival.
  const [arrivalSeen, setArrivalSeen] = useState<string | null>(null);
  const availability: ApiAvailability | null = useMemo(
    () => (keyStatus && creditStatus ? apiAvailability(keyStatus, creditStatus) : null),
    [keyStatus, creditStatus],
  );
  // The credit account while free credit pays for answers: for the meter and the low-credit notice.
  const creditAccount =
    availability?.source === "credit" && creditStatus?.state === "ready" ? creditStatus.account : null;
  // Free Rolla credit runs on the model and effort the Rolla server sets, whatever the app sends, so
  // the composer offers a choice only when the user's own key pays.
  const settingsPickable = availability?.source === "own-key";
  // Offer only models the account can use: move off one it cannot.
  useEffect(() => {
    if (availability?.usable && !availability.models.includes(model)) setModel(usableModel(model, availability));
  }, [availability, model]);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [importRequested, setImportRequested] = useState(false);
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
  // The analysis list, and why it or the library could not be read; null while all is well.
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [libraryError, setLibraryError] = useState<unknown>(null);
  const [retryingLibrary, setRetryingLibrary] = useState(false);
  // An analysis being deleted, and then folding out of the list once it is gone.
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [removingSessionId, setRemovingSessionId] = useState<string | null>(null);
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const [enteringAnalysis, setEnteringAnalysis] = useState(false);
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
  const topbarRef = useRef<HTMLElement>(null);
  useFitTopbar(topbarRef, 3);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  // The library as last given to the window, for the next read to be compared with.
  const shownRef = useRef({ instructionals, videos });
  // Sets only what changed: React keeps every update until the window next renders, even one that changes
  // nothing, along with the whole library it was given. Left idle, the window once filled its memory that way.
  const showLibrary = (library: LibraryStatus) => {
    const changed = libraryChanges(shownRef.current, library);
    shownRef.current = { ...shownRef.current, ...changed };
    if (changed.instructionals) setInstructionals(changed.instructionals);
    if (changed.videos) setVideos(changed.videos);
    setLibraryLoaded(true);
  };
  // The analysis list is read with the library at first, after an answer and after a failure, not on every change.
  const sessionsDueRef = useRef(true);
  const readSessions = async () => {
    const all = await window.rolla.sessions.list();
    setSessions(all);
    setSessionsLoaded(true);
    setActive((current) => current ?? all[0]?.id ?? null);
    sessionsDueRef.current = false;
  };
  // Reads both. Throws, so callers that add something can report the failure where it happened; the
  // first read, the retry button and changes made elsewhere go through the feed below.
  const load = async () => {
    showLibrary(await window.rolla.library.list());
    await readSessions();
    setLibraryError(null);
  };
  const feedRef = useRef<LibraryFeed | null>(null);
  useEffect(() => {
    const feed = followLibrary({
      read: async () => {
        showLibrary(await window.rolla.library.list());
        if (sessionsDueRef.current) await readSessions();
        setLibraryError(null);
      },
      onChanged: window.rolla.library.onChanged,
      onFailure: (error) => { sessionsDueRef.current = true; setLibraryError(error); },
    });
    feedRef.current = feed;
    return () => feed.stop();
  }, []);
  const loadOrReport = async () => {
    sessionsDueRef.current = true;
    await feedRef.current?.refresh();
  };
  const chat = useChat(active, { model, effort, onAnswered: () => void loadOrReport() });
  const busy = chat.busy;
  const retryLibrary = async () => {
    setRetryingLibrary(true);
    await loadOrReport();
    setRetryingLibrary(false);
  };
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
  // What runs in the background, and the library without what hasn't arrived yet.
  const { activity, library: libraryItems, arriving } = useActivity(grouped, load, showActivity);
  // The drawer is only there while it has something to list, and comes back closed the next time. What
  // was just added takes a moment to be listed, so it is closed after a moment rather than at once.
  const idle = isIdle(activity);
  useEffect(() => {
    if (!processingOpen || !idle) return;
    const timer = window.setTimeout(() => setProcessingOpen(false), 2000);
    return () => window.clearTimeout(timer);
  }, [processingOpen, idle]);
  const clipSource = useMemo(() => {
    const titles = new Map(instructionals.map((item) => [item.id, item.title]));
    const sources = new Map<string, ClipSource>();
    for (const video of videos) {
      const instructional = titles.get(video.instructionalId);
      if (instructional) sources.set(video.id, { instructionalId: video.instructionalId, instructional, video: video.title, durationMs: video.durationMs });
    }
    return (videoId: string) => sources.get(videoId) ?? null;
  }, [videos, instructionals]);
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
  // The step for the phone app, once it can be got from a store.
  const [phoneStatus] = usePhoneStatus();
  const [phonePutOff, setPhonePutOff] = useState(phoneStepPutOff);
  const phoneSetup = useMemo((): PhoneSetup | null => {
    if (!phoneStatus?.page || !inAnyStore(phoneStatus.apps)) return null;
    const paired = phoneStatus.devices[0]?.name ?? (phoneStatus.sharedLink ? "Your phone" : null);
    return { page: phoneStatus.page, apps: phoneStatus.apps, paired, putOff: phonePutOff };
  }, [phoneStatus, phonePutOff]);
  const [firstQuestion, skipFirstQuestion] = useFirstQuestion();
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
      keyProblem:
        availability && !availability.usable && (availability.fix !== "set-up-access" || availability.source === "credit")
          ? availability.message
          : null,
      pay: availability && keyStatus && creditStatus ? payStep(availability, keyStatus, creditStatus) : { state: "getting", waiting: false },
      phone: phoneSetup,
      firstQuestion: firstQuestion ?? null,
    };
  }, [videos, libraryLoaded, availability, keyStatus, creditStatus, phoneSetup, firstQuestion]);
  const openKeyDialog = () => setKeyOpen(true);
  const closeKeyDialog = useCallback(() => setKeyOpen(false), []);
  const openImport = () => {
    showView("videos");
    setImportRequested(true);
  };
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
  // A button in the setup step where answers get paid for.
  const payAction = (action: PayAction) => {
    if (action === "try-again") void recheckKey();
    else if (action === "add-credit") keyAction.onAction();
    else openKeyDialog();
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
  // AI access was never set up (not a key that stopped working). Finish setup in the top bar asks
  // for it, so the pages lock their controls without each adding a bar that says the same.
  const needsAiSetup = setup.known && !setup.hasKey && setup.keyProblem === null;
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
            quiet: needsAiSetup,
            ...(keyFix === "wait-for-credit" ? { tone: "wait" as const, hint: creditWaitHint(creditStatus) } : {}),
          }
        : !setup.ready
          ? setup.processing
            ? {
                message: `Your videos are still being transcribed (${setup.processing} left). You can ask once one is ready.`,
                action: "View progress",
                onAction: showActivity,
              }
            : {
                message: "None of your videos has a transcript yet.",
                action: "See what went wrong",
                onAction: showActivity,
              }
          : null;
  const chatLocked = chatBlocker !== null;
  // What each instructional's own conversation on the Watch page shares with this one.
  const watchChat = useMemo(
    (): WatchChatSettings => ({
      model, effort, blocker: chatBlocker, instructionals, onOpenInstructional: openWatch,
      access: {
        // Not being able to ask right now passes by itself, so it is no reason to explain or set up anything.
        ready: !availability || availability.usable || availability.fix === "check-again",
        payer: availability?.source === "own-key" ? { kind: "own-key" } : creditAccount ? { kind: "credit", account: creditAccount } : null,
        onSetUp: openKeyDialog,
      },
    }),
    [availability, creditAccount, model, effort, chatBlocker?.message, chatBlocker?.action, chatBlocker?.quiet, chatBlocker?.tone, chatBlocker?.hint, instructionals],
  );
  // A question with no answer after it: the request failed, or the app closed while it ran.
  // Error notes are shown as system messages and are not answers.
  const unanswered = chat.unanswered;
  // Quizzes need a working key too; they check for ready transcripts themselves.
  const quizBlocker: ChatBlocker | null =
    setup.known && !availability?.usable
      ? {
          message:
            setup.keyProblem ?? "Set up AI access to make quizzes.",
          action: keyAction.label,
          onAction: keyAction.onAction,
          quiet: needsAiSetup,
        }
      : null;
  const setupSteps = [setup.total > 0, setup.ready > 0, ...(setup.phone ? [setup.phone.paired !== null] : []), setup.pay.state === "paid", setup.firstQuestion === "asked"];
  const setupStepsDone = setupSteps.filter(Boolean).length;
  // Only setup shows the phone app by itself, so only then is its server asked about the stores.
  const settingUp = chatLocked || setupOpen;
  useEffect(() => { if (settingUp) refreshPhoneApps(); }, [settingUp]);
  // Open Get started when the app starts with setup unfinished. Decided once, when the library
  // and key status have loaded, so finishing a step never moves the user to another page.
  const startPageDecidedRef = useRef(false);
  useEffect(() => {
    if (!setup.known || startPageDecidedRef.current) return;
    startPageDecidedRef.current = true;
    if (chatLocked) setSetupOpen(true);
  }, [setup.known, chatLocked]);
  const { examplePrompts, setupQuestion } = useMemo(() => {
    const ready = videos.filter((video) => video.stage === "ready");
    const instructional = instructionals.find((item) =>
      ready.some((video) => video.instructionalId === item.id),
    );
    const prompts = [
      ...(instructional ? [`What are the key ideas in “${instructional.title}”?`] : []),
      "Which positions does my library cover, and how do they connect?",
      "What common mistakes do the instructors warn about?",
    ];
    const video = ready.find((item) => item.instructionalId === instructional?.id && item.durationMs);
    const question: SetupQuestion = {
      text: prompts[0],
      video: video?.durationMs ? { id: video.id, durationMs: video.durationMs } : null,
    };
    return { examplePrompts: prompts, setupQuestion: question };
  }, [instructionals, videos]);
  const newAnalysis = () => {
    setActive(null);
    setPrompt("");
    setStartError("");
    setStartingAnalysis(false);
    setEnteringAnalysis(false);
    setDiagramDrawerOpen(false);
  };
  const deleteSession = async (id: string) => {
    const session = sessions.find((item) => item.id === id);
    if (
      !session ||
      !(await askPerson({ title: `Delete “${session.title}”?`, detail: "This permanently removes its chat history.", confirm: "Delete conversation", danger: true }))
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
  const { ask, prepare, abandon } = chat;
  const send = useCallback(
    async (textOverride?: string, retry = false) => {
      const text = (textOverride ?? prompt).trim();
      if (!text || busy || chatLocked) return;
      if (!textOverride) setPrompt("");
      setStartError("");
      if (active) {
        await ask(active, text, { retry });
        return;
      }
      // Naming a session involves a model call. Begin the transition before that
      // call; the intermediate loader remains visible until the chat can enter.
      const splashExitStartedAt = performance.now();
      setStartingAnalysis(true);
      prepare();
      let session: ChatSession;
      try {
        session = await window.rolla.sessions.start(text);
      } catch (error) {
        setStartError(ipcErrorMessage(error));
        if (!textOverride) setPrompt(text);
        setStartingAnalysis(false);
        setEnteringAnalysis(false);
        abandon();
        return;
      }
      setSessions((current) => [session, ...current]);
      const remainingExitTime = Math.max(0, ANALYSIS_SPLASH_EXIT_MS - (performance.now() - splashExitStartedAt));
      if (remainingExitTime) await new Promise<void>((resolve) => window.setTimeout(resolve, remainingExitTime));
      setActive(session.id);
      setStartingAnalysis(false);
      setEnteringAnalysis(true);
      await ask(session.id, text, { fresh: true });
    },
    [abandon, active, ask, busy, chatLocked, prepare, prompt],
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
  // Each page fades up as it opens; staying on a page never replays it.
  const pageKey = setupOpen ? "setup" : view;
  return (
    <ChartCopyContext.Provider value={copyChart}>
    <WatchOpenerContext.Provider value={watchOpener}>
    <ClipSourceContext.Provider value={clipSource}>
    <main
      className={`shell${resizingSessionList ? " resizing-session-list" : ""}`}
      style={
        { "--session-list-width": `${sessionListWidth}px` } as CSSProperties
      }
    >
      <nav className="topbar" ref={topbarRef}>
        <div className="view-switcher">
          <button
            className={!setupOpen && !watching && view === "videos" ? "nav selected" : "nav"}
            onClick={() => showView("videos")}
            title="Instructionals"
          >
            <Film /> <span className="nav-label">Instructionals</span>
            <NavCount count={libraryItems.length} />
          </button>
          <button
            className={!setupOpen && watching ? "nav selected" : "nav"}
            onClick={showWatch}
            title={watchTabs.tabs.length ? `Watching (${watchTabs.tabs.length} open)` : "Watching"}
          >
            <MonitorPlay /> <span className="nav-label">Watching</span>
            <NavCount count={watchTabs.tabs.length} />
          </button>
          <button
            className={!setupOpen && !watching && view === "analyses" ? "nav selected" : "nav"}
            onClick={() => showView("analyses")}
            title="Conversations"
          >
            <MessageSquare /> <span className="nav-label">Conversations</span>
            <NavCount count={sessions.length} />
          </button>
          <button
            className={!setupOpen && !watching && view === "charts" ? "nav selected" : "nav"}
            onClick={() => showView("charts")}
            title="Flowcharts"
          >
            <Workflow /> <span className="nav-label">Flowcharts</span>
            <NavCount count={myCharts.data?.length ?? 0} />
          </button>
          <button
            className={!setupOpen && !watching && view === "quizzes" ? "nav selected" : "nav"}
            onClick={() => showView("quizzes")}
            title="Quizzes"
          >
            <CircleHelp /> <span className="nav-label">Quizzes</span>
            <NavCount count={quizCount} />
          </button>
        </div>
        <AppStatusPill />
        {/* Until a first question is asked or skipped, and whenever something keeps questions from being
            asked. Shown on the setup page too, as its selected tab: if it came and went with that page,
            the top bar would refit and every tab would shift whenever you left or opened it. */}
        {(chatLocked || setupOpen || (setup.known && firstQuestion === null)) && (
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
            <span className="setup-count">{setupStepsDone}/{setupSteps.length}</span>
          </button>
        )}
        <CommunityButtons>
          {/* Only while free credit pays: with a key saved there is nothing of Rolla's to run out. */}
          {availability?.source === "credit" && creditStatus && creditStatus.state !== "off" && (
            <CreditMeter status={creditStatus} checking={recheckingKey} onCheckAgain={() => void recheckKey()} onManageAccess={openKeyDialog} />
          )}
        </CommunityButtons>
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
              question={setupQuestion}
              trying={recheckingKey}
              onAddInstructional={openImport}
              onShowLibrary={showActivity}
              onPayAction={payAction}
              onManageAccess={openKeyDialog}
              onPairPhone={pairPhone}
              onPutOffPhone={(putOff) => { savePhoneStepPutOff(putOff); setPhonePutOff(putOff); }}
              onAsk={(text) => {
                showView("analyses");
                void send(text);
              }}
              onFinish={() => {
                newAnalysis();
                showView("analyses");
              }}
              onSkip={(lastStep) => {
                if (lastStep) skipFirstQuestion();
                setSetupOpen(false);
              }}
            />
          </div>
        ) : view === "analyses" ? (
          <>
            <aside className="session-list">
              <button className="new" onClick={newAnalysis}>
                <Plus /> Start Conversation
              </button>
              <p className="eyebrow">YOUR CONVERSATIONS</p>
              {!sessionsLoaded && libraryError === null && (
                <LoadingRegion label="Loading your conversations…" className="session-skeletons">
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
                    <small>{s.instructionalId ? "One instructional" : "Entire library"}</small>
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
              {active && (
                <div className="chat-bar">
                  <span className="chat-bar-title">{sessions.find((item) => item.id === active)?.title}</span>
                  {chat.messages.length > 0 && (
                    <button
                      type="button"
                      className="chat-clear fade-in"
                      onClick={() => void chat.clear(`“${sessions.find((item) => item.id === active)?.title ?? "this conversation"}”`)}
                      disabled={chat.busy || chat.clearing}
                      aria-label="Clear this conversation"
                      title={chat.busy ? "Wait for the answer before clearing" : "Clear this conversation"}
                    >
                      <Eraser size={15} />
                    </button>
                  )}
                  {diagramCount > 0 && (
                    <button
                      type="button"
                      className="chat-diagram-toggle fade-in"
                      onClick={() => setDiagramDrawerOpen((open) => !open)}
                      aria-expanded={diagramDrawerOpen}
                    >
                      <GitBranch size={16} /> Diagrams <span>{diagramCount}</span>
                    </button>
                  )}
                </div>
              )}
              <ChatMessages
                chat={chat}
                sessionId={active}
                waitingLabel={active ? undefined : "Creating your analysis…"}
                onOpenEvidence={setPlayingCitation}
                onAsk={(question) => void send(question)}
                locked={chatLocked}
                instructionals={instructionals}
                onOpenInstructional={openWatch}
              >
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
              </ChatMessages>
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
              {active && chatBlocker && !chatBlocker.quiet && (
                <div className={`composer-blocker rise-in${chatBlocker.tone === "wait" ? " credit-wait" : ""}`} role="status">
                  <span>{chatBlocker.message}</span>
                  <button type="button" onClick={chatBlocker.onAction}>
                    {chatBlocker.action}
                  </button>
                </div>
              )}
              {!chatBlocker && creditStatus?.state === "ready" && creditStatus.arrived && creditAccount && arrivalSeen !== creditStatus.checkedAt && (
                <CreditArrivedNotice onDismiss={() => setArrivalSeen(creditStatus.checkedAt)} />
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
              <Composer
                value={prompt}
                onChange={setPrompt}
                onSend={() => void send()}
                placeholder={
                  chatBlocker
                    ? (chatBlocker.hint ?? chatBlocker.message)
                    : active
                      ? "Ask about your instructional library…"
                      : "Ask a question to start a new analysis"
                }
                disabled={busy || chatLocked}
                inputRef={promptRef}
              >
                <div
                  className="composer-settings"
                  aria-label="Analysis settings"
                >
                  {settingsPickable ? (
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
                          const unavailable = availability?.models.includes(option.id) !== true;
                          return (
                            <option
                              key={option.id}
                              value={option.id}
                              disabled={unavailable}
                            >
                              {option.label}
                              {unavailable ? " (not on your account)" : ""}
                            </option>
                          );
                        })}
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
                  {settingsPickable && (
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
                  {/* What pays for answers, and the way into AI access once setup is done. */}
                  {availability?.usable && (
                    <button
                      type="button"
                      className="composer-setting composer-access"
                      onClick={openKeyDialog}
                      title="AI access: what pays for answers"
                    >
                      <span>Paid by</span>
                      <strong>
                        {availability.source === "credit" ? <><Sparkles /> Free credit</> : "Your key"}
                      </strong>
                    </button>
                  )}
                </div>
              </Composer>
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
        ) : view === "charts" ? (
          <Flowcharts charts={myCharts} labels={labels} request={chartRequest} onRequestHandled={chartRequestHandled} onCopy={copyChart} />
        ) : view === "quizzes" ? (
          <Quizzes onOpenClip={setPlayingCitation} onWatchAt={watchOpener.open} blocker={quizBlocker} onCount={setQuizCount} />
        ) : (
          <Videos
            grouped={libraryItems}
            libraryLoaded={libraryLoaded}
            addInstructional={addInstructional}
            reload={load}
            importRequested={importRequested}
            onImportRequestHandled={() => setImportRequested(false)}
            labels={labels}
            labelFilter={labelFilter}
            onLabelFilterChange={setLabelFilter}
            onWatch={openWatch}
            visible={!watching}
            arriving={arriving}
            activity={activity}
            processingOpen={processingOpen}
            onProcessingOpenChange={setProcessingOpen}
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
          back={watchReturn ? { label: watchReturn === "analyses" ? "Back to chat" : watchReturn === "quizzes" ? "Back to quiz" : watchReturn === "charts" ? "Back to Flowcharts" : "Back to Instructionals", onBack: () => showView(watchReturn) } : undefined}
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
                chat={watchChat}
                onLibrary={() => showView("videos")}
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
          onOpenInstructional={openWatch}
          onOpenEvidence={setPlayingCitation}
          onClose={() => setDiagramDrawerOpen(false)}
        />
      )}
      {accessModal.mounted && (
        <AccessDialog presence={accessModal.state} keyStatus={keyStatus} creditStatus={creditStatus} onClose={closeKeyDialog} />
      )}
      {copyDialog.mounted && copied && (
        <ChartDetailsDialog
          key={copied.moves}
          heading={copied.shown.chart.title ? "Edit a copy of this chart" : "New flow chart"}
          about={copied.shown.chart.title ? `A copy of “${copied.shown.chart.title}”. The original stays as it is.` : undefined}
          action="Start editing"
          start={{ name: "", cover: copied.like?.cover ?? null, labelIds: copied.like?.labelIds ?? [] }}
          labels={labels}
          presence={copyDialog.state}
          onClose={() => { copied.answer(false); setCopying(null); }}
          onSave={async (details) => {
            const made = await window.rolla.myCharts.create(copied.shown, details);
            storeMoves(made.id, storedMoves(copied.moves));
            copied.answer(true);
            setCopying(null);
            await myCharts.reload();
            setChartRequest(made.id);
            showView("charts");
          }}
        />
      )}
      <VideoPlayerOverlay
        citation={playingCitation}
        onClose={() => setPlayingCitation(null)}
      />
      <Toaster />
    </main>
    </ClipSourceContext.Provider>
    </WatchOpenerContext.Provider>
    </ChartCopyContext.Provider>
  );
}
