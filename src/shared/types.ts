import type { PreviewRequest } from './timeline-preview'
import type { AutoChapterChoice } from './auto-chapters'
import type { ChapterMaking } from './chapter-maker'
import type { ChartPrintout } from './chart-pages'
import type { StillAnnotation } from './still-annotations'
import type { FanaticsApi } from './bjjfanatics'
import type { YouTubeApi } from './youtube'
import type { StoreCatalogStatus, StoreProductView } from './store-catalog'
import type { LabelDefinition, LabelInput, LabelLibrary } from './labels'
import type { PlaybackQuality } from './playback-quality'
import type { FailureCause, HostPlatform } from './phone-outcome'
import type { CodeOffer, PairingResult, PhoneKind } from './phone-pairing'
import type { AwayReason } from './phone-signal'
import type { PhoneApps } from './phone-apps'
import type { PlayerPreferences } from './player'
import type { PendingQuestion } from './question'
import type { Suggestion } from './suggestions'
import type { WatchQuizOverview, WatchQuizResult, WatchQuizResults, WatchQuizSetting, WatchQuizVideo } from './watch-quiz'
export type { LabelAssignment, LabelDefinition, LabelInput, LabelKind, LabelLibrary, LabelStatus } from './labels'
export type { StillAnnotation } from './still-annotations'

export type ProcessingStage =
  | 'queued' | 'waiting_for_source' | 'inspecting' | 'extracting_subtitles' | 'extracting_audio'
  | 'transcribing' | 'indexing' | 'ready' | 'warning' | 'failed' | 'cancelled'
export type SourceAvailability = 'available' | 'missing' | 'changed'
export type TranscriptOrigin = 'embedded_subtitles' | 'local_whisper'
export type JobStatus = 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'succeeded' | 'interrupted'
export type ProcessingEventType = 'stage' | 'progress' | 'heartbeat' | 'stdout' | 'stderr' | 'warning' | 'failure' | 'cancelled' | 'completed'

export interface Instructional { id: string; title: string; coverPath: string | null; coverThumbnailPath: string | null; createdAt: string }
export interface Video {
  id: string; instructionalId: string; title: string; sourcePath: string; durationMs: number | null
  availability: SourceAvailability; stage: ProcessingStage; progress: number; error: string | null
  transcriptOrigin: TranscriptOrigin | null; createdAt: string
}
/** Whether a video's file is on this Mac, only in cloud storage such as iCloud Drive or Dropbox (not downloaded yet), or gone. */
export type VideoFileState = 'local' | 'cloud' | 'missing'
/** A chapter of a video: where a section starts, from the publisher's course outline. */
/** A chapter's marks, by its video and start: a favourite, and viewed set by hand (null when left to how much was watched). */
export interface ChapterMark { videoId: string; startMs: number; favourite: boolean; viewed: boolean | null }
/** Where an instructional was left off, on Rolla's window or a phone. updatedAt: ms since 1970. */
export interface WatchPlace { videoId: string; positionMs: number; updatedAt: number }
/** A video to carry on with. number: from 1. chapter: the one at that position, or null if the video has none. */
export interface ResumePlace { videoId: string; positionMs: number; durationMs: number | null; number: number; chapter: string | null }
/** One instructional that was opened or watched, on any device; resume is null once it was finished. still: the path of a picture of the video from just before the place to carry on at, or null to show the cover. */
export interface WatchedInstructional { id: string; videoCount: number; durationMs: number; watchedMs: number; place: WatchPlace | null; resume: ResumePlace | null; still: string | null; lastWatchedAt: number | null }
/** The library as the person watching it sees it: what they watched, and what is like it (src/shared/suggestions.ts), the best first. */
export interface PersonalLibrary { watched: WatchedInstructional[]; suggested: Suggestion[] }
/**
 * Something in the shared watch state changed: what was watched, where an instructional was left
 * off, favourites, chapter marks or the player's settings ("library": instructionals came or went;
 * "quiz": a quiz setting, a video's questions or the answers to them).
 * Rolla's window and the phones reload what they show of it.
 */
export interface WatchChange { what: 'library' | 'labels' | 'watch' | 'favourites' | 'marks' | 'place' | 'preferences' | 'quiz'; instructionalId?: string }
export interface VideoChapter { id: string; videoId: string; ordinal: number; title: string; startMs: number; source: string; sourceUrl: string | null; volumeLabel: string | null }
export interface VideoInspection {
  videoId: string; sourceSizeBytes: number; sourceModifiedAt: string; transcriptLanguage: string | null
  transcriptSegments: number; transcriptWords: number; transcriptSpanMs: number
}
export interface TranscriptSegment { id: string; videoId: string; startMs: number; endMs: number; text: string; language: string | null }
export interface TranscriptCatalogueItem {
  videoId: string; instructionalId: string; instructional: string; title: string; durationMs: number | null
  transcriptSegments: number; transcriptWords: number; transcriptSpanMs: number
}
export interface TranscriptSearchPage { hits: TranscriptSegment[]; nextCursor: string | null }
export interface TranscriptReadPage { segments: TranscriptSegment[]; nextCursor: string | null }
export interface TerminologyReviewItem { id: string; segmentId: string; videoId: string; termId: string; canonicalName: string; matchedText: string; method: string; confidence: number; status: 'needs-review'|'accepted'|'rejected'|'auto-confirmed'; startMs: number; endMs: number; text: string }
export type CitationKind = 'transcript' | 'visual'
export interface Citation { id?: string; kind?: CitationKind; videoId: string; startMs: number; endMs: number; excerpt: string; label?: string; framePath?: string | null; annotations?: StillAnnotation[] }
export interface CitationCue { startMs: number; endMs: number; text: string }
export type { AnalysisModel, ReasoningEffort } from './models'
import type { ApiKeyCheck, ApiKeyStatus } from './api-key'
import type { CreditStatus } from './credit'
export type { ApiKeyCheck, ApiKeyStatus } from './api-key'
export interface ChatMessage { id: string; sessionId: string; role: 'user' | 'assistant' | 'system'; text: string; citations: Citation[]; legacyUnverified?: boolean; createdAt: string }
/** `instructionalId` is set for a conversation kept beside one instructional on the Watch page; null for one about the whole library. */
export interface ChatSession { id: string; title: string; instructionalId: string | null; createdAt: string; updatedAt: string }
/** Where the viewer is in an instructional when they ask about it. */
export interface WatchContext { videoId: string; positionMs: number }
export interface AnalysisEvent { sessionId: string; type: 'delta' | 'replace' | 'tool' | 'complete' | 'error'; text?: string; message?: ChatMessage }
export interface AnalysisTurn { id: string; sessionId: string; ordinal: number; status: 'running'|'completed'|'failed'; model: string; promptVersion: string; responseId: string | null; inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; retainedTokens: number; latencyMs: number | null; error: string | null; createdAt: string; completedAt: string | null }
export interface AnalysisToolCall { id: string; turnId: string; sequence: number; name: string; arguments: string; resultSummary: string; evidenceIds: string[]; status: 'completed'|'failed'; latencyMs: number | null; error: string | null; createdAt: string }
export interface VisualFrame { id: string; videoId: string; timestampMs: number; path: string; width: number; height: number; fingerprint: string; version: number; sceneScore: number | null; createdAt: string }
export interface LibraryStatus { videos: Video[]; instructionals: Instructional[] }
export interface ProcessingLogEntry { at: string; videoId?: string; message: string }
export interface ProcessingJob { id: string; videoId: string; status: JobStatus; stage: ProcessingStage; attempt: number; progress: number | null; processedMs: number | null; totalMs: number | null; startedAt: string | null; finishedAt: string | null; lastActivityAt: string; errorCode: string | null; errorMessage: string | null; logPath: string }
export interface ProcessingEvent { id: string; jobId: string; at: string; type: ProcessingEventType; stage: ProcessingStage | null; progress: number | null; processedMs: number | null; message: string | null }
export interface FolderImport { instructional: Instructional; videos: Video[]; ignored: string[] }
export interface FolderImportPreview { folder: string; title: string; coverPath: string | null; videoCount: number | null }
export type FolderImportStatus = 'queued' | 'running' | 'paused' | 'failed' | 'completed'
export type FolderImportStage = 'queued' | 'scanning' | 'validating' | 'completed'
export type FolderImportItemKind = 'pending' | 'video' | 'image' | 'ignored'
export interface FolderImportJob {
  id: string; folder: string; instructionalId: string; title: string; status: FolderImportStatus; stage: FolderImportStage
  discoveredFiles: number; completedFiles: number; videoFiles: number; ignoredFiles: number; error: string | null
  createdAt: string; updatedAt: string
}
export interface ImportQueueHealth { active: FolderImportJob | null; queued: number; paused: number; failed: number }
export interface FolderImportItem {
  id: string; importId: string; path: string; size: number; mtimeMs: number; kind: FolderImportItemKind
  width: number | null; height: number | null; videoId: string | null; createdAt: string; updatedAt: string
}
export interface MediaSelection { videoPaths: string[]; imagePaths: string[]; coverPath: string | null; ignored: string[] }

export interface QuizOption { id: string; ordinal: number; text: string }
export interface QuizQuestion { id: string; ordinal: number; prompt: string; options: QuizOption[] }
export interface QuizSummary {
  id: string; title: string; topic: string; learningGoal: string; questionCount: number
  model: string; promptVersion: string; createdAt: string; updatedAt: string
  attemptCount: number; bestScore: number | null; latestScore: number | null; inProgressAttemptId: string | null
}
export interface QuizDetail { quiz: QuizSummary; questions: QuizQuestion[] }
export interface QuizAnswerFeedback {
  questionId: string; selectedOptionId: string; correctOptionId: string; correct: boolean
  explanation: string; citation: Citation; submittedAt: string
}
export interface QuizAttempt {
  id: string; quizId: string; status: 'in_progress' | 'completed'; score: number | null; total: number
  startedAt: string; completedAt: string | null; answers: QuizAnswerFeedback[]
}
export interface QuizGenerationInput { topic: string; learningGoal: string; questionCount: number }
export type QuizGenerationResult =
  | { feasible: false; reason: string; suggestedGoals: string[] }
  | { feasible: true; quiz: QuizDetail }
export interface QuizGenerationEvent { status: string }

/**
 * The auto-updater (src/main/updater.ts). `install` builds download updates and install them on
 * restart; `notify` builds (unsigned Mac builds, which macOS will not let update themselves) only
 * say that a new version is out and open its download page.
 */
export interface UpdateStatus { state: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'; mode: 'install' | 'notify'; version?: string; percent?: number; url?: string; error?: string }
export interface AppStatus { update: UpdateStatus | null }

/** Sharing which days Rolla is opened with the Rolla team (src/main/use-sharing.ts). */
export type SharingStatus = {
  /** This copy has a server to share with. */
  available: boolean
  /** The person's answer; null until they give one, which counts as no. */
  share: boolean | null
}
export interface RollaApi {
  app: { status(): Promise<AppStatus>; onStatus(listener: (status: AppStatus) => void): () => void; installUpdate(): Promise<void>; openUpdatePage(): Promise<void> }
  library: { list(): Promise<LibraryStatus>; inspections(videoIds?: string[]): Promise<VideoInspection[]>; createInstructional(title: string, coverPath?: string | null): Promise<Instructional>; deleteInstructional(id: string): Promise<boolean>; addVideos(instructionalId: string): Promise<Video[]>; chooseImportItems(): Promise<string[]>; importFiles(instructionalId: string, paths: string[]): Promise<Video[]>; inspectFiles(paths: string[]): Promise<MediaSelection>; previewFolders(paths: string[]): Promise<FolderImportPreview[]>; queueFolders(folders: Array<{ folder: string; title: string }>): Promise<FolderImportJob[]>; imports(): Promise<FolderImportJob[]>; queueHealth(): Promise<ImportQueueHealth>; resumeImports(id?: string): Promise<ImportQueueHealth>; retry(videoId: string): Promise<void>; cancel(videoId: string): Promise<void>; refreshTerminology(instructionalId?: string): Promise<number>; setCover(instructionalId: string): Promise<boolean>; jobs(videoId?: string): Promise<ProcessingJob[]>; jobEvents(jobId: string): Promise<ProcessingEvent[]>; logs(): Promise<ProcessingLogEntry[]>; logPath(): Promise<string>; terminologyReview(videoId: string): Promise<TerminologyReviewItem[]>; reviewTerminology(id: string, status: 'accepted'|'rejected', termId?: string): Promise<boolean>; /** Instructionals or videos were added, changed or deleted: list() has the library as it is now. */ onChanged(listener: () => void): () => void; onProgress(listener: (video: Video) => void): () => void; onJobEvent(listener: (event: ProcessingEvent) => void): () => void; onImport(listener: (job: FolderImportJob) => void): () => void }
  files: { path(file: File): string }
  /** Questions the main process asks, shown in Rolla's own dialog (src/renderer/src/question-host.tsx). */
  questions: { waiting(): Promise<PendingQuestion[]>; answer(id: string, yes: boolean): Promise<void>; onAsk(listener: (question: PendingQuestion) => void): () => void }
  sessions: { list(): Promise<ChatSession[]>; anyAsked(): Promise<boolean>; create(title?: string): Promise<ChatSession>; start(firstPrompt: string): Promise<ChatSession>; forInstructional(instructionalId: string): Promise<ChatSession>; delete(id: string): Promise<boolean>; clear(id: string): Promise<void>; messages(sessionId: string): Promise<ChatMessage[]>; turns(sessionId: string): Promise<AnalysisTurn[]>; audit(turnId: string): Promise<AnalysisToolCall[]>; send(sessionId: string, text: string, retry?: boolean, context?: WatchContext | null): Promise<void>; onEvent(listener: (event: AnalysisEvent) => void): () => void }
  quizzes: { list(): Promise<QuizSummary[]>; get(id: string): Promise<QuizDetail | null>; generate(input: QuizGenerationInput): Promise<QuizGenerationResult>; startAttempt(quizId: string): Promise<QuizAttempt>; submitAnswer(attemptId: string, questionId: string, optionId: string): Promise<QuizAnswerFeedback>; attempts(quizId: string): Promise<QuizAttempt[]>; getAttempt(id: string): Promise<QuizAttempt | null>; onGenerationEvent(listener: (event: QuizGenerationEvent) => void): () => void }
  /** Taking a flow chart out of the app. */
  diagrams: { /** The instructionals these videos are from: "From The Double Guard Pull System by Tommi Pulkkanen". */ credit(videoIds: string[]): Promise<string>; /** Asks where to save a chart's printouts, and gives their paths. */ exportChartPages(title: string, printouts: ChartPrintout[]): Promise<string[] | null>; /** Asks where to save the chart as a picture, and gives its path. `videoIds` are the videos its clips are from, for the line that credits them. */ savePicture(title: string, svg: string, videoIds: string[]): Promise<string | null>; /** Open a file saved here since the app started, or show it in its folder. */ openFile(path: string): Promise<void>; revealFile(path: string): Promise<void> }
  /** The disclaimer people agree to before first use; onOpen is Licence and Disclaimer in Rolla's menus. */
  legal: { status(): Promise<{ accepted: boolean; acceptedAt: string | null }>; accept(): Promise<void>; quit(): Promise<void>; onOpen(listener: () => void): () => void }
  community: { sendFeedback(message: string, email: string): Promise<void>; openDiscord(): Promise<void>; crashReports: { /** Reports were on when the window opened, so the page sends its errors too. */ active: boolean }; sharing: { status(): Promise<SharingStatus>; answer(share: boolean): Promise<SharingStatus> } }
  settings: { hasApiKey(): Promise<boolean>; keyStatus(): Promise<ApiKeyStatus>; refreshKey(): Promise<ApiKeyStatus>; openBilling(): Promise<void>; creditStatus(): Promise<CreditStatus>; refreshCredit(): Promise<CreditStatus>; askForPlan(): Promise<void>; requestSignInCode(email: string): Promise<void>; signIn(email: string, code: string): Promise<CreditStatus>; /** Whether nobody else has this handle. */ handleFree(handle: string): Promise<boolean>; setHandle(handle: string): Promise<CreditStatus>; signOut(): Promise<CreditStatus>; deleteAccount(): Promise<CreditStatus>; onCreditStatus(listener: (status: CreditStatus) => void): () => void; onKeyStatus(listener: (status: ApiKeyStatus) => void): () => void; saveApiKey(value: string): Promise<ApiKeyCheck>; removeApiKey(): Promise<ApiKeyStatus>; checkApiKey(value?: string): Promise<ApiKeyCheck> }
  /** Making an instructional's flow chart (src/shared/agent-chart.ts). A finished one is in its Flowcharts tab. */
  chartMaker: {
    making(instructionalId: string): Promise<import('./agent-chart').ChartMaking>
    /** Every instructional whose chart is being made, or is stuck. */
    makingAll(): Promise<import('./agent-chart').ChartMaking[]>
    make(instructionalId: string): Promise<import('./agent-chart').ChartMaking>
    resume(instructionalId: string): Promise<import('./agent-chart').ChartMaking>
    stop(instructionalId: string): Promise<import('./agent-chart').ChartMaking>
    /** The finished ones, the newest first. */
    charts(instructionalId: string): Promise<import('./agent-chart').KeptChart[]>
    remove(chartId: string): Promise<void>
    onMaking(listener: (making: import('./agent-chart').ChartMaking) => void): () => void
  }
  chapters: {
    forInstructional(instructionalId: string): Promise<VideoChapter[]>
    /** Where making an instructional's missing chapters stands (src/shared/chapter-maker.ts). */
    making(instructionalId: string): Promise<ChapterMaking>
    /** The same for one that is being opened, which begins its chapters if they waited for that. */
    opened(instructionalId: string): Promise<ChapterMaking>
    /** The box for chapters where instructionals are added; null while Rolla starts. */
    autoChoice(): Promise<AutoChapterChoice | null>
    setAuto(on: boolean): Promise<AutoChapterChoice | null>
    /** Every instructional whose chapters are being made, or are stuck. */
    makingAll(): Promise<ChapterMaking[]>
    /** Starts on its long videos without chapters. Paused at once, and saved, when nothing can pay yet. */
    make(instructionalId: string): Promise<ChapterMaking>
    resume(instructionalId: string): Promise<ChapterMaking>
    stop(instructionalId: string): Promise<ChapterMaking>
    onMaking(listener: (making: ChapterMaking) => void): () => void
  }
  /** The Flowcharts tab at the top of the app. */
  myCharts: import('./my-chart').MyChartsApi
  labels: { library(): Promise<LabelLibrary>; set(instructionalId: string, labelId: string, applied: boolean): Promise<LabelLibrary>; create(input: LabelInput): Promise<LabelDefinition>; update(id: string, patch: { name?: string; description?: string }): Promise<LabelDefinition>; delete(id: string): Promise<boolean>; relabel(): Promise<LabelLibrary>; onChanged(listener: () => void): () => void }
  fanatics: FanaticsApi
  youtube: YouTubeApi
  /** The store catalogue, for store cards in chat (src/main/store-catalog.ts). */
  catalog: { products(keys: string[]): Promise<StoreProductView[]>; open(key: string): Promise<void>; status(): Promise<StoreCatalogStatus> }
  media: { fileStates(videoIds: string[], download?: string[]): Promise<Record<string, VideoFileState>>; sourceUrl(videoId: string): Promise<string | null>; reveal(videoId: string): Promise<void>; play(videoId: string): Promise<void>; snippet(videoId: string, startMs: number, endMs: number): Promise<string | null>; statePreview(videoId: string, startMs: number, endMs: number): Promise<string | null>; frame(videoId: string, timestampMs: number): Promise<string | null>; citationCues(videoId: string, startMs: number, endMs: number): Promise<CitationCue[]>; subtitles(videoId: string): Promise<CitationCue[]> }
  /** What has been watched of each video in the player, in milliseconds. */
  watch: {
    record(videoId: string, startMs: number, endMs: number): Promise<{ total: number; ranges: Array<[number, number]> }>
    watched(): Promise<Record<string, number>>
    clear(instructionalId: string): Promise<void>
    ranges(instructionalId: string): Promise<Record<string, Array<[number, number]>>>
    marks(instructionalId: string): Promise<ChapterMark[]>
    setMark(videoId: string, startMs: number, patch: { favourite?: boolean; viewed?: boolean | null }): Promise<ChapterMark>
    favourites(): Promise<string[]>
    setFavourite(instructionalId: string, favourite: boolean): Promise<void>
    /** Where an instructional was left off, on this computer or a phone. */
    place(instructionalId: string): Promise<WatchPlace | null>
    places(): Promise<Record<string, WatchPlace>>
    /** What was watched and what is like it, for the Home view. */
    personal(): Promise<PersonalLibrary>
    setPlace(instructionalId: string, videoId: string, positionMs: number): Promise<WatchPlace>
    /** Places this window kept before they were shared; each is saved only where none is yet. Returns how many were. */
    importPlaces(places: Array<{ instructionalId: string; videoId: string; positionMs: number; savedAt?: number }>): Promise<number>
    preferences(): Promise<PlayerPreferences>
    setPreferences(patch: Partial<PlayerPreferences>): Promise<PlayerPreferences>
    /** Settings this window kept before they were shared; saved only if none are yet. */
    importPreferences(patch: Partial<PlayerPreferences>): Promise<PlayerPreferences>
    /** A phone changed the shared watch state. */
    onChanged(listener: (change: WatchChange) => void): () => void
  }
  /** Quizzes while watching (src/shared/watch-quiz.ts). Changes arrive through watch.onChanged, as "quiz". */
  watchQuiz: {
    setting(instructionalId: string): Promise<WatchQuizSetting>
    setSetting(instructionalId: string, patch: Partial<WatchQuizSetting>): Promise<WatchQuizSetting>
    /** A video's questions as they stand; the first call has them written in the background. */
    video(videoId: string): Promise<WatchQuizVideo>
    /** Saves an answer; choice null is a skipped question. */
    answer(questionId: string, choice: number | null): Promise<{ result: WatchQuizResult }>
    results(instructionalId: string): Promise<WatchQuizResults>
    /** Every instructional with answers given while watching, the latest answered first. */
    overview(): Promise<WatchQuizOverview[]>
  }
  /** Watching the library from a phone (src/main/phone-viewer.ts). */
  phone: {
    status(): Promise<PhoneViewerStatus>
    setEnabled(enabled: boolean): Promise<PhoneViewerStatus>
    /** Opens Rolla as the person logs in and keeps the computer awake, or does neither. */
    setAlwaysReachable(on: boolean): Promise<PhoneViewerStatus>
    /** Makes a code for another device, which it is listed with until it is used. */
    addDevice(device: DeviceSettings): Promise<PendingDevice>
    /** Changes a device's name, and whether it shares progress, also of one that hasn't connected yet. */
    editDevice(id: string, device: DeviceSettings): Promise<PhoneViewerStatus>
    /** Removes a device, or ends the code of one that hasn't connected yet. */
    removeDevice(id: string): Promise<PhoneViewerStatus>
    /** The person saw that this phone signed in. */
    noticed(id: string): Promise<PhoneViewerStatus>
    /** Forgets every phone, those paired by an older Rolla's link too. */
    resetPairing(): Promise<PhoneViewerStatus>
    /** Asks the phone server which stores the phone app is in; a change comes through onStatus. */
    refreshApps(): Promise<PhoneViewerStatus>
    onStatus(listener: (status: PhoneViewerStatus) => void): () => void
  }
}

// ---------- Phone viewing ----------

/** How a phone is connected to this computer: on the same network, directly over the internet, or through a relay. */
export type PhoneRouteKind = 'local-network' | 'direct' | 'relay' | 'unknown'
/** One phone's connection. device: which phone it is, or null for one paired by an older Rolla's link. cause: why it couldn't connect, once it has failed. watching: a video is playing on it. */
export interface PhoneConnection { id: string; device: string | null; state: string; route: PhoneRouteKind; rttMs: number | null; cause: FailureCause | null; watching: boolean }
/** What the person says of a device. shares: whether what is watched, starred and answered on it is shared with this computer. Otherwise it keeps its own, and can change nothing here. */
export interface DeviceSettings { name: string; shares: boolean }
/** A phone that may connect to this computer. canKeepOwn: whether the app on it is new enough to keep its own progress. unseen: it signed in, and the person has not been shown that yet. Times in ms since 1970. */
export interface PhoneDevice extends DeviceSettings { id: string; kind: PhoneKind; pairedAt: number; lastSeenAt: number | null; canKeepOwn: boolean; unseen: boolean }
/** A device that was added and hasn't connected yet. It keeps its id when it does. link: what its QR code holds. */
export interface PendingDevice extends DeviceSettings { id: string; code: string; link: string; expiresAt: number }
/** What the hidden phone connection page reports. */
export interface PhoneHostReport { /** needs-account: the phone server wants the computer's owner signed in to Rolla first. */ signaling: 'connecting' | 'online' | 'offline' | 'needs-account'; phones: PhoneConnection[]; error: string | null }
export interface PhoneViewerStatus {
  /** Whether this build knows a phone server. */
  available: boolean
  /** The phone server's page, which sends a phone to its store. */
  page: string | null
  /** The phone app's pages in the stores, as far as Rolla has heard. */
  apps: PhoneApps
  enabled: boolean
  /** Whether someone has to sign up, or in, before phones can connect. Paired phones are kept meanwhile. */
  needsAccount: boolean
  /** Whether Rolla opens as the person logs in, and keeps the computer from sleeping, while phone viewing is on. */
  alwaysReachable: boolean
  /** The email address a phone signs in with, or null while it isn't known. */
  email: string | null
  /** Whether this copy of Rolla can have the computer open it at login. The Microsoft Store's, and one run from source, can't. */
  canOpenAtLogin: boolean
  /** Whether the computer is kept awake the whole time phone viewing is on, and not only while a phone plays something. */
  keepsAwake: boolean
  /** The latest first. */
  devices: PhoneDevice[]
  /** Those that haven't used their code yet. */
  pending: PendingDevice[]
  /** Whether phones paired by the link of Rolla 0.3.6 or older may still connect. */
  sharedLink: boolean
  signaling: PhoneHostReport['signaling'] | 'off'
  phones: PhoneConnection[]
  error: string | null
}
/** What the hidden phone connection page needs to start. room: where phones without a room of their own find this computer. session: the Rolla account's, or null while signed out or where there are no accounts. */
export interface PhoneHostConfig { phoneUrl: string; session: string | null; room: string; platform: HostPlatform }
/** A code a phone may come with now. token: what a phone that scanned it signs with. */
export interface PhoneHostCode { code: string; token: string; expiresAt: number }
/** Who wants a video or picture: a phone that is connected, null for one paired through an older Rolla's link, or someone looking at what this code opens. */
export type PhoneAsker = { device: string | null } | { code: string }
/** The hidden phone connection page's bridge to Rolla (src/preload/phone-host.ts). What a phone said goes through unchecked: Rolla checks it. */
export interface PhoneHostApi {
  config(): Promise<PhoneHostConfig | null>
  report(report: PhoneHostReport): Promise<void>
  /** device: the phone that asks, or null for one paired through an older Rolla's link. */
  rpc(device: string | null, method: string, params: unknown): Promise<unknown>
  /** A phone's key and whether it shares progress, or null if this computer doesn't know the phone (any more). */
  access(device: unknown): Promise<{ key: string; shares: boolean } | null>
  /** The rooms of devices that have one of their own, to wait in. */
  deviceRooms(): Promise<string[]>
  onDeviceRooms(listener: (rooms: string[]) => void): () => void
  /** Removed devices' rooms, which are to be told that they have ended, and when there is another. */
  endedRooms(): Promise<string[]>
  onEndedRooms(listener: (rooms: string[]) => void): () => void
  /** This one was told. */
  roomEnded(room: string): Promise<void>
  codes(): Promise<PhoneHostCode[]>
  onCodes(listener: (codes: PhoneHostCode[]) => void): () => void
  /** Lets in a phone signed in to this computer's account. session: what the accounts server calls its sign-in, by the phone server's word. device: which phone it says it is, when it was let in before, and proved: whether it showed that with its key. */
  signedIn(phone: { name: string; kind: PhoneKind; session: string; device: string | null; proved: boolean }): Promise<PairingResult>
  /** The sign-ins of phones that were removed, for the account's room to hang up on, and when there is another. */
  endedSessions(): Promise<string[]>
  onEndedSessions(listener: (sessions: string[]) => void): () => void
  /** What a code opens, for the phone to show before it connects. Null: the code has ended. */
  offer(code: string): Promise<CodeOffer | null>
  /** Lets in a phone with a code. older: its app is from before codes were made for one device each. */
  accept(phone: { code: string; kind: PhoneKind; older: boolean }): Promise<PairingResult>
  /** A phone signed out of the account or deleted it, or another computer removed one: look what is left of it here. */
  accountTouched(): Promise<void>
  /** The computer goes to sleep, or Rolla closes, or is back (null): the phones' rooms are to be told. signed-out: the account's room is left. forgotten: every phone was unpaired, and all rooms are. */
  onAway(listener: (reason: Exclude<AwayReason, 'offline'> | 'signed-out' | 'forgotten' | null) => void): () => void
  /** They were told. */
  awayTold(): Promise<void>
  /** End a phone's connections: it was removed, or is to hear when it connects again that it now shares progress, or no longer does. */
  onHangUp(listener: (device: string) => void): () => void
  /** Opens a video or cover. A video says where it really starts and at what quality, which may differ from what was asked. */
  open(asker: PhoneAsker, request: { kind: 'play'; videoId: string; startMs: number; quality?: PlaybackQuality } | { kind: 'cover'; instructionalId: string } | { kind: 'still'; videoId: string; atMs: number } | ({ kind: 'preview'; videoId: string } & PreviewRequest)): Promise<{ id: number; startMs?: number; quality?: PlaybackQuality } | { error: string; retryAfterMs?: number }>
  read(id: number): Promise<Uint8Array | null>
  close(id: number): Promise<void>
  /** The shared watch state changed, here or on a phone: tell every phone. */
  onChanged(listener: (change: WatchChange) => void): () => void
}
