import type { DiagramGraph, DiagramKind } from './diagram'
export type { DiagramGraph, DiagramKind, DiagramNode, DiagramTransition } from './diagram'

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
export interface Citation { id?: string; kind?: CitationKind; videoId: string; startMs: number; endMs: number; excerpt: string; label?: string; framePath?: string | null }
export interface CitationCue { startMs: number; endMs: number; text: string }
export type DiagramStatus = 'ready' | 'generating' | 'failed'
export interface Diagram { id: string; sessionId: string | null; title: string; kind: DiagramKind; instructionalIds: string[]; prompt: string; graph: DiagramGraph | null; status: DiagramStatus; error: string | null; createdAt: string; updatedAt: string }
export interface DiagramAnnotation { id: string; diagramId: string; nodeId: string; text: string; pinned: boolean; label: string | null; parentId: string | null; needsReview: boolean; createdAt: string; updatedAt: string }
import type { AnalysisModel, ReasoningEffort } from './models'
export type { AnalysisModel, ReasoningEffort } from './models'
export interface ApiKeyCheck { ok: boolean; message: string; missingModels: string[] }
export interface ChatMessage { id: string; sessionId: string; role: 'user' | 'assistant' | 'system'; text: string; citations: Citation[]; legacyUnverified?: boolean; createdAt: string }
export interface ChatSession { id: string; title: string; createdAt: string; updatedAt: string }
export interface AnalysisEvent { type: 'delta' | 'replace' | 'tool' | 'complete' | 'error'; text?: string; message?: ChatMessage }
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

export interface RollaApi {
  library: { list(): Promise<LibraryStatus>; inspections(videoIds?: string[]): Promise<VideoInspection[]>; createInstructional(title: string, coverPath?: string | null): Promise<Instructional>; deleteInstructional(id: string): Promise<boolean>; addVideos(instructionalId: string): Promise<Video[]>; chooseImportItems(): Promise<string[]>; importFiles(instructionalId: string, paths: string[]): Promise<Video[]>; inspectFiles(paths: string[]): Promise<MediaSelection>; previewFolders(paths: string[]): Promise<FolderImportPreview[]>; queueFolders(folders: Array<{ folder: string; title: string }>): Promise<FolderImportJob[]>; imports(): Promise<FolderImportJob[]>; queueHealth(): Promise<ImportQueueHealth>; resumeImports(): Promise<ImportQueueHealth>; retry(videoId: string): Promise<void>; cancel(videoId: string): Promise<void>; refreshTerminology(): Promise<number>; jobs(videoId?: string): Promise<ProcessingJob[]>; jobEvents(jobId: string): Promise<ProcessingEvent[]>; logs(): Promise<ProcessingLogEntry[]>; logPath(): Promise<string>; terminologyReview(videoId: string): Promise<TerminologyReviewItem[]>; reviewTerminology(id: string, status: 'accepted'|'rejected', termId?: string): Promise<boolean>; onProgress(listener: (video: Video) => void): () => void; onJobEvent(listener: (event: ProcessingEvent) => void): () => void; onImport(listener: (job: FolderImportJob) => void): () => void }
  files: { path(file: File): string }
  sessions: { list(): Promise<ChatSession[]>; create(title?: string): Promise<ChatSession>; start(firstPrompt: string): Promise<ChatSession>; delete(id: string): Promise<boolean>; messages(sessionId: string): Promise<ChatMessage[]>; turns(sessionId: string): Promise<AnalysisTurn[]>; audit(turnId: string): Promise<AnalysisToolCall[]>; send(sessionId: string, text: string, model?: AnalysisModel, effort?: ReasoningEffort): Promise<void>; onEvent(listener: (event: AnalysisEvent) => void): () => void }
  quizzes: { list(): Promise<QuizSummary[]>; get(id: string): Promise<QuizDetail | null>; generate(input: QuizGenerationInput): Promise<QuizGenerationResult>; startAttempt(quizId: string): Promise<QuizAttempt>; submitAnswer(attemptId: string, questionId: string, optionId: string): Promise<QuizAnswerFeedback>; attempts(quizId: string): Promise<QuizAttempt[]>; getAttempt(id: string): Promise<QuizAttempt | null>; onGenerationEvent(listener: (event: QuizGenerationEvent) => void): () => void }
  diagrams: { list(sessionId?: string): Promise<Diagram[]>; get(id: string): Promise<{ diagram: Diagram; annotations: DiagramAnnotation[] } | null>; create(input: { sessionId: string; title: string; kind: DiagramKind; instructionalIds: string[]; prompt: string; model?: AnalysisModel; effort?: ReasoningEffort }): Promise<Diagram>; revise(id: string, prompt: string, model?: AnalysisModel, effort?: ReasoningEffort): Promise<Diagram>; delete(id: string): Promise<boolean>; saveAnnotation(input: Omit<DiagramAnnotation, 'id'|'createdAt'|'updatedAt'> & { id?: string }): Promise<DiagramAnnotation>; deleteAnnotation(id: string): Promise<boolean>; exportPdf(id: string): Promise<string | null> }
  settings: { hasApiKey(): Promise<boolean>; saveApiKey(value: string): Promise<void>; checkApiKey(value?: string): Promise<ApiKeyCheck> }
  media: { sourceUrl(videoId: string): Promise<string | null>; reveal(videoId: string): Promise<void>; play(videoId: string): Promise<void>; snippet(videoId: string, startMs: number, endMs: number): Promise<string | null>; statePreview(videoId: string, startMs: number, endMs: number): Promise<string | null>; frame(videoId: string, timestampMs: number): Promise<string | null>; citationCues(videoId: string, startMs: number, endMs: number): Promise<CitationCue[]> }
}
