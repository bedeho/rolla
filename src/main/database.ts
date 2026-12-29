import Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { quizResult, type QuizAnswerRow, type WatchQuizMode, type WatchQuizQuestion, type WatchQuizResult, type WatchQuizSetting, type WatchQuizStatus } from '../shared/watch-quiz'
import type { WatchQuizDraft } from '../shared/watch-quiz-draft'
import { mkdirSync } from 'node:fs'
import { dirname, sep } from 'node:path'
import { RE2 } from 're2-wasm'
import type { AnalysisToolCall, AnalysisTurn, ChapterMark, ChatMessage, ChatSession, Citation, FolderImportItem, FolderImportItemKind, FolderImportJob, FolderImportStage, FolderImportStatus, Instructional, JobStatus, ProcessingEvent, ProcessingEventType, ProcessingJob, ProcessingStage, QuizAnswerFeedback, QuizAttempt, QuizDetail, QuizQuestion, QuizSummary, TranscriptCatalogueItem, TranscriptOrigin, TranscriptReadPage, TranscriptSearchPage, TranscriptSegment, Video, VideoChapter, VideoInspection, VisualFrame, WatchPlace } from '../shared/types'
import type { YouTubeFailure, YouTubeSource } from '../shared/youtube'
import type { Diagram, DiagramAnnotation, DiagramGraph, DiagramStatus, TerminologyReviewItem } from '../shared/types'
import { validateDiagramGraph } from '../shared/diagram'
import { BJJ_TERMS, findTermMatches, TERMINOLOGY_VERSION, expandBjjQuery } from '../shared/terminology'
import { VIDEO_CHAPTERS_SQL } from './chapters'
import { MADE_CHAPTERS, type ChapterVideoStatus } from '../shared/chapter-maker'
import type { InstructionalMap } from '../shared/instructional-map'
import type { FlowChartResult } from '../shared/flow-chart-answer'
import type { LabelAssignment, LabelDefinition, LabelInput, LabelKind } from '../shared/labels'
import { SHORT_REF } from './source-ids'
import { CHART_FENCE, chartsIn, readChart, type KeptChart, type ShownChart } from '../shared/agent-chart'
import { EARLY_MS, PASSED_MS } from '../shared/watch-path'
import { addWatchRange, parseWatchRanges, watchedTotal, type WatchRange } from '../shared/watch-ranges'

const now = () => new Date().toISOString()
/** `status` is 'downloading', 'failed', 'imported' or 'linked'; `error` holds a FanaticsFailure as JSON. */
/** A YouTube playlist or video in the library; `folder` is its folder's name in the downloads folder, `covers` its cover's addresses. */
export interface YouTubeImportRow { id: string; instructionalId: string; source: YouTubeSource; sourceId: string; title: string; folder: string; covers: string[] }
/** `skipped`: left out by hand, by cancelling or dismissing. `downloader` is the yt-dlp version that failed. */
export type YouTubeItemStatus = 'queued' | 'done' | 'failed' | 'skipped'
export interface YouTubeItemRow { importId: string; youtubeId: string; position: number; title: string; durationMs: number | null; status: YouTubeItemStatus; problem: YouTubeFailure | null; downloader: string | null; videoId: string | null }
/** One video whose chapters are being made. attempts counts requests sent for it; paidBy is null until the first. */
export interface ChapterJobRow { videoId: string; instructionalId: string; status: ChapterVideoStatus; attempts: number; detail: string | null; paidBy: 'own-key' | 'credit' | null }
/** A flow chart being made, or that could not be. Its run is kept in a file beside (src/main/chart-maker.ts). */
export interface ChartJobRow { instructionalId: string; status: 'waiting' | 'working' | 'failed'; attempts: number; detail: string | null; paidBy: 'own-key' | 'credit' | null }
/** A chart someone made their own. `cover` names a file (src/main/my-charts.ts), and `chart` is a ShownChart as JSON. */
export interface MyChartRow { id: string; name: string; chart: string; cover: string | null; origin: string | null; labelIds: string[]; createdAt: string; updatedAt: string }
/** An answer or a saved diagram with charts in its text; `from` is its conversation's or its own title. */
export interface ChartText { kind: 'message' | 'diagram'; id: string; text: string; citations: Citation[]; from: string; createdAt: string }
export interface FanaticsLinkRow { productId: string; instructionalId: string | null; title: string; status: string; error: string | null; updatedAt: string }
// Per-transcript totals, stored on the transcripts row so the source catalogue
// does not rescan every segment in the library each time a tool runs.
const TRANSCRIPT_TOTALS_SQL = `UPDATE transcripts SET
  segment_count=(SELECT count(*) FROM transcript_segments s WHERE s.video_id=transcripts.video_id),
  word_count=(SELECT coalesce(sum(length(trim(s.text)) - length(replace(trim(s.text), ' ', '')) + CASE WHEN length(trim(s.text)) > 0 THEN 1 ELSE 0 END), 0) FROM transcript_segments s WHERE s.video_id=transcripts.video_id),
  span_ms=(SELECT coalesce(sum(max(0, s.end_ms - s.start_ms)), 0) FROM transcript_segments s WHERE s.video_id=transcripts.video_id)`
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

type TranscriptSearchMode = 'fts' | 'regex'
// `scope` is a hash of the searched videos. Carrying the IDs themselves made a
// cursor for a whole-library search over 100,000 characters long.
type SearchCursor = { query: string; matchMode: TranscriptSearchMode; scope: string; videoIndex: number; offset: number }
const searchScope = (videoIds: string[]) => createHash('sha256').update(videoIds.join('\u0000')).digest('base64url').slice(0, 16)
type ReadCursor = { videoId: string; endMs: number | null; lastStartMs: number; lastId: string }
const cursor = (value: SearchCursor | ReadCursor) => Buffer.from(JSON.stringify(value)).toString('base64url')
function decodeCursor<T>(value: string): T {
  try { return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as T }
  catch { throw new Error('This continuation cursor is invalid.') }
}
export interface QuizDraftQuestion {
  prompt: string
  choices: Array<{ text: string; correct: boolean }>
  explanation: string
  citation: Citation
}
export interface QuizDraft {
  title: string; topic: string; learningGoal: string; questionCount: number
  model: string; promptVersion: string; questions: QuizDraftQuestion[]
}
export class AppDatabase {
  private db: Database.Database
  /** How many times labels were changed since Rolla started; see labelsVersion. */
  private labelChanges = 0
  /** @param onLibraryChange Told after instructionals or videos were added, changed or deleted, once however many were. */
  constructor(file: string, onLibraryChange?: () => void) {
    mkdirSync(dirname(file), { recursive: true }); this.db = new Database(file); this.db.pragma('journal_mode = WAL'); this.migrate()
    if (onLibraryChange) this.watchLibrary(onLibraryChange)
  }
  /** SQLite itself reports each write to the library's tables, so no code that makes one can forget to. The triggers are temporary: they are never saved in the file. */
  private watchLibrary(changed: () => void): void {
    let told = false
    this.db.function('library_changed', () => {
      // Told once the write, and the transaction it may be part of, is over.
      if (!told) { told = true; setImmediate(() => { told = false; changed() }) }
      return null
    })
    for (const table of ['instructionals', 'videos']) {
      for (const write of ['INSERT', 'UPDATE', 'DELETE']) this.db.exec(`CREATE TEMP TRIGGER ${table}_${write.toLowerCase()}_told AFTER ${write} ON main.${table} BEGIN SELECT library_changed(); END`)
    }
  }
  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS instructionals (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, instructional_id TEXT NOT NULL, title TEXT NOT NULL, source_path TEXT NOT NULL, source_size INTEGER NOT NULL, source_mtime_ms INTEGER NOT NULL, duration_ms INTEGER, availability TEXT NOT NULL, stage TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0, error TEXT, transcript_origin TEXT, poster_path TEXT, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS video_aliases (id TEXT PRIMARY KEY, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS transcripts (id TEXT PRIMARY KEY, video_id TEXT NOT NULL UNIQUE, origin TEXT NOT NULL, language TEXT, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS transcript_segments (id TEXT PRIMARY KEY, transcript_id TEXT NOT NULL, video_id TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, text TEXT NOT NULL, language TEXT);
      CREATE INDEX IF NOT EXISTS transcript_segments_video_time_idx ON transcript_segments(video_id, start_ms);
      CREATE TABLE IF NOT EXISTS transcript_term_mentions (id TEXT PRIMARY KEY, segment_id TEXT NOT NULL, video_id TEXT NOT NULL, term_id TEXT NOT NULL, start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL, matched_text TEXT NOT NULL, method TEXT NOT NULL, confidence REAL NOT NULL, status TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT, created_at TEXT NOT NULL, UNIQUE(segment_id, term_id, start_offset, end_offset));
      CREATE INDEX IF NOT EXISTS transcript_term_mentions_video_idx ON transcript_term_mentions(video_id, status);
      CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts USING fts5(text, video_id UNINDEXED, segment_id UNINDEXED);
      CREATE TABLE IF NOT EXISTS derivatives (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL, start_ms INTEGER, end_ms INTEGER, created_at TEXT NOT NULL, UNIQUE(video_id, kind, start_ms, end_ms));
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, instructional_ids TEXT NOT NULL, conversation_id TEXT, response_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, citations TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS analysis_turns (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL, status TEXT NOT NULL, model TEXT NOT NULL, prompt_version TEXT NOT NULL, response_id TEXT, input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER, retained_tokens INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER, error TEXT, created_at TEXT NOT NULL, completed_at TEXT);
      CREATE INDEX IF NOT EXISTS analysis_turns_session_idx ON analysis_turns(session_id, ordinal);
      CREATE TABLE IF NOT EXISTS analysis_tool_calls (id TEXT PRIMARY KEY, turn_id TEXT NOT NULL, sequence INTEGER NOT NULL, name TEXT NOT NULL, arguments TEXT NOT NULL, result_summary TEXT NOT NULL, evidence_ids TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL, latency_ms INTEGER, error TEXT, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS analysis_tool_calls_turn_idx ON analysis_tool_calls(turn_id, sequence);
      CREATE TABLE IF NOT EXISTS visual_frames (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, timestamp_ms INTEGER NOT NULL, path TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, fingerprint TEXT NOT NULL, version INTEGER NOT NULL, scene_score REAL, created_at TEXT NOT NULL, UNIQUE(video_id, timestamp_ms, version));
      CREATE INDEX IF NOT EXISTS visual_frames_video_idx ON visual_frames(video_id, timestamp_ms);
      CREATE TABLE IF NOT EXISTS processing_jobs (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, status TEXT NOT NULL, stage TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, progress REAL, processed_ms INTEGER, total_ms INTEGER, started_at TEXT, finished_at TEXT, last_activity_at TEXT NOT NULL, error_code TEXT, error_message TEXT, log_path TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS processing_jobs_video_idx ON processing_jobs(video_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS processing_events (id TEXT PRIMARY KEY, job_id TEXT NOT NULL, at TEXT NOT NULL, type TEXT NOT NULL, stage TEXT, progress REAL, processed_ms INTEGER, message TEXT);
      CREATE INDEX IF NOT EXISTS processing_events_job_idx ON processing_events(job_id, at);
      CREATE TABLE IF NOT EXISTS folder_import_jobs (id TEXT PRIMARY KEY, folder TEXT NOT NULL, instructional_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, stage TEXT NOT NULL, discovered_files INTEGER NOT NULL DEFAULT 0, completed_files INTEGER NOT NULL DEFAULT 0, video_files INTEGER NOT NULL DEFAULT 0, ignored_files INTEGER NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS folder_import_jobs_status_idx ON folder_import_jobs(status, created_at);
      CREATE TABLE IF NOT EXISTS folder_import_items (id TEXT PRIMARY KEY, import_id TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, mtime_ms INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'pending', width INTEGER, height INTEGER, video_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(import_id, path));
      CREATE INDEX IF NOT EXISTS folder_import_items_import_idx ON folder_import_items(import_id, kind);
      CREATE TABLE IF NOT EXISTS diagrams (id TEXT PRIMARY KEY, session_id TEXT, title TEXT NOT NULL, kind TEXT NOT NULL, instructional_ids TEXT NOT NULL, prompt TEXT NOT NULL, graph TEXT, status TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS diagrams_updated_idx ON diagrams(updated_at DESC);
      CREATE TABLE IF NOT EXISTS diagram_annotations (id TEXT PRIMARY KEY, diagram_id TEXT NOT NULL, node_id TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, label TEXT, parent_id TEXT, needs_review INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS diagram_annotations_diagram_idx ON diagram_annotations(diagram_id, needs_review);
      CREATE TABLE IF NOT EXISTS quizzes (id TEXT PRIMARY KEY, title TEXT NOT NULL, topic TEXT NOT NULL, learning_goal TEXT NOT NULL, question_count INTEGER NOT NULL, model TEXT NOT NULL, prompt_version TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS quizzes_updated_idx ON quizzes(updated_at DESC);
      CREATE TABLE IF NOT EXISTS quiz_questions (id TEXT PRIMARY KEY, quiz_id TEXT NOT NULL, ordinal INTEGER NOT NULL, prompt TEXT NOT NULL, explanation TEXT NOT NULL, video_id TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, excerpt TEXT NOT NULL, clip_label TEXT NOT NULL, UNIQUE(quiz_id, ordinal));
      CREATE TABLE IF NOT EXISTS quiz_options (id TEXT PRIMARY KEY, question_id TEXT NOT NULL, ordinal INTEGER NOT NULL, text TEXT NOT NULL, is_correct INTEGER NOT NULL DEFAULT 0, UNIQUE(question_id, ordinal));
      CREATE TABLE IF NOT EXISTS quiz_attempts (id TEXT PRIMARY KEY, quiz_id TEXT NOT NULL, status TEXT NOT NULL, score INTEGER, started_at TEXT NOT NULL, completed_at TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS quiz_attempts_one_active_idx ON quiz_attempts(quiz_id) WHERE status='in_progress';
      CREATE INDEX IF NOT EXISTS quiz_attempts_quiz_idx ON quiz_attempts(quiz_id, started_at DESC);
      CREATE TABLE IF NOT EXISTS quiz_answers (id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, selected_option_id TEXT NOT NULL, correct INTEGER NOT NULL, submitted_at TEXT NOT NULL, UNIQUE(attempt_id, question_id));
      CREATE INDEX IF NOT EXISTS quiz_answers_attempt_idx ON quiz_answers(attempt_id, submitted_at);
    `)
    // Chapter outlines per video (from BJJ Fanatics product pages, see scripts/collect-chapters.mjs).
    this.db.exec(VIDEO_CHAPTERS_SQL)
    // Labels: custom labels people made (built-in ones live in src/shared/labels), which labels are on
    // each instructional, and what each instructional looked like when it was last labelled automatically.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS labels (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS instructional_labels (instructional_id TEXT NOT NULL, label_id TEXT NOT NULL, status TEXT NOT NULL, evidence TEXT, score REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (instructional_id, label_id));
      CREATE INDEX IF NOT EXISTS instructional_labels_label_idx ON instructional_labels(label_id);
      CREATE TABLE IF NOT EXISTS label_runs (instructional_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, updated_at TEXT NOT NULL);
    `)
    // BJJ Fanatics products downloaded into (or linked to) an instructional; see src/main/bjjfanatics.ts.
    this.db.exec('CREATE TABLE IF NOT EXISTS fanatics_links (product_id TEXT PRIMARY KEY, instructional_id TEXT, title TEXT NOT NULL, status TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)')
    // Playlists and videos added from YouTube, and each one's videos; see src/main/youtube.ts. No
    // row says "downloading": whatever isn't done or failed is still to do, however Rolla ended.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS youtube_imports (id TEXT PRIMARY KEY, instructional_id TEXT NOT NULL UNIQUE, source TEXT NOT NULL, source_id TEXT NOT NULL, title TEXT NOT NULL, folder TEXT NOT NULL, covers TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE (source, source_id));
      CREATE TABLE IF NOT EXISTS youtube_items (import_id TEXT NOT NULL, youtube_id TEXT NOT NULL, position INTEGER NOT NULL, title TEXT NOT NULL, duration_ms INTEGER, status TEXT NOT NULL, problem TEXT, downloader TEXT, video_id TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (import_id, youtube_id));
    `)
    // The stretches of each video that have been watched in the player; see src/shared/watch-ranges.ts.
    this.db.exec('CREATE TABLE IF NOT EXISTS watch_ranges (video_id TEXT PRIMARY KEY, ranges TEXT NOT NULL, watched_ms INTEGER NOT NULL, updated_at TEXT NOT NULL)')
    // Marks on chapters: a favourite, and viewed or unviewed set by hand (null leaves it to how much
    // was watched). Keyed by video and start, since a chapter's id changes when its list is fetched again.
    // A video without chapters is marked as one chapter starting at 0.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chapter_marks (video_id TEXT NOT NULL, start_ms INTEGER NOT NULL, favourite INTEGER NOT NULL DEFAULT 0, viewed INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (video_id, start_ms));
      CREATE TABLE IF NOT EXISTS instructional_favourites (instructional_id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    `)
    // Where each instructional was left off, on Rolla's window or a phone, so either can pick up where
    // the other stopped. updated_at is milliseconds since 1970, which the phones are sent as is.
    this.db.exec('CREATE TABLE IF NOT EXISTS watch_places (instructional_id TEXT PRIMARY KEY, video_id TEXT NOT NULL, position_ms INTEGER NOT NULL, updated_at INTEGER NOT NULL)')
    // The same for each chapter, by its start (0 for a video without any), so going back to one carries on in it.
    this.db.exec('CREATE TABLE IF NOT EXISTS chapter_places (video_id TEXT NOT NULL, start_ms INTEGER NOT NULL, position_ms INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (video_id, start_ms))')
    // Quizzes while watching (src/shared/watch-quiz.ts): the questions written for each video, every
    // answer given, where each video's questions stand, and each instructional's setting. Answer
    // times are milliseconds since 1970, which the phones are sent as is.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS watch_quiz_questions (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, segment_start_ms INTEGER NOT NULL, segment_end_ms INTEGER NOT NULL, segment_title TEXT NOT NULL, chapter INTEGER NOT NULL, ordinal INTEGER NOT NULL, concept TEXT NOT NULL, prompt TEXT NOT NULL, choices TEXT NOT NULL, correct_index INTEGER NOT NULL, explanation TEXT NOT NULL, evidence_ms INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS watch_quiz_questions_video_idx ON watch_quiz_questions(video_id, segment_start_ms, ordinal);
      CREATE TABLE IF NOT EXISTS watch_quiz_answers (id TEXT PRIMARY KEY, question_id TEXT NOT NULL, video_id TEXT NOT NULL, choice INTEGER, result TEXT NOT NULL, answered_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS watch_quiz_answers_video_idx ON watch_quiz_answers(video_id, answered_at);
      CREATE TABLE IF NOT EXISTS watch_quiz_videos (video_id TEXT PRIMARY KEY, status TEXT NOT NULL, detail TEXT, fingerprint TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS watch_quiz_settings (instructional_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, mode TEXT NOT NULL, updated_at INTEGER NOT NULL);
    `)
    // For a question about a still: where in the video it is. `pictures`: a video's are all written.
    try { this.db.exec('ALTER TABLE watch_quiz_questions ADD COLUMN still_ms INTEGER') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE watch_quiz_videos ADD COLUMN pictures INTEGER NOT NULL DEFAULT 0') } catch { /* existing database already has the column */ }
    // Long videos whose chapters are being made (src/main/chapter-maker.ts), from the button until the
    // run is over, so that a restart goes on where it was. paid_by: what paid when it started.
    this.db.exec('CREATE TABLE IF NOT EXISTS chapter_jobs (video_id TEXT PRIMARY KEY, instructional_id TEXT NOT NULL, position INTEGER NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, detail TEXT, paid_by TEXT, created_at INTEGER NOT NULL)')
    try { this.db.exec('ALTER TABLE instructionals ADD COLUMN cover_path TEXT') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE instructionals ADD COLUMN cover_thumbnail_path TEXT') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE sessions ADD COLUMN conversation_id TEXT') } catch { /* existing database already has the column */ }
    // An instructional's map: its areas with their anchors, entries and options (src/shared/instructional-map.ts).
    this.db.exec('CREATE TABLE IF NOT EXISTS chart_jobs (instructional_id TEXT PRIMARY KEY, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, detail TEXT, paid_by TEXT, created_at INTEGER NOT NULL)')
    // The flow charts in an instructional's Flowcharts tab. The first ones were messages in its conversation:
    // those are copied here once, and stay where they are.
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='made_charts'").get()) this.db.transaction(() => {
      this.db.exec('CREATE TABLE made_charts (id TEXT PRIMARY KEY, instructional_id TEXT NOT NULL, chart TEXT NOT NULL, created_at TEXT NOT NULL)')
      const answers = this.db.prepare("SELECT m.text, m.created_at as createdAt, s.instructional_ids as ids FROM messages m JOIN sessions s ON s.id=m.session_id WHERE m.role='assistant' AND instr(m.text, ?) > 0").all(CHART_FENCE) as Array<{ text: string; createdAt: string; ids: string }>
      for (const { text, createdAt, ids } of answers) {
        const about = JSON.parse(ids) as string[]
        if (about.length === 1) for (const shown of chartsIn(text)) this.addChart(about[0], shown, createdAt)
      }
    })()
    // The charts people made their own (src/main/my-charts.ts). Each is a copy, so nothing here depends on
    // the conversation or instructional it came from.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS my_charts (id TEXT PRIMARY KEY, name TEXT NOT NULL, chart TEXT NOT NULL, cover TEXT, origin TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS my_chart_labels (chart_id TEXT NOT NULL, label_id TEXT NOT NULL, PRIMARY KEY (chart_id, label_id));
    `)
    this.db.exec('CREATE TABLE IF NOT EXISTS flow_charts (key TEXT PRIMARY KEY, result TEXT NOT NULL, fingerprint TEXT NOT NULL, created_at TEXT NOT NULL)')
    this.db.exec('CREATE TABLE IF NOT EXISTS chart_versions (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, chart INTEGER NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL)')
    // Kept only for as long as the answer or diagram they belong to.
    this.db.exec('DELETE FROM chart_versions WHERE owner NOT IN (SELECT id FROM messages) AND owner NOT IN (SELECT id FROM diagrams)')
    this.db.exec('CREATE TABLE IF NOT EXISTS instructional_maps (instructional_id TEXT PRIMARY KEY, map TEXT NOT NULL, fingerprint TEXT NOT NULL, created_at TEXT NOT NULL)')
    try { this.db.exec('ALTER TABLE sessions ADD COLUMN response_id TEXT') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE messages ADD COLUMN legacy_unverified INTEGER NOT NULL DEFAULT 0') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE diagrams ADD COLUMN answer TEXT') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE diagrams ADD COLUMN session_id TEXT') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE transcripts ADD COLUMN terminology_version TEXT') } catch { /* existing database already has the column */ }
    try { this.db.exec('ALTER TABLE transcripts ADD COLUMN prompt_fingerprint TEXT') } catch { /* existing database already has the column */ }
    for (const column of ['segment_count', 'word_count', 'span_ms']) try { this.db.exec(`ALTER TABLE transcripts ADD COLUMN ${column} INTEGER`) } catch { /* existing database already has the column */ }
    this.db.exec(`${TRANSCRIPT_TOTALS_SQL} WHERE segment_count IS NULL OR word_count IS NULL OR span_ms IS NULL`)
    // Conversations-backed history cannot continue through a Responses API chain.
    // Discard it once during this migration; sessions created afterwards use response_id.
    const schemaVersion = this.db.pragma('user_version', { simple: true }) as number
    if (schemaVersion < 2) {
      this.db.transaction(() => {
        this.db.prepare('DELETE FROM messages').run()
        this.db.prepare('DELETE FROM sessions').run()
        this.db.pragma('user_version = 2')
      })()
    }
    // Existing Responses chains contain opaque historic tool output. Preserve the
    // visible conversation but force all future turns onto the auditable runner.
    if (schemaVersion < 3) {
      this.db.transaction(() => {
        this.db.prepare("UPDATE messages SET legacy_unverified=1 WHERE role='assistant'").run()
        this.db.prepare('UPDATE sessions SET response_id=NULL, conversation_id=NULL').run()
        this.db.pragma('user_version = 3')
      })()
    }
    // Covers belong to instructionals, not individual videos. Clear legacy posters.
    this.db.exec('UPDATE videos SET poster_path=NULL WHERE poster_path IS NOT NULL')
  }
  /**
   * Point stored file paths under `fromRoot` at the same files under `toRoot`.
   * Paths are stored absolute, so moving the data folder (as the rename to
   * Rolla did) leaves them pointing at a folder that no longer exists.
   * Returns how many paths changed.
   */
  close(): void { this.db.close() }
  rebaseDataPaths(fromRoot: string, toRoot: string): number {
    const from = fromRoot.endsWith(sep) ? fromRoot : fromRoot + sep
    const to = toRoot.endsWith(sep) ? toRoot : toRoot + sep
    if (from === to) return 0
    const columns: Array<[string, string]> = [['instructionals', 'cover_path'], ['instructionals', 'cover_thumbnail_path'], ['videos', 'source_path'], ['videos', 'poster_path'], ['derivatives', 'path'], ['visual_frames', 'path'], ['processing_jobs', 'log_path'], ['folder_import_items', 'path']]
    return this.db.transaction(() => columns.reduce((changed, [table, column]) => changed + this.db.prepare(`UPDATE ${table} SET ${column} = @to || substr(${column}, length(@from) + 1) WHERE substr(${column}, 1, length(@from)) = @from`).run({ from, to }).changes, 0))()
  }
  private diagram(row: Record<string, unknown>): Diagram { return { id: String(row.id), sessionId: row.session_id ? String(row.session_id) : null, title: String(row.title), kind: row.kind as Diagram['kind'], instructionalIds: JSON.parse(String(row.instructional_ids)), prompt: String(row.prompt), graph: row.graph ? validateDiagramGraph(JSON.parse(String(row.graph))) : null, answer: row.answer ? JSON.parse(String(row.answer)) as Diagram['answer'] : null, status: row.status as DiagramStatus, error: row.error as string | null, createdAt: String(row.created_at), updatedAt: String(row.updated_at) } }
  listDiagrams(sessionId?: string): Diagram[] { const statement = sessionId ? this.db.prepare('SELECT * FROM diagrams WHERE session_id=? ORDER BY updated_at DESC') : this.db.prepare('SELECT * FROM diagrams ORDER BY updated_at DESC'); return (statement.all(...(sessionId ? [sessionId] : [])) as Array<Record<string, unknown>>).map(row => this.diagram(row)) }
  getDiagram(id: string): Diagram | undefined { const row = this.db.prepare('SELECT * FROM diagrams WHERE id=?').get(id) as Record<string, unknown> | undefined; return row && this.diagram(row) }
  createDiagram(input: { sessionId: string; title: string; instructionalIds: string[]; prompt: string }): Diagram { const item = { id: randomUUID(), sessionId: input.sessionId, title: input.title.trim() || 'Untitled diagram', kind: 'flow_chart', instructionalIds: JSON.stringify(input.instructionalIds), prompt: input.prompt.trim(), graph: null, status: 'generating' as DiagramStatus, error: null, createdAt: now(), updatedAt: now() }; this.db.prepare('INSERT INTO diagrams (id,session_id,title,kind,instructional_ids,prompt,graph,status,error,created_at,updated_at) VALUES (@id,@sessionId,@title,@kind,@instructionalIds,@prompt,@graph,@status,@error,@createdAt,@updatedAt)').run(item); return this.diagram({ ...item, session_id: item.sessionId, instructional_ids: item.instructionalIds, created_at: item.createdAt, updated_at: item.updatedAt }) }
  updateDiagram(id: string, patch: { title?: string; prompt?: string; graph?: DiagramGraph | null; answer?: Diagram['answer']; status?: DiagramStatus; error?: string | null }): Diagram {
    const current = this.getDiagram(id); if (!current) throw new Error('Diagram not found')
    const graph = patch.graph === undefined ? current.graph : patch.graph
    if (graph) validateDiagramGraph(graph)
    const answer = patch.answer === undefined ? current.answer : patch.answer
    const updatedAt = now(); this.db.prepare('UPDATE diagrams SET kind=?,title=?,prompt=?,graph=?,answer=?,status=?,error=?,updated_at=? WHERE id=?').run(answer ? 'flow_chart' : current.kind, patch.title?.trim() || current.title, patch.prompt?.trim() || current.prompt, graph ? JSON.stringify(graph) : null, answer ? JSON.stringify(answer) : null, patch.status ?? current.status, patch.error === undefined ? current.error : patch.error, updatedAt, id)
    return this.getDiagram(id)!
  }
  deleteDiagram(id: string): boolean { const tx = this.db.transaction(() => { this.db.prepare('DELETE FROM diagram_annotations WHERE diagram_id=?').run(id); return this.db.prepare('DELETE FROM diagrams WHERE id=?').run(id).changes > 0 }); return tx() }
  annotations(diagramId: string): DiagramAnnotation[] { return (this.db.prepare('SELECT id,diagram_id as diagramId,node_id as nodeId,text,pinned,label,parent_id as parentId,needs_review as needsReview,created_at as createdAt,updated_at as updatedAt FROM diagram_annotations WHERE diagram_id=? ORDER BY pinned DESC, updated_at DESC').all(diagramId) as Array<Omit<DiagramAnnotation, 'pinned'|'needsReview'> & { pinned: number; needsReview: number }>).map(row => ({ ...row, pinned: Boolean(row.pinned), needsReview: Boolean(row.needsReview) })) }
  saveDiagramAnnotation(input: Omit<DiagramAnnotation, 'id'|'createdAt'|'updatedAt'> & { id?: string }): DiagramAnnotation { const existing = input.id ? this.db.prepare('SELECT * FROM diagram_annotations WHERE id=?').get(input.id) as Record<string, unknown> | undefined : undefined; const item = { id: input.id ?? randomUUID(), diagramId: input.diagramId, nodeId: input.nodeId, text: input.text, pinned: Number(input.pinned), label: input.label, parentId: input.parentId, needsReview: Number(input.needsReview), createdAt: String(existing?.created_at ?? now()), updatedAt: now() }; this.db.prepare('INSERT INTO diagram_annotations (id,diagram_id,node_id,text,pinned,label,parent_id,needs_review,created_at,updated_at) VALUES (@id,@diagramId,@nodeId,@text,@pinned,@label,@parentId,@needsReview,@createdAt,@updatedAt) ON CONFLICT(id) DO UPDATE SET node_id=excluded.node_id,text=excluded.text,pinned=excluded.pinned,label=excluded.label,parent_id=excluded.parent_id,needs_review=excluded.needs_review,updated_at=excluded.updated_at').run(item); return { ...item, pinned: Boolean(item.pinned), needsReview: Boolean(item.needsReview) } }
  deleteDiagramAnnotation(id: string): boolean { return this.db.prepare('DELETE FROM diagram_annotations WHERE id=?').run(id).changes > 0 }
  reconcileDiagramAnnotations(diagramId: string, graph: DiagramGraph): void { const ids = new Set(graph.nodes.map(node => node.id)); this.db.prepare('UPDATE diagram_annotations SET needs_review=CASE WHEN node_id IN (' + (ids.size ? [...ids].map(() => '?').join(',') : "''") + ') THEN 0 ELSE 1 END,updated_at=? WHERE diagram_id=?').run(...ids, now(), diagramId) }
  createInstructional(title: string, coverPath: string | null = null): Instructional { const row = { id: randomUUID(), title: title.trim() || 'Untitled instructional', coverPath, coverThumbnailPath: null, createdAt: now() }; this.db.prepare('INSERT INTO instructionals (id,title,cover_path,cover_thumbnail_path,created_at) VALUES (@id,@title,@coverPath,@coverThumbnailPath,@createdAt)').run(row); return row }
  /** Whether a path is one of the library's files: a video's original, or an instructional's cover or its thumbnail. */
  isLibraryFile(path: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM videos WHERE source_path=@path UNION ALL SELECT 1 FROM instructionals WHERE cover_path=@path OR cover_thumbnail_path=@path LIMIT 1').get({ path }))
  }
  listInstructionals(): Instructional[] { return this.db.prepare('SELECT id,title,cover_path as coverPath,cover_thumbnail_path as coverThumbnailPath,created_at as createdAt FROM instructionals ORDER BY created_at DESC').all() as Instructional[] }
  deleteInstructional(id: string): string[] {
    const videoIds = (this.db.prepare('SELECT id FROM videos WHERE instructional_id=?').all(id) as Array<{ id: string }>).map(video => video.id)
    const tx = this.db.transaction(() => {
      for (const videoId of videoIds) { this.db.prepare('DELETE FROM chapter_marks WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM chapter_places WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM video_chapters WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM transcript_fts WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM transcript_segments WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM transcripts WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM derivatives WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM visual_frames WHERE video_id=?').run(videoId); this.deleteWatchQuiz(videoId) }
      this.db.prepare('DELETE FROM chapter_jobs WHERE instructional_id=?').run(id)
      this.db.prepare('DELETE FROM chart_jobs WHERE instructional_id=?').run(id)
      this.db.prepare('DELETE FROM made_charts WHERE instructional_id=?').run(id)
      this.db.prepare('DELETE FROM videos WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM folder_import_items WHERE import_id IN (SELECT id FROM folder_import_jobs WHERE instructional_id=?)').run(id); this.db.prepare('DELETE FROM folder_import_jobs WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM instructional_labels WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM label_runs WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM instructional_favourites WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM watch_places WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM watch_quiz_settings WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM youtube_items WHERE import_id IN (SELECT id FROM youtube_imports WHERE instructional_id=?)').run(id); this.db.prepare('DELETE FROM youtube_imports WHERE instructional_id=?').run(id); this.db.prepare('DELETE FROM instructionals WHERE id=?').run(id)
    }); tx(); this.labelChanges += 1; return videoIds
  }
  /** Labels people made; the built-in ones are in src/shared/labels. */
  customLabels(): LabelDefinition[] {
    return (this.db.prepare('SELECT id,kind,name,description FROM labels ORDER BY name COLLATE NOCASE').all() as Array<{ id: string; kind: LabelKind; name: string; description: string }>)
      .map(row => ({ ...row, category: null, aliases: [], titleAliases: [], implies: [], titlesOnly: true, builtin: false }))
  }
  createLabel(input: LabelInput): LabelDefinition {
    const label: LabelDefinition = { id: `custom:${randomUUID()}`, kind: input.kind, name: input.name.trim(), description: input.description?.trim() ?? '', category: null, aliases: [], titleAliases: [], implies: [], titlesOnly: true, builtin: false }
    this.db.prepare('INSERT INTO labels (id,kind,name,description,created_at) VALUES (?,?,?,?,?)').run(label.id, label.kind, label.name, label.description, now())
    this.labelChanges += 1
    return label
  }
  updateLabel(id: string, patch: { name?: string; description?: string }): LabelDefinition | undefined {
    const current = this.customLabels().find(label => label.id === id); if (!current) return undefined
    const next = { ...current, name: patch.name?.trim() || current.name, description: patch.description?.trim() ?? current.description }
    this.db.prepare('UPDATE labels SET name=?,description=? WHERE id=?').run(next.name, next.description, id)
    this.labelChanges += 1
    return next
  }
  deleteLabel(id: string): boolean {
    this.labelChanges += 1
    return this.db.transaction(() => { this.db.prepare('DELETE FROM instructional_labels WHERE label_id=?').run(id); this.db.prepare('DELETE FROM my_chart_labels WHERE label_id=?').run(id); return this.db.prepare('DELETE FROM labels WHERE id=?').run(id).changes > 0 })()
  }
  /** Every label on every instructional, including automatic ones someone removed ('rejected'). */
  labelAssignments(): LabelAssignment[] {
    return this.db.prepare('SELECT l.instructional_id as instructionalId,l.label_id as labelId,l.status,l.evidence,l.score FROM instructional_labels l JOIN instructionals i ON i.id=l.instructional_id ORDER BY l.score DESC').all() as LabelAssignment[]
  }
  /** Adds a label by hand, or removes one; a removed label is remembered so it is not applied again automatically. */
  setLabel(instructionalId: string, labelId: string, applied: boolean): void {
    this.db.prepare(`INSERT INTO instructional_labels (instructional_id,label_id,status,evidence,score,updated_at) VALUES (?,?,?,NULL,?,?)
      ON CONFLICT(instructional_id,label_id) DO UPDATE SET status=excluded.status,score=CASE WHEN excluded.status='user' THEN max(score,excluded.score) ELSE score END,updated_at=excluded.updated_at`)
      .run(instructionalId, labelId, applied ? 'user' : 'rejected', applied ? 1000 : 0, now())
    this.labelChanges += 1
  }
  /** What automatic labelling reads for one instructional, apart from its transcripts. */
  labelSources(): Array<{ instructionalId: string; title: string; videos: Array<{ title: string; sourcePath: string; transcriptLines: number }>; chapterTitles: string[]; fanatics: string | null }> {
    // Why we know an instructional is a BJJ Fanatics product: it was downloaded or linked from
    // the store, or its chapters were taken from its product page (scripts/collect-chapters.mjs).
    const fanatics = new Map<string, string>()
    for (const row of this.db.prepare("SELECT DISTINCT v.instructional_id as id FROM video_chapters c JOIN videos v ON v.id=c.video_id WHERE c.source='bjjfanatics'").all() as Array<{ id: string }>) fanatics.set(row.id, 'Chapters from its BJJ Fanatics page')
    for (const row of this.db.prepare("SELECT instructional_id as id, status FROM fanatics_links WHERE status IN ('imported','linked') AND instructional_id IS NOT NULL").all() as Array<{ id: string; status: string }>) fanatics.set(row.id, row.status === 'imported' ? 'Imported from BJJ Fanatics' : 'Linked to its BJJ Fanatics product')
    const items = new Map((this.db.prepare('SELECT id,title FROM instructionals').all() as Array<{ id: string; title: string }>).map(row => [row.id, { instructionalId: row.id, title: row.title, videos: [] as Array<{ title: string; sourcePath: string; transcriptLines: number }>, chapterTitles: [] as string[], fanatics: fanatics.get(row.id) ?? null }]))
    for (const row of this.db.prepare('SELECT v.instructional_id as instructionalId,v.title,v.source_path as sourcePath,coalesce(t.segment_count,0) as transcriptLines FROM videos v LEFT JOIN transcripts t ON t.video_id=v.id ORDER BY v.id').all() as Array<{ instructionalId: string; title: string; sourcePath: string; transcriptLines: number }>) items.get(row.instructionalId)?.videos.push(row)
    for (const row of this.db.prepare('SELECT v.instructional_id as instructionalId,c.title FROM video_chapters c JOIN videos v ON v.id=c.video_id ORDER BY c.video_id,c.ordinal').all() as Array<{ instructionalId: string; title: string }>) items.get(row.instructionalId)?.chapterTitles.push(row.title)
    return [...items.values()]
  }
  /** Transcript lines of an instructional, read one at a time. */
  *transcriptLines(instructionalId: string): Generator<string> {
    for (const row of this.db.prepare('SELECT s.text FROM transcript_segments s JOIN videos v ON v.id=s.video_id WHERE v.instructional_id=?').iterate(instructionalId) as IterableIterator<{ text: string }>) yield row.text
  }
  /**
   * Changes whenever an instructional's labels, or anything they are read from (its title, videos and
   * chapters), may have. Changes are counted: by their times, two within a millisecond look like one.
   */
  labelsVersion(): string {
    const counts = this.db.prepare('SELECT (SELECT count(*) FROM instructionals), (SELECT count(*) FROM videos)').raw().get() as number[]
    return [this.labelChanges, ...counts].join(' ')
  }
  labelRuns(): Map<string, string> {
    return new Map((this.db.prepare('SELECT instructional_id,fingerprint FROM label_runs').all() as Array<{ instructional_id: string; fingerprint: string }>).map(row => [row.instructional_id, row.fingerprint]))
  }
  /** Replaces an instructional's automatic labels. Labels added or removed by hand stay as they are. */
  saveAutoLabels(instructionalId: string, fingerprint: string, labels: Array<{ labelId: string; evidence: string; score: number }>): void {
    this.db.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM instructionals WHERE id=?').get(instructionalId)) return
      const at = now()
      this.db.prepare("DELETE FROM instructional_labels WHERE instructional_id=? AND status='auto'").run(instructionalId)
      // A label added by hand that Rolla also finds keeps the reason, so people can see it.
      const insert = this.db.prepare(`INSERT INTO instructional_labels (instructional_id,label_id,status,evidence,score,updated_at) VALUES (?,?,'auto',?,?,?)
        ON CONFLICT(instructional_id,label_id) DO UPDATE SET evidence=CASE WHEN status='user' THEN excluded.evidence ELSE evidence END`)
      for (const label of labels) insert.run(instructionalId, label.labelId, label.evidence, label.score, at)
      this.db.prepare('INSERT INTO label_runs (instructional_id,fingerprint,updated_at) VALUES (?,?,?) ON CONFLICT(instructional_id) DO UPDATE SET fingerprint=excluded.fingerprint,updated_at=excluded.updated_at').run(instructionalId, fingerprint, at)
      this.labelChanges += 1
    })()
  }
  /** Forget when instructionals were last labelled, so they are all labelled again. */
  clearLabelRuns(): void { this.db.prepare('DELETE FROM label_runs').run() }
  /** Chapters of every video in an instructional, ordered by video and start time. */
  instructionalChapters(instructionalId: string): VideoChapter[] { return this.db.prepare('SELECT c.id,c.video_id as videoId,c.ordinal,c.title,c.start_ms as startMs,c.source,c.source_url as sourceUrl,c.volume_label as volumeLabel FROM video_chapters c JOIN videos v ON v.id=c.video_id WHERE v.instructional_id=? ORDER BY c.video_id, c.start_ms, c.ordinal').all(instructionalId) as VideoChapter[] }
  /** Replace one video's chapters from a source; chapters from other sources stay, except those made by AI, which give way to a publisher's. */
  replaceVideoChapters(videoId: string, source: string, chapters: Array<{ title: string; startMs: number }>, extra: { sourceUrl?: string | null; volumeLabel?: string | null } = {}): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM video_chapters WHERE video_id=? AND source IN (?,?)').run(videoId, source, MADE_CHAPTERS)
      const insert = this.db.prepare('INSERT INTO video_chapters (id,video_id,ordinal,title,start_ms,source,source_url,volume_label,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      const createdAt = now()
      ;[...chapters].sort((a, b) => a.startMs - b.startMs).forEach((chapter, ordinal) => insert.run(randomUUID(), videoId, ordinal, chapter.title, Math.max(0, Math.round(chapter.startMs)), source, extra.sourceUrl ?? null, extra.volumeLabel ?? null, createdAt))
    })()
  }
  /** An instructional's videos of at least this length without chapters, in the order they are taught, with how much was transcribed of each. */
  unchapteredVideos(instructionalId: string, minMs: number): Array<{ id: string; characters: number }> {
    const rows = this.db.prepare(`SELECT v.id, (SELECT coalesce(sum(length(s.text)),0) FROM transcript_segments s WHERE s.video_id=v.id) as characters FROM videos v
      WHERE v.instructional_id=? AND v.duration_ms>=? AND NOT EXISTS (SELECT 1 FROM video_chapters c WHERE c.video_id=v.id)`).all(instructionalId, minMs) as Array<{ id: string; characters: number }>
    if (rows.length < 2) return rows
    const order = new Map(this.listVideosInChapterOrder().map((video, index) => [video.id, index]))
    return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  }
  /** The videos whose chapters are being made, those asked for first at the front. */
  chapterJobs(instructionalId?: string): ChapterJobRow[] {
    return this.db.prepare(`SELECT video_id as videoId, instructional_id as instructionalId, status, attempts, detail, paid_by as paidBy FROM chapter_jobs ${instructionalId ? 'WHERE instructional_id=?' : ''} ORDER BY created_at, instructional_id, position`).all(...(instructionalId ? [instructionalId] : [])) as ChapterJobRow[]
  }
  addChapterJobs(instructionalId: string, videoIds: string[]): void {
    const at = Date.now()
    const insert = this.db.prepare("INSERT OR IGNORE INTO chapter_jobs (video_id,instructional_id,position,status,created_at) VALUES (?,?,?,'waiting',?)")
    this.db.transaction(() => videoIds.forEach((videoId, index) => insert.run(videoId, instructionalId, index, at)))()
  }
  updateChapterJob(videoId: string, patch: Partial<Pick<ChapterJobRow, 'status' | 'attempts' | 'detail' | 'paidBy'>>): void {
    const columns = { status: 'status', attempts: 'attempts', detail: 'detail', paidBy: 'paid_by' } as const
    const keys = (Object.keys(patch) as Array<keyof typeof columns>).filter(key => patch[key] !== undefined)
    if (keys.length) this.db.prepare(`UPDATE chapter_jobs SET ${keys.map(key => `${columns[key]}=?`).join(', ')} WHERE video_id=?`).run(...keys.map(key => patch[key]), videoId)
  }
  removeChapterJobs(videoIds: string[]): void {
    const remove = this.db.prepare('DELETE FROM chapter_jobs WHERE video_id=?')
    this.db.transaction(() => videoIds.forEach(videoId => remove.run(videoId)))()
  }
  /** The flow charts being made, those asked for first at the front. */
  /** An instructional's flow charts, the newest first. One from a newer Rolla is left out. */
  charts(instructionalId: string): KeptChart[] {
    return (this.db.prepare('SELECT id, instructional_id as instructionalId, chart, created_at as createdAt FROM made_charts WHERE instructional_id=? ORDER BY created_at DESC, rowid DESC').all(instructionalId) as Array<Omit<KeptChart, 'shown'> & { chart: string }>)
      .flatMap(({ chart, ...row }) => { const shown = readChart(chart); return shown ? [{ ...row, shown }] : [] })
  }
  addChart(instructionalId: string, shown: ShownChart, createdAt = now()): void { this.db.prepare('INSERT INTO made_charts (id,instructional_id,chart,created_at) VALUES (?,?,?,?)').run(randomUUID(), instructionalId, JSON.stringify(shown), createdAt) }
  removeChart(id: string): void { this.db.prepare('DELETE FROM made_charts WHERE id=?').run(id) }
  /** Every instructional's flow charts, each with the instructional's title. */
  allCharts(): Array<KeptChart & { from: string }> {
    return this.listInstructionals().flatMap(({ id, title }) => this.charts(id).map(chart => ({ ...chart, from: title })))
  }
  /** The answers and saved diagrams that have a chart in their text. */
  textsWithCharts(): ChartText[] {
    const has = (column: string) => `(instr(${column}, '\`\`\`${CHART_FENCE}') > 0 OR instr(${column}, '\`\`\`mermaid') > 0)`
    const answers = this.db.prepare(`SELECT m.id, m.text, m.citations, m.created_at as createdAt, s.title as "from" FROM messages m JOIN sessions s ON s.id=m.session_id WHERE m.role='assistant' AND ${has('m.text')}`).all() as Array<Omit<ChartText, 'kind' | 'citations'> & { citations: string }>
    const diagrams = this.db.prepare(`SELECT id, answer, title as "from", created_at as createdAt FROM diagrams WHERE answer IS NOT NULL AND ${has('answer')}`).all() as Array<{ id: string; answer: string; from: string; createdAt: string }>
    return [
      ...answers.map((row): ChartText => ({ ...row, kind: 'message', citations: JSON.parse(row.citations) as Citation[] })),
      ...diagrams.map(({ answer, ...row }): ChartText => ({ ...row, kind: 'diagram', ...JSON.parse(answer) as { text: string; citations: Citation[] } })),
    ]
  }
  /** The charts people made their own, the one last changed first. */
  myCharts(): MyChartRow[] {
    const labels = new Map<string, string[]>()
    for (const { chartId, labelId } of this.db.prepare('SELECT chart_id as chartId, label_id as labelId FROM my_chart_labels ORDER BY rowid').all() as Array<{ chartId: string; labelId: string }>) labels.set(chartId, [...(labels.get(chartId) ?? []), labelId])
    return (this.db.prepare('SELECT id, name, chart, cover, origin, created_at as createdAt, updated_at as updatedAt FROM my_charts ORDER BY updated_at DESC, rowid DESC').all() as Array<Omit<MyChartRow, 'labelIds'>>).map(row => ({ ...row, labelIds: labels.get(row.id) ?? [] }))
  }
  addMyChart(input: Pick<MyChartRow, 'name' | 'chart' | 'cover' | 'origin' | 'labelIds'>): string {
    const id = randomUUID(); const at = now()
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO my_charts (id,name,chart,cover,origin,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(id, input.name, input.chart, input.cover, input.origin, at, at)
      this.labelMyChart(id, input.labelIds)
    })()
    return id
  }
  /** False when the chart is no longer there. */
  updateMyChart(id: string, { name, cover, labelIds }: Pick<MyChartRow, 'name' | 'cover' | 'labelIds'>): boolean {
    return this.db.transaction(() => {
      if (!this.db.prepare('UPDATE my_charts SET name=?, cover=?, updated_at=? WHERE id=?').run(name, cover, now(), id).changes) return false
      this.labelMyChart(id, labelIds)
      return true
    })()
  }
  /** False when the chart is no longer there. */
  saveMyChart(id: string, chart: string): boolean { return this.db.prepare('UPDATE my_charts SET chart=?, updated_at=? WHERE id=?').run(chart, now(), id).changes > 0 }
  removeMyChart(id: string): void {
    this.db.transaction(() => { this.db.prepare('DELETE FROM my_chart_labels WHERE chart_id=?').run(id); this.db.prepare('DELETE FROM my_charts WHERE id=?').run(id) })()
  }
  private labelMyChart(id: string, labelIds: string[]): void {
    this.db.prepare('DELETE FROM my_chart_labels WHERE chart_id=?').run(id)
    const add = this.db.prepare('INSERT OR IGNORE INTO my_chart_labels (chart_id,label_id) VALUES (?,?)')
    for (const labelId of labelIds) add.run(id, labelId)
  }
  chartJobs(): ChartJobRow[] { return this.db.prepare('SELECT instructional_id as instructionalId, status, attempts, detail, paid_by as paidBy FROM chart_jobs ORDER BY created_at').all() as ChartJobRow[] }
  saveChartJob({ instructionalId, status, attempts, detail, paidBy }: ChartJobRow): void { this.db.prepare('INSERT INTO chart_jobs (instructional_id,status,attempts,detail,paid_by,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(instructional_id) DO UPDATE SET status=excluded.status, attempts=excluded.attempts, detail=excluded.detail, paid_by=excluded.paid_by').run(instructionalId, status, attempts, detail, paidBy, Date.now()) }
  removeChartJob(instructionalId: string): void { this.db.prepare('DELETE FROM chart_jobs WHERE instructional_id=?').run(instructionalId) }
  /** BJJ Fanatics products and the instructional each became. Links to deleted instructionals are left out. */
  fanaticsLinks(): FanaticsLinkRow[] { return this.db.prepare('SELECT f.product_id as productId,f.instructional_id as instructionalId,f.title,f.status,f.error,f.updated_at as updatedAt FROM fanatics_links f WHERE f.instructional_id IS NULL OR f.instructional_id IN (SELECT id FROM instructionals)').all() as FanaticsLinkRow[] }
  saveFanaticsLink(row: Omit<FanaticsLinkRow, 'updatedAt'>): void { const at = now(); this.db.prepare('INSERT INTO fanatics_links (product_id,instructional_id,title,status,error,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET instructional_id=excluded.instructional_id,title=excluded.title,status=excluded.status,error=excluded.error,updated_at=excluded.updated_at').run(row.productId, row.instructionalId, row.title, row.status, row.error, at, at) }
  deleteFanaticsLink(productId: string): void { this.db.prepare('DELETE FROM fanatics_links WHERE product_id=?').run(productId) }
  // ---------- YouTube (src/main/youtube.ts) ----------
  /** In the order they were added, which is the order they are downloaded in. */
  youtubeImports(): YouTubeImportRow[] {
    return (this.db.prepare('SELECT id,instructional_id as instructionalId,source,source_id as sourceId,title,folder,covers FROM youtube_imports ORDER BY created_at,rowid').all() as Array<Omit<YouTubeImportRow, 'covers'> & { covers: string }>).map(row => ({ ...row, covers: JSON.parse(row.covers) as string[] }))
  }
  youtubeItems(importId: string): YouTubeItemRow[] {
    return (this.db.prepare('SELECT import_id as importId,youtube_id as youtubeId,position,title,duration_ms as durationMs,status,problem,downloader,video_id as videoId FROM youtube_items WHERE import_id=? ORDER BY position,rowid').all(importId) as Array<Omit<YouTubeItemRow, 'problem'> & { problem: string | null }>).map(row => ({ ...row, problem: row.problem ? JSON.parse(row.problem) as YouTubeFailure : null }))
  }
  /** Adds an instructional with its videos to download, all or nothing. */
  createYouTubeImport(input: { source: YouTubeSource; sourceId: string; title: string; folder: string; covers: string[]; videos: Array<{ id: string; title: string; durationMs: number | null }> }): YouTubeImportRow {
    return this.db.transaction(() => {
      const row: YouTubeImportRow = { id: randomUUID(), instructionalId: this.createInstructional(input.title).id, source: input.source, sourceId: input.sourceId, title: input.title, folder: input.folder, covers: input.covers }
      this.db.prepare('INSERT INTO youtube_imports (id,instructional_id,source,source_id,title,folder,covers,created_at) VALUES (@id,@instructionalId,@source,@sourceId,@title,@folder,@covers,@createdAt)').run({ ...row, covers: JSON.stringify(row.covers), createdAt: now() })
      this.queueYouTubeVideos(row.id, input.videos)
      return row
    })()
  }
  /** Queues a playlist's videos as it is now: new ones are added, and ones not downloaded are tried again. */
  queueYouTubeVideos(importId: string, videos: Array<{ id: string; title: string; durationMs: number | null }>): void {
    this.db.transaction(() => {
      const add = this.db.prepare("INSERT INTO youtube_items (import_id,youtube_id,position,title,duration_ms,status,updated_at) VALUES (?,?,?,?,?,'queued',?) ON CONFLICT(import_id,youtube_id) DO UPDATE SET status='queued',problem=NULL,downloader=NULL,updated_at=excluded.updated_at WHERE status<>'done'")
      videos.forEach((video, index) => add.run(importId, video.id, index + 1, video.title, video.durationMs, now()))
    })()
  }
  updateYouTubeItem(importId: string, youtubeId: string, status: YouTubeItemStatus, problem: YouTubeFailure | null = null, downloader: string | null = null): void {
    this.db.prepare('UPDATE youtube_items SET status=?,problem=?,downloader=?,updated_at=? WHERE import_id=? AND youtube_id=?').run(status, problem && JSON.stringify(problem), downloader, now(), importId, youtubeId)
  }
  /** Adds a downloaded video to its instructional and marks it done, all or nothing, so it is never added twice. */
  importYouTubeVideo(row: YouTubeImportRow, youtubeId: string, file: { title: string; path: string; size: number; mtimeMs: number; chapters: Array<{ title: string; startMs: number }>; url: string }): Video {
    return this.db.transaction(() => {
      const video = this.createVideo({ instructionalId: row.instructionalId, title: file.title, sourcePath: file.path, sourceSize: file.size, sourceMtimeMs: file.mtimeMs })
      if (file.chapters.length) this.replaceVideoChapters(video.id, 'youtube', file.chapters, { sourceUrl: file.url })
      this.db.prepare("UPDATE youtube_items SET status='done',problem=NULL,downloader=NULL,video_id=?,updated_at=? WHERE import_id=? AND youtube_id=?").run(video.id, now(), row.id, youtubeId)
      return video
    })()
  }
  updateInstructionalCover(id: string, coverPath: string | null): void { this.db.prepare('UPDATE instructionals SET cover_path=? WHERE id=?').run(coverPath, id) }
  updateInstructionalCoverThumbnail(id: string, coverThumbnailPath: string | null): void { this.db.prepare('UPDATE instructionals SET cover_thumbnail_path=? WHERE id=?').run(coverThumbnailPath, id) }
  createFolderImport(folder: string, title: string): FolderImportJob {
    return this.db.transaction(() => {
      const instructional = this.createInstructional(title)
      const row: FolderImportJob = { id: randomUUID(), folder, instructionalId: instructional.id, title: instructional.title, status: 'queued', stage: 'queued', discoveredFiles: 0, completedFiles: 0, videoFiles: 0, ignoredFiles: 0, error: null, createdAt: now(), updatedAt: now() }
      this.db.prepare('INSERT INTO folder_import_jobs VALUES (@id,@folder,@instructionalId,@title,@status,@stage,@discoveredFiles,@completedFiles,@videoFiles,@ignoredFiles,@error,@createdAt,@updatedAt)').run(row)
      return row
    })()
  }
  private folderImport(row: Record<string, unknown>): FolderImportJob { return { id: String(row.id), folder: String(row.folder), instructionalId: String(row.instructional_id), title: String(row.title), status: row.status as FolderImportStatus, stage: row.stage as FolderImportStage, discoveredFiles: Number(row.discovered_files), completedFiles: Number(row.completed_files), videoFiles: Number(row.video_files), ignoredFiles: Number(row.ignored_files), error: row.error as string | null, createdAt: String(row.created_at), updatedAt: String(row.updated_at) } }
  listFolderImports(includeCompleted = true): FolderImportJob[] { const sql = includeCompleted ? 'SELECT * FROM folder_import_jobs ORDER BY created_at DESC' : "SELECT * FROM folder_import_jobs WHERE status!='completed' ORDER BY created_at DESC"; return (this.db.prepare(sql).all() as Array<Record<string, unknown>>).map(row => this.folderImport(row)) }
  getFolderImport(id: string): FolderImportJob | undefined { const row = this.db.prepare('SELECT * FROM folder_import_jobs WHERE id=?').get(id) as Record<string, unknown> | undefined; return row && this.folderImport(row) }
  updateFolderImport(id: string, patch: Partial<Pick<FolderImportJob, 'status'|'stage'|'error'>>): FolderImportJob | undefined {
    const current = this.getFolderImport(id); if (!current) return undefined
    this.db.prepare('UPDATE folder_import_jobs SET status=?,stage=?,error=?,updated_at=? WHERE id=?').run(patch.status ?? current.status, patch.stage ?? current.stage, patch.error === undefined ? current.error : patch.error, now(), id)
    return this.getFolderImport(id)
  }
  recoverFolderImports(): FolderImportJob[] { this.db.prepare("UPDATE folder_import_jobs SET status='queued',stage='queued',updated_at=? WHERE status IN ('running','paused')").run(now()); return this.listFolderImports(false) }
  folderImportItems(importId: string): FolderImportItem[] { return (this.db.prepare('SELECT id,import_id as importId,path,size,mtime_ms as mtimeMs,kind,width,height,video_id as videoId,created_at as createdAt,updated_at as updatedAt FROM folder_import_items WHERE import_id=?').all(importId) as FolderImportItem[]) }
  checkpointFolderFile(importId: string, input: { path: string; size: number; mtimeMs: number; kind?: FolderImportItemKind; width?: number | null; height?: number | null }): FolderImportItem {
    return this.db.transaction(() => { const item = this.saveFolderFile(importId, input); this.refreshFolderImportCounts(importId); return item })()
  }
  checkpointFolderFiles(importId: string, inputs: Array<{ path: string; size: number; mtimeMs: number }>): void {
    this.db.transaction(() => { for (const input of inputs) this.saveFolderFile(importId, input); this.refreshFolderImportCounts(importId) })()
  }
  private saveFolderFile(importId: string, input: { path: string; size: number; mtimeMs: number; kind?: FolderImportItemKind; width?: number | null; height?: number | null }): FolderImportItem {
    const existing = this.db.prepare('SELECT * FROM folder_import_items WHERE import_id=? AND path=?').get(importId, input.path) as Record<string, unknown> | undefined
    const changed = !existing || Number(existing.size) !== input.size || Number(existing.mtime_ms) !== input.mtimeMs
    const existingWidth = existing?.width == null ? null : Number(existing.width); const existingHeight = existing?.height == null ? null : Number(existing.height)
    const item: FolderImportItem = { id: String(existing?.id ?? randomUUID()), importId, path: input.path, size: input.size, mtimeMs: input.mtimeMs, kind: changed ? (input.kind ?? 'pending') : (input.kind ?? existing.kind) as FolderImportItemKind, width: changed ? (input.width ?? null) : (input.width ?? existingWidth), height: changed ? (input.height ?? null) : (input.height ?? existingHeight), videoId: changed ? null : existing?.video_id as string | null, createdAt: String(existing?.created_at ?? now()), updatedAt: now() }
    this.db.prepare('INSERT INTO folder_import_items (id,import_id,path,size,mtime_ms,kind,width,height,video_id,created_at,updated_at) VALUES (@id,@importId,@path,@size,@mtimeMs,@kind,@width,@height,@videoId,@createdAt,@updatedAt) ON CONFLICT(import_id,path) DO UPDATE SET size=excluded.size,mtime_ms=excluded.mtime_ms,kind=excluded.kind,width=excluded.width,height=excluded.height,video_id=excluded.video_id,updated_at=excluded.updated_at').run(item)
    return item
  }
  completeFolderFile(importId: string, input: { path: string; size: number; mtimeMs: number; kind: Exclude<FolderImportItemKind, 'pending'>; width?: number | null; height?: number | null }): { item: FolderImportItem; video: Video | null } {
    return this.db.transaction(() => {
      const item = this.saveFolderFile(importId, input)
      let video: Video | null = null
      if (input.kind === 'video' && !item.videoId) { const job = this.getFolderImport(importId); if (!job) throw new Error('Folder import no longer exists.'); video = this.createVideo({ instructionalId: job.instructionalId, title: input.path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''), sourcePath: input.path, sourceSize: input.size, sourceMtimeMs: input.mtimeMs }); this.db.prepare('UPDATE folder_import_items SET video_id=?,updated_at=? WHERE id=?').run(video.id, now(), item.id); item.videoId = video.id }
      this.refreshFolderImportCounts(importId); return { item, video }
    })()
  }
  refreshFolderImportCover(importId: string): void { const job = this.getFolderImport(importId); if (!job) return; const images = this.db.prepare("SELECT path,width,height FROM folder_import_items WHERE import_id=? AND kind='image'").all(importId) as Array<{ path: string; width: number | null; height: number | null }>; const best = images.sort((a,b) => this.coverScore(b) - this.coverScore(a))[0]; this.updateInstructionalCover(job.instructionalId, best?.path ?? null) }
  private coverScore(image: { path: string; width: number | null; height: number | null }): number { const name = image.path.split(/[\\/]/).pop()?.toLowerCase() ?? ''; return (/(cover|poster|thumbnail|thumb|title|front)/.test(name) ? 1e12 : 0) + ((image.width ?? 0) >= (image.height ?? 0) ? 1e9 : 0) + (image.width ?? 0) * (image.height ?? 0) }
  private refreshFolderImportCounts(importId: string): void { const counts = this.db.prepare("SELECT count(*) as discoveredFiles,sum(CASE WHEN kind!='pending' THEN 1 ELSE 0 END) as completedFiles,sum(CASE WHEN kind='video' THEN 1 ELSE 0 END) as videoFiles,sum(CASE WHEN kind='ignored' THEN 1 ELSE 0 END) as ignoredFiles FROM folder_import_items WHERE import_id=?").get(importId) as Record<string, number | null>; this.db.prepare('UPDATE folder_import_jobs SET discovered_files=?,completed_files=?,video_files=?,ignored_files=?,updated_at=? WHERE id=?').run(counts.discoveredFiles ?? 0, counts.completedFiles ?? 0, counts.videoFiles ?? 0, counts.ignoredFiles ?? 0, now(), importId) }
  createVideo(input: Pick<Video, 'instructionalId' | 'title' | 'sourcePath'> & { sourceSize: number; sourceMtimeMs: number }): Video {
    const row: Video & { sourceSize: number; sourceMtimeMs: number } = { id: randomUUID(), ...input, durationMs: null, availability: 'available', stage: 'queued', progress: 0, error: null, transcriptOrigin: null, createdAt: now() }
    this.db.prepare(`INSERT INTO videos (id,instructional_id,title,source_path,source_size,source_mtime_ms,duration_ms,availability,stage,progress,error,transcript_origin,created_at) VALUES (@id,@instructionalId,@title,@sourcePath,@sourceSize,@sourceMtimeMs,@durationMs,@availability,@stage,@progress,@error,@transcriptOrigin,@createdAt)`).run(row)
    return row
  }
  listVideos(): Video[] { return this.db.prepare('SELECT id,instructional_id as instructionalId,title,source_path as sourcePath,duration_ms as durationMs,availability,stage,progress,error,transcript_origin as transcriptOrigin,created_at as createdAt FROM videos ORDER BY created_at DESC').all() as Video[] }
  listVideosInChapterOrder(): Video[] {
    const originalFiles = this.db.prepare("SELECT video_id, path FROM derivatives WHERE kind = 'original_damaged_source'").all() as Array<{ video_id: string; path: string }>
    const originalPaths = new Map(originalFiles.map(row => [row.video_id, row.path]))
    const lessons = this.listVideos().map(video => ({
      video,
      parts: (originalPaths.get(video.id) ?? video.sourcePath).split(/[\\/]/),
    }))
    lessons.sort((a, b) => {
      for (let i = 0; i < Math.min(a.parts.length, b.parts.length); i++) {
        const order = natural.compare(a.parts[i], b.parts[i])
        if (order) return order
      }
      return a.parts.length - b.parts.length
    })
    return lessons.map(lesson => lesson.video)
  }
  listVideoInspections(videoIds?: string[]): VideoInspection[] {
    if (videoIds?.length === 0) return []
    const ids = videoIds ? [JSON.stringify(videoIds)] : []
    return this.db.transaction(() => {
      const videos = this.db.prepare(`
        SELECT id, source_size, source_mtime_ms FROM videos
        ${videoIds ? 'WHERE id IN (SELECT value FROM json_each(?))' : ''}
        ORDER BY created_at DESC
      `).all(...ids) as Array<{ id: string; source_size: number; source_mtime_ms: number }>
      const inspections = new Map<string, VideoInspection>()
      for (const video of videos) {
        inspections.set(video.id, {
          videoId: video.id, sourceSizeBytes: video.source_size, sourceModifiedAt: new Date(video.source_mtime_ms).toISOString(),
          transcriptLanguage: null, transcriptSegments: 0, transcriptWords: 0, transcriptSpanMs: 0,
        })
      }
      // Stream captions without materializing the whole library's transcript text in memory.
      const captions = this.db.prepare<unknown[], { video_id: string; start_ms: number; end_ms: number; text: string; language: string | null }>(`
        SELECT video_id, start_ms, end_ms, text, language FROM transcript_segments
        ${videoIds ? 'WHERE video_id IN (SELECT value FROM json_each(?))' : ''}
        ORDER BY video_id, start_ms
      `)
      for (const row of captions.iterate(...ids)) {
        const current = inspections.get(row.video_id)
        if (!current) continue
        current.transcriptSegments += 1
        current.transcriptWords += row.text.match(/\S+/g)?.length ?? 0
        current.transcriptSpanMs += Math.max(0, row.end_ms - row.start_ms)
        current.transcriptLanguage ??= row.language
      }
      return [...inspections.values()]
    })()
  }
  private canonicalVideoId(id: string): string {
    return (this.db.prepare('SELECT video_id FROM video_aliases WHERE id=?').pluck().get(id) as string | undefined) ?? id
  }
  /** The video a full ID, a historic ID or a short ID prefix (see source-ids.ts) refers to. */
  resolveVideoRef(ref: string): string | undefined {
    const exact = this.getVideo(ref); if (exact) return exact.id
    if (!SHORT_REF.test(ref)) return undefined
    const rows = this.db.prepare('SELECT id FROM videos WHERE lower(id) LIKE ? LIMIT 2').pluck().all(`${ref.toLowerCase()}%`) as string[]
    return rows.length === 1 ? rows[0] : undefined
  }
  videoIds(): string[] { return this.db.prepare('SELECT id FROM videos').pluck().all() as string[] }
  getVideo(id: string): Video | undefined {
    return this.db.prepare(`SELECT id,instructional_id as instructionalId,title,source_path as sourcePath,duration_ms as durationMs,availability,stage,progress,error,transcript_origin as transcriptOrigin,created_at as createdAt
      FROM videos WHERE id=?`).get(this.canonicalVideoId(id)) as Video | undefined
  }
  updateVideo(id: string, patch: Partial<Pick<Video, 'durationMs'|'availability'|'stage'|'progress'|'error'|'transcriptOrigin'>>): void {
    const columns = Object.entries(patch).map(([key]) => `${({ durationMs: 'duration_ms', transcriptOrigin: 'transcript_origin' } as Record<string,string>)[key] ?? key}=@${key}`)
    if (columns.length) this.db.prepare(`UPDATE videos SET ${columns.join(',')} WHERE id=@id`).run({ id, ...patch })
  }
  createJob(videoId: string, logPath: string, stage: ProcessingStage = 'queued', attempt = 1): ProcessingJob { const item = { id: randomUUID(), videoId, status: 'queued' as JobStatus, stage, attempt, progress: null, processedMs: null, totalMs: null, startedAt: null, finishedAt: null, lastActivityAt: now(), errorCode: null, errorMessage: null, logPath, createdAt: now() }; this.db.prepare('INSERT INTO processing_jobs VALUES (@id,@videoId,@status,@stage,@attempt,@progress,@processedMs,@totalMs,@startedAt,@finishedAt,@lastActivityAt,@errorCode,@errorMessage,@logPath,@createdAt)').run(item); return item }
  listJobs(videoId?: string): ProcessingJob[] { const rows = (videoId ? this.db.prepare('SELECT * FROM processing_jobs WHERE video_id=? ORDER BY created_at DESC').all(videoId) : this.db.prepare('SELECT * FROM processing_jobs ORDER BY created_at DESC').all()) as Array<Record<string, unknown>>; return rows.map(row => this.job(row)) }
  getJob(id: string): ProcessingJob | undefined { const row = this.db.prepare('SELECT * FROM processing_jobs WHERE id=?').get(id) as Record<string, unknown> | undefined; return row && this.job(row) }
  private job(row: Record<string, unknown>): ProcessingJob { return { id: String(row.id), videoId: String(row.video_id), status: row.status as JobStatus, stage: row.stage as ProcessingStage, attempt: Number(row.attempt), progress: row.progress as number | null, processedMs: row.processed_ms as number | null, totalMs: row.total_ms as number | null, startedAt: row.started_at as string | null, finishedAt: row.finished_at as string | null, lastActivityAt: String(row.last_activity_at), errorCode: row.error_code as string | null, errorMessage: row.error_message as string | null, logPath: String(row.log_path) } }
  updateJob(id: string, patch: Partial<Omit<ProcessingJob, 'id'|'videoId'|'logPath'>>): void { const mapping: Record<string,string> = { startedAt: 'started_at', finishedAt: 'finished_at', lastActivityAt: 'last_activity_at', errorCode: 'error_code', errorMessage: 'error_message', processedMs: 'processed_ms', totalMs: 'total_ms' }; const columns = Object.keys(patch).map(key => `${mapping[key] ?? key}=@${key}`); if (columns.length) this.db.prepare(`UPDATE processing_jobs SET ${columns.join(',')} WHERE id=@id`).run({ id, ...patch }) }
  addJobEvent(jobId: string, type: ProcessingEventType, message: string | null, stage: ProcessingStage | null = null, progress: number | null = null, processedMs: number | null = null): ProcessingEvent { const event = { id: randomUUID(), jobId, at: now(), type, stage, progress, processedMs, message }; this.db.prepare('INSERT INTO processing_events VALUES (@id,@jobId,@at,@type,@stage,@progress,@processedMs,@message)').run(event); return event }
  events(jobId: string): ProcessingEvent[] { return (this.db.prepare('SELECT id,job_id as jobId,at,type,stage,progress,processed_ms as processedMs,message FROM processing_events WHERE job_id=? ORDER BY at').all(jobId) as ProcessingEvent[]) }
  recoverableJobs(): ProcessingJob[] {
    // A process can disappear without a clean shutdown, so rows in any
    // non-terminal state are leases, not evidence that a worker still exists.
    // Keep the old row for auditability and return one latest attempt per video.
    const statuses = "'queued','running','cancelling','interrupted'"
    this.db.prepare(`UPDATE processing_jobs SET status='interrupted', last_activity_at=? WHERE status IN ('running','cancelling')`).run(now())
    const rows = this.db.prepare(`SELECT j.* FROM processing_jobs j WHERE j.status IN (${statuses}) AND NOT EXISTS (SELECT 1 FROM processing_jobs newer WHERE newer.video_id=j.video_id AND newer.rowid>j.rowid)`).all() as Array<Record<string, unknown>>
    return rows.map(row => this.job(row))
  }
  pruneJobs(before: string): string[] { const jobs = this.db.prepare('SELECT id,log_path FROM processing_jobs WHERE created_at<?').all(before) as Array<{ id: string; log_path: string }>; const tx = this.db.transaction(() => { for (const job of jobs) { this.db.prepare('DELETE FROM processing_events WHERE job_id=?').run(job.id); this.db.prepare('DELETE FROM processing_jobs WHERE id=?').run(job.id) } }); tx(); return jobs.map(job => job.log_path) }
  replaceTranscript(videoId: string, origin: TranscriptOrigin, language: string | null, segments: Omit<TranscriptSegment, 'id'|'videoId'>[], provenance: { promptFingerprint?: string | null } = {}): void {
    const existing = this.db.prepare('SELECT id FROM transcripts WHERE video_id=?').get(videoId) as { id: string } | undefined
    const transcriptId = existing?.id ?? randomUUID(); const tx = this.db.transaction(() => {
      if (existing) { this.db.prepare('DELETE FROM transcript_fts WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM transcript_term_mentions WHERE video_id=?').run(videoId); this.db.prepare('DELETE FROM transcript_segments WHERE transcript_id=?').run(transcriptId); this.db.prepare('UPDATE transcripts SET origin=?,language=?,terminology_version=?,prompt_fingerprint=?,created_at=? WHERE id=?').run(origin, language, TERMINOLOGY_VERSION, provenance.promptFingerprint ?? null, now(), transcriptId) }
      else this.db.prepare('INSERT INTO transcripts (id,video_id,origin,language,created_at,terminology_version,prompt_fingerprint) VALUES (?,?,?,?,?,?,?)').run(transcriptId, videoId, origin, language, now(), TERMINOLOGY_VERSION, provenance.promptFingerprint ?? null)
      const segment = this.db.prepare('INSERT INTO transcript_segments VALUES (?,?,?,?,?,?,?)'); const fts = this.db.prepare('INSERT INTO transcript_fts(text,video_id,segment_id) VALUES (?,?,?)')
      const mention = this.db.prepare('INSERT OR IGNORE INTO transcript_term_mentions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      for (const s of segments) { const id = randomUUID(); segment.run(id, transcriptId, videoId, s.startMs, s.endMs, s.text, language); const matches = findTermMatches(s.text); for (const match of matches) mention.run(randomUUID(), id, videoId, match.term.id, match.start, match.end, match.matchedText, match.method, match.confidence, match.status, null, null, now()); fts.run([s.text, ...matches.filter(match => match.status === 'auto-confirmed').map(match => match.term.canonicalName)].join(' '), videoId, id) }
      this.db.prepare(`${TRANSCRIPT_TOTALS_SQL} WHERE id=?`).run(transcriptId)
    }); tx(); this.updateVideo(videoId, { transcriptOrigin: origin })
  }
  terminologyReview(videoId: string): TerminologyReviewItem[] {
    const rows = this.db.prepare<[string], Omit<TerminologyReviewItem, 'canonicalName'>>(`SELECT m.id,m.segment_id as segmentId,m.video_id as videoId,m.term_id as termId,m.matched_text as matchedText,m.method,m.confidence,m.status,s.start_ms as startMs,s.end_ms as endMs,s.text FROM transcript_term_mentions m JOIN transcript_segments s ON s.id=m.segment_id WHERE m.video_id=? AND m.status='needs-review' ORDER BY s.start_ms`).all(videoId)
    return rows.map(row => ({ ...row, canonicalName: BJJ_TERMS.find(term => term.id === row.termId)?.canonicalName ?? row.termId }))
  }
  reviewTermMention(id: string, status: 'accepted'|'rejected', termId?: string): boolean { const term = termId ? BJJ_TERMS.find(item => item.id === termId) : undefined; if (termId && !term) throw new Error('Unknown BJJ term.'); return this.db.prepare('UPDATE transcript_term_mentions SET status=?,term_id=coalesce(?,term_id),reviewed_at=?,reviewed_by=? WHERE id=?').run(status, termId ?? null, now(), 'local-user', id).changes > 0 }
  searchTranscript(videoIds: string[], query: string, perVideo = 2, total = 12): TranscriptSegment[] {
    const words = expandBjjQuery(query).replaceAll('"', '').match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)?.slice(0, 24) ?? []
    if (!videoIds.length || !words.length) return []
    const ftsQuery = words.map(word => `"${word.replace(/"/g, '')}"`).join(' OR ')
    const marks = videoIds.map(() => '?').join(',')
    try {
      const rows = this.db.prepare(`SELECT s.id,s.video_id as videoId,s.start_ms as startMs,s.end_ms as endMs,s.text,s.language FROM transcript_fts f JOIN transcript_segments s ON s.id=f.segment_id WHERE transcript_fts MATCH ? AND s.video_id IN (${marks}) ORDER BY rank LIMIT ?`).all(ftsQuery, ...videoIds, Math.max(total * 4, 48)) as TranscriptSegment[]
      const count = new Map<string, number>(); const unique = new Set<string>(); const result: TranscriptSegment[] = []
      for (const row of rows) { const key = `${row.videoId}:${row.startMs}:${row.text.toLowerCase()}`; if (unique.has(key) || (count.get(row.videoId) ?? 0) >= perVideo) continue; unique.add(key); count.set(row.videoId, (count.get(row.videoId) ?? 0) + 1); result.push(row); if (result.length >= total) break }
      return result
    } catch { return [] }
  }
  searchTranscriptRanked(videoIds: string[], query: string, pageSize = 24): TranscriptSegment[] {
    const requested = expandBjjQuery(query); if (!requested || !videoIds.length) return []
    const ready = this.transcriptCatalogue().filter(video => videoIds.includes(video.videoId)).map(video => video.videoId)
    if (!ready.length) return []
    const marks = ready.map(() => '?').join(',')
    try {
      const rows = this.db.prepare(`SELECT s.id,s.video_id as videoId,s.start_ms as startMs,s.end_ms as endMs,s.text,s.language FROM transcript_fts f JOIN transcript_segments s ON s.id=f.segment_id WHERE transcript_fts MATCH ? AND s.video_id IN (${marks}) ORDER BY rank LIMIT ?`).all(requested, ...ready, Math.max(pageSize * 5, 80)) as TranscriptSegment[]
      const perVideo = new Map<string, number>(); const hits: TranscriptSegment[] = []
      for (const row of rows) { if ((perVideo.get(row.videoId) ?? 0) >= 3) continue; perVideo.set(row.videoId, (perVideo.get(row.videoId) ?? 0) + 1); hits.push(row); if (hits.length === pageSize) break }
      return hits
    } catch (error) {
      if (error instanceof Error && /fts5: syntax error|malformed MATCH expression/i.test(error.message)) throw new Error('Invalid literal search expression. Use words, quoted phrases, AND, OR, NOT, and parentheses.')
      throw error
    }
  }
  transcriptCatalogue(instructionalIds?: string[]): TranscriptCatalogueItem[] {
    const filters = ['v.stage=\'ready\'', 'v.transcript_origin IS NOT NULL']
    const args: string[] = []
    if (instructionalIds?.length) { filters.push(`v.instructional_id IN (${instructionalIds.map(() => '?').join(',')})`); args.push(...instructionalIds) }
    const rows = this.db.prepare(`
      SELECT v.id as videoId,v.instructional_id as instructionalId,i.title as instructional,v.title,v.duration_ms as durationMs,
        coalesce(t.segment_count, 0) as transcriptSegments,
        coalesce(t.word_count, 0) as transcriptWords,
        coalesce(t.span_ms, 0) as transcriptSpanMs
      FROM videos v
      JOIN instructionals i ON i.id=v.instructional_id
      LEFT JOIN transcripts t ON t.video_id=v.id
      WHERE ${filters.join(' AND ')}
    `).all(...args) as TranscriptCatalogueItem[]
    return rows.sort((a, b) => natural.compare(a.instructional, b.instructional) || natural.compare(a.title, b.title) || natural.compare(a.videoId, b.videoId))
  }
  searchTranscriptPage(videoIds: string[], query: string, nextCursor: string | null = null, pageSize = 12, matchMode: TranscriptSearchMode = 'fts'): TranscriptSearchPage {
    const requested = matchMode === 'fts' ? expandBjjQuery(query) : query.trim()
    if (!requested) return { hits: [], nextCursor: null }
    const videos = this.transcriptCatalogue().filter(video => videoIds.includes(video.videoId))
    if (!videos.length) return { hits: [], nextCursor: null }
    const resolvedVideoIds = videos.map(video => video.videoId)
    const scope = searchScope(resolvedVideoIds)
    const state = nextCursor ? decodeCursor<SearchCursor>(nextCursor) : { query: requested, matchMode, scope, videoIndex: 0, offset: 0 }
    if (state.query !== requested || state.matchMode !== matchMode || state.scope !== scope || state.videoIndex < 0 || state.offset < 0) throw new Error('This search cursor does not match the query, search mode, or source scope.')
    const limit = Math.max(1, Math.min(pageSize, 48)); const hits: TranscriptSegment[] = []
    let videoIndex = state.videoIndex; let offset = state.offset
    const next = () => cursor({ query: requested, matchMode, scope, videoIndex, offset })
    if (matchMode === 'regex') {
      let expression: RE2
      try { expression = new RE2(requested, 'iu') }
      catch (error) { throw new Error(`Invalid RE2 regular expression. RE2 does not support lookarounds or backreferences: ${error instanceof Error ? error.message : String(error)}`) }
      const marks = resolvedVideoIds.map(() => '?').join(',')
      const total = (this.db.prepare(`SELECT count(*) as count FROM transcript_segments WHERE video_id IN (${marks})`).get(...resolvedVideoIds) as { count: number }).count
      if (total > 20_000) throw new Error('This regex search would scan more than 20,000 transcript segments. Refine the source scope before searching.')
      while (videoIndex < videos.length && hits.length < limit) {
        const rows = this.db.prepare(`
          SELECT s.id,s.video_id as videoId,s.start_ms as startMs,s.end_ms as endMs,s.text,s.language
          FROM transcript_segments s WHERE s.video_id=?
          ORDER BY s.start_ms ASC,s.id ASC LIMIT 256 OFFSET ?
        `).all(videos[videoIndex].videoId, offset) as TranscriptSegment[]
        if (!rows.length) { videoIndex += 1; offset = 0; continue }
        for (const row of rows) {
          offset += 1
          if (expression.test(row.text)) hits.push(row)
          if (hits.length === limit) return { hits, nextCursor: next() }
        }
        if (rows.length < 256) { videoIndex += 1; offset = 0 }
      }
      return { hits, nextCursor: videoIndex >= videos.length ? null : next() }
    }
    try {
      while (videoIndex < videos.length && hits.length < limit) {
        const remaining = limit - hits.length
        const rows = this.db.prepare(`
          SELECT s.id,s.video_id as videoId,s.start_ms as startMs,s.end_ms as endMs,s.text,s.language
          FROM transcript_fts f JOIN transcript_segments s ON s.id=f.segment_id
          WHERE transcript_fts MATCH ? AND s.video_id=?
          ORDER BY s.start_ms ASC,s.id ASC LIMIT ? OFFSET ?
        `).all(requested, videos[videoIndex].videoId, remaining + 1, offset) as TranscriptSegment[]
        hits.push(...rows.slice(0, remaining))
        offset += Math.min(rows.length, remaining)
        if (rows.length > remaining) return { hits, nextCursor: next() }
        videoIndex += 1; offset = 0
      }
      if (videoIndex >= videos.length) return { hits, nextCursor: null }
      // There may be no matches in the immediate next part. Keep the cursor moving
      // through the stable catalogue instead of treating a short page as completion.
      return { hits, nextCursor: next() }
    } catch (error) {
      if (error instanceof Error && /fts5: syntax error|malformed MATCH expression/i.test(error.message)) throw new Error('Invalid literal search expression. Use words, quoted phrases, AND, OR, NOT, and parentheses.')
      throw error
    }
  }
  readTranscriptPage(videoId: string, input: { startMs?: number; endMs?: number | null; cursor?: string | null; maxCharacters?: number } = {}): TranscriptReadPage {
    const maxCharacters = Math.max(500, Math.min(input.maxCharacters ?? 6_000, 16_000))
    const state = input.cursor ? decodeCursor<ReadCursor>(input.cursor) : { videoId, endMs: input.endMs ?? null, lastStartMs: (input.startMs ?? 0) - 1, lastId: '' }
    if (state.videoId !== videoId || state.endMs !== (input.cursor ? state.endMs : input.endMs ?? null)) throw new Error('This reading cursor does not match the requested transcript.')
    const endClause = state.endMs === null ? '' : ' AND s.start_ms<=?'
    const args: Array<string | number> = [this.canonicalVideoId(videoId), state.lastStartMs, state.lastStartMs, state.lastId]
    if (state.endMs !== null) args.push(state.endMs)
    const rows = this.db.prepare(`
      SELECT s.id,s.video_id as videoId,s.start_ms as startMs,s.end_ms as endMs,s.text,s.language
      FROM transcript_segments s
      WHERE s.video_id=? AND (s.start_ms>? OR (s.start_ms=? AND s.id>?))${endClause}
      ORDER BY s.start_ms ASC,s.id ASC LIMIT 129
    `).all(...args) as TranscriptSegment[]
    const segments: TranscriptSegment[] = []; let characters = 0
    for (const row of rows.slice(0, 128)) {
      if (segments.length && characters + row.text.length > maxCharacters) break
      segments.push(row); characters += row.text.length
    }
    if (!segments.length) return { segments, nextCursor: null }
    const last = segments[segments.length - 1]
    return { segments, nextCursor: rows.length > segments.length ? cursor({ videoId, endMs: state.endMs, lastStartMs: last.startMs, lastId: last.id }) : null }
  }
  /** Add a stretch of a video that played in the player. Returns how much of the video has been watched in all. */
  recordWatched(videoId: string, startMs: number, endMs: number): { total: number; ranges: WatchRange[] } {
    const id = this.canonicalVideoId(videoId)
    const row = this.db.prepare('SELECT ranges FROM watch_ranges WHERE video_id=?').get(id) as { ranges: string } | undefined
    const video = this.db.prepare('SELECT duration_ms as durationMs FROM videos WHERE id=?').get(id) as { durationMs: number | null } | undefined
    if (!video) return { total: 0, ranges: [] }
    const ranges = addWatchRange(parseWatchRanges(row?.ranges), startMs, endMs)
    const watched = watchedTotal(ranges, video.durationMs)
    this.db.prepare('INSERT INTO watch_ranges (video_id,ranges,watched_ms,updated_at) VALUES (?,?,?,?) ON CONFLICT(video_id) DO UPDATE SET ranges=excluded.ranges, watched_ms=excluded.watched_ms, updated_at=excluded.updated_at').run(id, JSON.stringify(ranges), watched, new Date().toISOString())
    return { total: watched, ranges }
  }
  /** The stretches watched of each of an instructional's videos, to tell which chapters have been viewed. */
  watchRanges(instructionalId: string): Record<string, WatchRange[]> {
    const rows = this.db.prepare('SELECT w.video_id as videoId, w.ranges FROM watch_ranges w JOIN videos v ON v.id=w.video_id WHERE v.instructional_id=?').all(instructionalId) as Array<{ videoId: string; ranges: string }>
    return Object.fromEntries(rows.map((row) => [row.videoId, parseWatchRanges(row.ranges)]))
  }
  /** The favourites and hand-set viewed marks on an instructional's chapters. */
  chapterMarks(instructionalId: string): ChapterMark[] {
    const rows = this.db.prepare('SELECT m.video_id as videoId, m.start_ms as startMs, m.favourite, m.viewed FROM chapter_marks m JOIN videos v ON v.id=m.video_id WHERE v.instructional_id=?').all(instructionalId) as Array<{ videoId: string; startMs: number; favourite: number; viewed: number | null }>
    return rows.map((row) => ({ videoId: row.videoId, startMs: row.startMs, favourite: Boolean(row.favourite), viewed: row.viewed === null ? null : Boolean(row.viewed) }))
  }
  /** Every chapter marked as a favourite, the latest first; a video without chapters goes by its own title. */
  favouriteChapters(): Array<{ instructionalId: string; videoId: string; startMs: number; title: string; volumeLabel: string | null }> {
    return this.db.prepare(`SELECT v.instructional_id as instructionalId, m.video_id as videoId, m.start_ms as startMs, coalesce(c.title, v.title) as title, c.volume_label as volumeLabel
      FROM chapter_marks m JOIN videos v ON v.id=m.video_id LEFT JOIN video_chapters c ON c.video_id=m.video_id AND c.start_ms=m.start_ms
      WHERE m.favourite=1 GROUP BY m.video_id, m.start_ms ORDER BY m.updated_at DESC`).all() as Array<{ instructionalId: string; videoId: string; startMs: number; title: string; volumeLabel: string | null }>
  }
  /** Change a chapter's marks. Viewed null goes back to counting it viewed by how much was watched. */
  setChapterMark(videoId: string, startMs: number, patch: { favourite?: boolean; viewed?: boolean | null }): ChapterMark {
    const id = this.canonicalVideoId(videoId)
    const start = Math.max(0, Math.round(startMs))
    const row = this.db.prepare('SELECT favourite, viewed FROM chapter_marks WHERE video_id=? AND start_ms=?').get(id, start) as { favourite: number; viewed: number | null } | undefined
    const favourite = patch.favourite ?? Boolean(row?.favourite)
    const saved = row?.viewed ?? null
    const viewed = patch.viewed === undefined ? (saved === null ? null : Boolean(saved)) : patch.viewed
    if (!favourite && viewed === null) this.db.prepare('DELETE FROM chapter_marks WHERE video_id=? AND start_ms=?').run(id, start)
    else this.db.prepare('INSERT INTO chapter_marks (video_id,start_ms,favourite,viewed,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(video_id,start_ms) DO UPDATE SET favourite=excluded.favourite, viewed=excluded.viewed, updated_at=excluded.updated_at').run(id, start, Number(favourite), viewed === null ? null : Number(viewed), new Date().toISOString())
    return { videoId: id, startMs: start, favourite, viewed }
  }
  /** The ids of the instructionals marked as favourites. */
  favouriteInstructionals(): string[] {
    return (this.db.prepare('SELECT f.instructional_id as id FROM instructional_favourites f JOIN instructionals i ON i.id=f.instructional_id').all() as Array<{ id: string }>).map((row) => row.id)
  }
  setInstructionalFavourite(instructionalId: string, favourite: boolean): void {
    if (favourite) this.db.prepare('INSERT OR IGNORE INTO instructional_favourites (instructional_id,created_at) VALUES (?,?)').run(instructionalId, new Date().toISOString())
    else this.db.prepare('DELETE FROM instructional_favourites WHERE instructional_id=?').run(instructionalId)
  }
  /** How much of each video has been watched. */
  watchedByVideo(): Record<string, number> {
    const rows = this.db.prepare('SELECT video_id as videoId, watched_ms as watchedMs FROM watch_ranges').all() as Array<{ videoId: string; watchedMs: number }>
    return Object.fromEntries(rows.map((row) => [row.videoId, row.watchedMs]))
  }
  /** When each instructional was last watched, by its id, in milliseconds since 1970. */
  lastWatchedByInstructional(): Record<string, number> {
    const rows = this.db.prepare('SELECT v.instructional_id as id, max(w.updated_at) as at FROM watch_ranges w JOIN videos v ON v.id=w.video_id GROUP BY v.instructional_id').all() as Array<{ id: string; at: string }>
    return Object.fromEntries(rows.map((row) => [row.id, Date.parse(row.at)]))
  }
  /** Forget what has been watched of an instructional's videos, and where it was left off. */
  clearWatched(instructionalId: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM watch_places WHERE instructional_id=?').run(instructionalId)
      this.db.prepare('DELETE FROM chapter_places WHERE video_id IN (SELECT id FROM videos WHERE instructional_id=?)').run(instructionalId)
      this.db.prepare('DELETE FROM watch_ranges WHERE video_id IN (SELECT id FROM videos WHERE instructional_id=?)').run(instructionalId)
      // Chapters marked viewed by hand go back to unviewed; favourites stay.
      this.db.prepare('UPDATE chapter_marks SET viewed=NULL WHERE video_id IN (SELECT id FROM videos WHERE instructional_id=?)').run(instructionalId)
      this.db.prepare('DELETE FROM chapter_marks WHERE favourite=0 AND viewed IS NULL').run()
    })()
  }
  // ---------- Quizzes while watching ----------

  /** An instructional's quiz setting, or null while it was never changed. */
  watchQuizSetting(instructionalId: string): Omit<WatchQuizSetting, 'pictures'> | null {
    const row = this.db.prepare('SELECT enabled, mode FROM watch_quiz_settings WHERE instructional_id=?').get(instructionalId) as { enabled: number; mode: WatchQuizMode } | undefined
    return row ? { enabled: Boolean(row.enabled), mode: row.mode } : null
  }
  setWatchQuizSetting(instructionalId: string, setting: Omit<WatchQuizSetting, 'pictures'>): void {
    this.db.prepare('INSERT INTO watch_quiz_settings (instructional_id,enabled,mode,updated_at) VALUES (?,?,?,?) ON CONFLICT(instructional_id) DO UPDATE SET enabled=excluded.enabled, mode=excluded.mode, updated_at=excluded.updated_at').run(instructionalId, Number(setting.enabled), setting.mode, Date.now())
  }
  /** Where a video's questions stand, and what they were written from (fingerprint), or null if none were asked for yet. */
  watchQuizState(videoId: string): { status: WatchQuizStatus; detail: string | null; fingerprint: string; updatedAt: number; /** Its questions about stills are all written. */ pictures: boolean } | null {
    const row = this.db.prepare('SELECT status, detail, fingerprint, updated_at as updatedAt, pictures FROM watch_quiz_videos WHERE video_id=?').get(videoId) as { status: WatchQuizStatus; detail: string | null; fingerprint: string; updatedAt: number; pictures: number } | undefined
    return row ? { ...row, pictures: Boolean(row.pictures) } : null
  }
  setWatchQuizState(videoId: string, state: { status: WatchQuizStatus; detail?: string | null; fingerprint: string }): void {
    this.db.prepare('INSERT INTO watch_quiz_videos (video_id,status,detail,fingerprint,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(video_id) DO UPDATE SET status=excluded.status, detail=excluded.detail, fingerprint=excluded.fingerprint, updated_at=excluded.updated_at').run(videoId, state.status, state.detail ?? null, state.fingerprint, Date.now())
  }
  /** Replaces a video's questions. The answers to the old ones go with them: they were about other questions. */
  replaceWatchQuiz(videoId: string, drafts: WatchQuizDraft[], fingerprint: string): void {
    this.db.transaction(() => {
      this.deleteWatchQuiz(videoId)
      drafts.forEach((draft, ordinal) => this.insertWatchQuizQuestion(videoId, draft, ordinal))
      this.setWatchQuizState(videoId, { status: drafts.length ? 'ready' : 'empty', fingerprint })
    })()
  }
  /** Adds a question to those a video has, whose answers stay. */
  addWatchQuizQuestion(videoId: string, draft: WatchQuizDraft): void {
    const { next } = this.db.prepare('SELECT coalesce(max(ordinal), -1) + 1 as next FROM watch_quiz_questions WHERE video_id=?').get(videoId) as { next: number }
    this.insertWatchQuizQuestion(videoId, draft, next)
  }
  /** A video's questions about stills are all written. */
  finishWatchQuizPictures(videoId: string): void {
    this.db.prepare('UPDATE watch_quiz_videos SET pictures=1 WHERE video_id=?').run(videoId)
  }
  private insertWatchQuizQuestion(videoId: string, draft: WatchQuizDraft, ordinal: number): void {
    this.db.prepare('INSERT INTO watch_quiz_questions (id,video_id,segment_start_ms,segment_end_ms,segment_title,chapter,ordinal,concept,prompt,choices,correct_index,explanation,evidence_ms,still_ms,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), videoId, draft.segment.startMs, draft.segment.endMs, draft.segment.title, Number(draft.segment.chapter), ordinal, draft.concept, draft.prompt, JSON.stringify(draft.choices), draft.correctIndex, draft.explanation, draft.evidenceMs, draft.stillMs ?? null, now())
  }
  private deleteWatchQuiz(videoId: string): void {
    for (const table of ['watch_quiz_answers', 'watch_quiz_questions', 'watch_quiz_videos']) this.db.prepare(`DELETE FROM ${table} WHERE video_id=?`).run(videoId)
  }
  /** The questions of these videos, in each video's order, with how often each was asked and how the last time went. */
  watchQuizQuestions(videoIds: string[]): WatchQuizQuestion[] {
    if (!videoIds.length) return []
    const marks = videoIds.map(() => '?').join(',')
    const rows = this.db.prepare(`
      SELECT q.id, q.video_id as videoId, q.segment_start_ms as segmentStartMs, q.segment_end_ms as segmentEndMs, q.segment_title as segmentTitle, q.chapter, q.concept, q.prompt, q.choices, q.correct_index as correctIndex, q.explanation, q.evidence_ms as evidenceMs, q.still_ms as stillMs,
        (SELECT count(*) FROM watch_quiz_answers a WHERE a.question_id=q.id) as askedCount,
        (SELECT a.answered_at FROM watch_quiz_answers a WHERE a.question_id=q.id ORDER BY a.answered_at DESC, a.rowid DESC LIMIT 1) as lastAskedAt,
        (SELECT a.result FROM watch_quiz_answers a WHERE a.question_id=q.id ORDER BY a.answered_at DESC, a.rowid DESC LIMIT 1) as lastResult
      FROM watch_quiz_questions q WHERE q.video_id IN (${marks}) ORDER BY q.video_id, q.segment_start_ms, q.ordinal`).all(...videoIds) as Array<Omit<WatchQuizQuestion, 'chapter' | 'choices'> & { chapter: number; choices: string }>
    return rows.map(row => ({ ...row, chapter: Boolean(row.chapter), choices: JSON.parse(row.choices) as string[] }))
  }
  /** Saves the answer to a question (choice null: skipped) and returns its video and how it went. */
  recordWatchQuizAnswer(questionId: string, choice: number | null, answeredAt = Date.now()): { videoId: string; result: WatchQuizResult } {
    const question = this.db.prepare('SELECT video_id as videoId, correct_index as correctIndex, choices FROM watch_quiz_questions WHERE id=?').get(questionId) as { videoId: string; correctIndex: number; choices: string } | undefined
    if (!question) throw new Error('That question is no longer there.')
    if (choice !== null && (!Number.isInteger(choice) || choice < 0 || choice >= (JSON.parse(question.choices) as string[]).length)) throw new Error('That is not one of the question’s choices.')
    const result = quizResult(question, choice)
    this.db.prepare('INSERT INTO watch_quiz_answers (id,question_id,video_id,choice,result,answered_at) VALUES (?,?,?,?,?,?)').run(randomUUID(), questionId, question.videoId, choice, result, answeredAt)
    return { videoId: question.videoId, result }
  }
  watchQuizAnswers(videoIds: string[]): QuizAnswerRow[] {
    if (!videoIds.length) return []
    return this.db.prepare(`SELECT question_id as questionId, result, answered_at as answeredAt FROM watch_quiz_answers WHERE video_id IN (${videoIds.map(() => '?').join(',')}) ORDER BY answered_at, rowid`).all(...videoIds) as QuizAnswerRow[]
  }
  /** One video's chapters, by start. */
  videoChapters(videoId: string): Array<{ title: string; startMs: number; volumeLabel: string | null }> {
    return this.db.prepare('SELECT title, start_ms as startMs, volume_label as volumeLabel FROM video_chapters WHERE video_id=? ORDER BY start_ms, ordinal').all(videoId) as Array<{ title: string; startMs: number; volumeLabel: string | null }>
  }

  /** Where an instructional was left off, or null if it never was. */
  watchPlace(instructionalId: string): WatchPlace | null {
    const row = this.db.prepare('SELECT video_id as videoId, position_ms as positionMs, updated_at as updatedAt FROM watch_places WHERE instructional_id=?').get(instructionalId) as WatchPlace | undefined
    return row ? { ...row, videoId: this.canonicalVideoId(row.videoId) } : null
  }
  /** Where each instructional was left off, by instructional id. */
  watchPlaces(): Record<string, WatchPlace> {
    const rows = this.db.prepare('SELECT instructional_id as instructionalId, video_id as videoId, position_ms as positionMs, updated_at as updatedAt FROM watch_places').all() as Array<WatchPlace & { instructionalId: string }>
    return Object.fromEntries(rows.map(({ instructionalId, ...place }) => [instructionalId, { ...place, videoId: this.canonicalVideoId(place.videoId) }]))
  }
  /** Where each of an instructional's chapters was left off, or its videos without any. */
  chapterPlaces(instructionalId: string): WatchPlace[] {
    return this.db.prepare('SELECT p.video_id as videoId, p.position_ms as positionMs, p.updated_at as updatedAt FROM chapter_places p JOIN videos v ON v.id=p.video_id WHERE v.instructional_id=? ORDER BY p.updated_at').all(instructionalId) as WatchPlace[]
  }
  /**
   * Save where an instructional was left off, and the chapter that is in, unless it was only passed by. Throws if the video isn't one of the instructional's,
   * since a phone or an old saved place may name one that has gone. `updatedAt` defaults to now.
   */
  setWatchPlace(instructionalId: string, videoId: string, positionMs: number, updatedAt = Date.now()): WatchPlace {
    const id = this.canonicalVideoId(videoId)
    const video = this.db.prepare('SELECT instructional_id as instructionalId FROM videos WHERE id=?').get(id) as { instructionalId: string } | undefined
    if (!video || video.instructionalId !== instructionalId) throw new Error('That video is not part of that instructional.')
    if (!Number.isFinite(positionMs) || positionMs < 0) throw new Error('A place in a video must be a time from its start.')
    const place: WatchPlace = { videoId: id, positionMs: Math.round(positionMs), updatedAt: Math.round(updatedAt) }
    const starts = this.videoChapters(id).map(chapter => chapter.startMs)
    const chapter = starts.findLast(start => start <= place.positionMs + EARLY_MS) ?? starts[0] ?? 0
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO watch_places (instructional_id,video_id,position_ms,updated_at) VALUES (?,?,?,?) ON CONFLICT(instructional_id) DO UPDATE SET video_id=excluded.video_id, position_ms=excluded.position_ms, updated_at=excluded.updated_at').run(instructionalId, place.videoId, place.positionMs, place.updatedAt)
      if (place.positionMs >= chapter + PASSED_MS) this.db.prepare('INSERT INTO chapter_places (video_id,start_ms,position_ms,updated_at) VALUES (?,?,?,?) ON CONFLICT(video_id,start_ms) DO UPDATE SET position_ms=excluded.position_ms, updated_at=excluded.updated_at').run(place.videoId, chapter, place.positionMs, place.updatedAt)
    })()
    return place
  }
  /**
   * Places kept before they were shared (in Rolla's window), saved only for instructionals that have
   * none yet. One without a time of its own is dated by when its videos were last watched, the best
   * guess there is. Places that no longer fit the library are skipped. Returns how many were saved.
   */
  importWatchPlaces(places: Array<{ instructionalId: string; videoId: string; positionMs: number; savedAt?: number }>): number {
    return this.db.transaction(() => {
      let saved = 0
      for (const place of places) {
        if (this.watchPlace(place.instructionalId)) continue
        const watchedAt = this.db.prepare('SELECT max(w.updated_at) FROM watch_ranges w JOIN videos v ON v.id=w.video_id WHERE v.instructional_id=?').pluck().get(place.instructionalId) as string | null
        const updatedAt = place.savedAt !== undefined && Number.isFinite(place.savedAt) && place.savedAt > 0 ? place.savedAt : watchedAt ? Date.parse(watchedAt) : Date.now()
        try { this.setWatchPlace(place.instructionalId, place.videoId, place.positionMs, updatedAt); saved += 1 } catch { /* No longer fits the library. */ }
      }
      return saved
    })()
  }
  /** Every line of a video's transcript, in order, for the player's subtitles. */
  subtitles(videoId: string): Array<{ startMs: number; endMs: number; text: string }> { return this.db.prepare('SELECT start_ms as startMs,end_ms as endMs,text FROM transcript_segments WHERE video_id=? ORDER BY start_ms').all(this.canonicalVideoId(videoId)) as Array<{ startMs: number; endMs: number; text: string }> }
  transcriptRange(videoId: string, startMs: number, endMs: number): TranscriptSegment[] { const start = Math.max(0, startMs); const end = Math.min(Math.max(start, endMs), start + 30_000); const rows = this.db.prepare('SELECT id,video_id as videoId,start_ms as startMs,end_ms as endMs,text,language FROM transcript_segments WHERE video_id=? AND end_ms>=? AND start_ms<=? ORDER BY start_ms LIMIT 24').all(this.canonicalVideoId(videoId), start, end) as TranscriptSegment[]; let size = 0; return rows.filter(row => (size += row.text.length) <= 4_000) }
  listQuizzes(): QuizSummary[] {
    return this.db.prepare(`
      SELECT q.id,q.title,q.topic,q.learning_goal as learningGoal,q.question_count as questionCount,q.model,q.prompt_version as promptVersion,q.created_at as createdAt,q.updated_at as updatedAt,
        (SELECT count(*) FROM quiz_attempts a WHERE a.quiz_id=q.id AND a.status='completed') as attemptCount,
        (SELECT max(a.score) FROM quiz_attempts a WHERE a.quiz_id=q.id AND a.status='completed') as bestScore,
        (SELECT a.score FROM quiz_attempts a WHERE a.quiz_id=q.id AND a.status='completed' ORDER BY a.completed_at DESC LIMIT 1) as latestScore,
        (SELECT a.id FROM quiz_attempts a WHERE a.quiz_id=q.id AND a.status='in_progress' LIMIT 1) as inProgressAttemptId
      FROM quizzes q ORDER BY q.updated_at DESC
    `).all() as QuizSummary[]
  }
  getQuiz(id: string): QuizDetail | null {
    const quiz = this.listQuizzes().find(item => item.id === id)
    if (!quiz) return null
    const questions = this.db.prepare('SELECT id,ordinal,prompt FROM quiz_questions WHERE quiz_id=? ORDER BY ordinal').all(id) as Array<Omit<QuizQuestion, 'options'>>
    const optionStatement = this.db.prepare('SELECT id,ordinal,text FROM quiz_options WHERE question_id=? ORDER BY ordinal')
    return { quiz, questions: questions.map(question => ({ ...question, options: optionStatement.all(question.id) as QuizQuestion['options'] })) }
  }
  createQuiz(draft: QuizDraft): QuizDetail {
    const transaction = this.db.transaction(() => {
      const createdAt = now(); const id = randomUUID()
      this.db.prepare('INSERT INTO quizzes (id,title,topic,learning_goal,question_count,model,prompt_version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id, draft.title, draft.topic, draft.learningGoal, draft.questionCount, draft.model, draft.promptVersion, createdAt, createdAt)
      const questionStatement = this.db.prepare('INSERT INTO quiz_questions (id,quiz_id,ordinal,prompt,explanation,video_id,start_ms,end_ms,excerpt,clip_label) VALUES (?,?,?,?,?,?,?,?,?,?)')
      const optionStatement = this.db.prepare('INSERT INTO quiz_options (id,question_id,ordinal,text,is_correct) VALUES (?,?,?,?,?)')
      draft.questions.forEach((question, ordinal) => {
        const questionId = randomUUID(); const citation = question.citation
        questionStatement.run(questionId, id, ordinal, question.prompt, question.explanation, citation.videoId, citation.startMs, citation.endMs, citation.excerpt, citation.label ?? 'Why this answer is correct')
        question.choices.forEach((choice, optionOrdinal) => optionStatement.run(randomUUID(), questionId, optionOrdinal, choice.text, choice.correct ? 1 : 0))
      })
      return id
    })
    const id = transaction(); const quiz = this.getQuiz(id)
    if (!quiz) throw new Error('The quiz could not be loaded after creation.')
    return quiz
  }
  private answerFeedback(attemptId: string, questionId: string): QuizAnswerFeedback {
    const row = this.db.prepare(`
      SELECT a.question_id as questionId,a.selected_option_id as selectedOptionId,a.correct,a.submitted_at as submittedAt,
        q.explanation,q.video_id as videoId,q.start_ms as startMs,q.end_ms as endMs,q.excerpt,q.clip_label as label,
        (SELECT id FROM quiz_options WHERE question_id=q.id AND is_correct=1) as correctOptionId
      FROM quiz_answers a JOIN quiz_questions q ON q.id=a.question_id
      WHERE a.attempt_id=? AND a.question_id=?
    `).get(attemptId, questionId) as (Omit<QuizAnswerFeedback, 'correct'|'citation'> & { correct: number; videoId: string; startMs: number; endMs: number; excerpt: string; label: string }) | undefined
    if (!row) throw new Error('Quiz answer not found.')
    const { videoId, startMs, endMs, excerpt, label, ...answer } = row
    return { ...answer, correct: Boolean(answer.correct), citation: { kind: 'transcript', videoId, startMs, endMs, excerpt, label } }
  }
  getQuizAttempt(id: string): QuizAttempt | null {
    const row = this.db.prepare(`SELECT a.id,a.quiz_id as quizId,a.status,a.score,q.question_count as total,a.started_at as startedAt,a.completed_at as completedAt FROM quiz_attempts a JOIN quizzes q ON q.id=a.quiz_id WHERE a.id=?`).get(id) as Omit<QuizAttempt, 'answers'> | undefined
    if (!row) return null
    const answers = this.db.prepare('SELECT question_id as questionId FROM quiz_answers WHERE attempt_id=? ORDER BY submitted_at').all(id) as Array<{ questionId: string }>
    return { ...row, answers: answers.map(answer => this.answerFeedback(id, answer.questionId)) }
  }
  quizAttempts(quizId: string): QuizAttempt[] {
    const rows = this.db.prepare('SELECT id FROM quiz_attempts WHERE quiz_id=? ORDER BY started_at DESC').all(quizId) as Array<{ id: string }>
    return rows.flatMap(row => this.getQuizAttempt(row.id) ?? [])
  }
  startQuizAttempt(quizId: string): QuizAttempt {
    if (!this.getQuiz(quizId)) throw new Error('Quiz not found.')
    const active = this.db.prepare("SELECT id FROM quiz_attempts WHERE quiz_id=? AND status='in_progress'").get(quizId) as { id: string } | undefined
    if (active) return this.getQuizAttempt(active.id)!
    const id = randomUUID(); this.db.prepare('INSERT INTO quiz_attempts (id,quiz_id,status,score,started_at,completed_at) VALUES (?,?,\'in_progress\',NULL,?,NULL)').run(id, quizId, now())
    return this.getQuizAttempt(id)!
  }
  submitQuizAnswer(attemptId: string, questionId: string, optionId: string): QuizAnswerFeedback {
    const transaction = this.db.transaction(() => {
      const attempt = this.db.prepare("SELECT id,quiz_id as quizId,status FROM quiz_attempts WHERE id=?").get(attemptId) as { id: string; quizId: string; status: string } | undefined
      if (!attempt) throw new Error('Quiz attempt not found.')
      const existing = this.db.prepare('SELECT selected_option_id as optionId FROM quiz_answers WHERE attempt_id=? AND question_id=?').get(attemptId, questionId) as { optionId: string } | undefined
      if (existing) {
        if (existing.optionId !== optionId) throw new Error('This answer has already been submitted and cannot be changed.')
        return
      }
      if (attempt.status !== 'in_progress') throw new Error('This quiz attempt is already complete.')
      const question = this.db.prepare('SELECT id FROM quiz_questions WHERE id=? AND quiz_id=?').get(questionId, attempt.quizId)
      if (!question) throw new Error('This question does not belong to the quiz attempt.')
      const option = this.db.prepare('SELECT is_correct as correct FROM quiz_options WHERE id=? AND question_id=?').get(optionId, questionId) as { correct: number } | undefined
      if (!option) throw new Error('This option does not belong to the question.')
      this.db.prepare('INSERT INTO quiz_answers (id,attempt_id,question_id,selected_option_id,correct,submitted_at) VALUES (?,?,?,?,?,?)').run(randomUUID(), attemptId, questionId, optionId, option.correct ? 1 : 0, now())
      const counts = this.db.prepare('SELECT (SELECT count(*) FROM quiz_answers WHERE attempt_id=?) as answered,(SELECT count(*) FROM quiz_questions WHERE quiz_id=?) as total').get(attemptId, attempt.quizId) as { answered: number; total: number }
      if (counts.answered === counts.total) {
        const score = (this.db.prepare('SELECT coalesce(sum(correct),0) as score FROM quiz_answers WHERE attempt_id=?').get(attemptId) as { score: number }).score
        this.db.prepare("UPDATE quiz_attempts SET status='completed',score=?,completed_at=? WHERE id=?").run(score, now(), attemptId)
        this.db.prepare('UPDATE quizzes SET updated_at=? WHERE id=?').run(now(), attempt.quizId)
      }
    })
    transaction()
    return this.answerFeedback(attemptId, questionId)
  }
  createSession(title = 'New analysis', instructionalId: string | null = null): ChatSession { const item = { id: randomUUID(), title, instructionalId, createdAt: now(), updatedAt: now() }; this.db.prepare('INSERT INTO sessions (id,title,instructional_ids,created_at,updated_at) VALUES (@id,@title,@scope,@createdAt,@updatedAt)').run({ ...item, scope: JSON.stringify(instructionalId ? [instructionalId] : []) }); return item }
  /** Which transcripts an instructional has: changes when one is added, removed or made again. Empty when it has none. */
  transcriptFingerprint(instructionalId: string): string { return (this.db.prepare('SELECT t.video_id as videoId, t.created_at as createdAt FROM transcripts t JOIN videos v ON v.id=t.video_id WHERE v.instructional_id=? ORDER BY t.video_id').all(instructionalId) as Array<{ videoId: string; createdAt: string }>).map(row => `${row.videoId}@${row.createdAt}`).join('|') }
  /** The charts made for `key` (the instructionals and the topic), if made from what `fingerprint` describes. */
  /** The charts shown in answers and diagrams as they were before each change, so that changes can be taken back. */
  keepChart(owner: string, index: number, source: string): void { this.db.prepare('INSERT INTO chart_versions (owner, chart, source, created_at) VALUES (?,?,?,?)').run(owner, index, source, now()) }
  takeKeptChart(owner: string, index: number): string | null {
    const row = this.db.prepare('SELECT id, source FROM chart_versions WHERE owner=? AND chart=? ORDER BY id DESC LIMIT 1').get(owner, index) as { id: number; source: string } | undefined
    if (row) this.db.prepare('DELETE FROM chart_versions WHERE id=?').run(row.id)
    return row?.source ?? null
  }
  message(id: string): Pick<ChatMessage, 'text' | 'citations'> | null { const row = this.db.prepare('SELECT text,citations FROM messages WHERE id=?').get(id) as { text: string; citations: string } | undefined; return row ? { text: row.text, citations: JSON.parse(row.citations) } : null }
  rewriteMessage(id: string, text: string, citations: Citation[]): void { this.db.prepare('UPDATE messages SET text=?, citations=? WHERE id=?').run(text, JSON.stringify(citations), id) }
  flowCharts(key: string, fingerprint: string): FlowChartResult | null {
    const row = this.db.prepare('SELECT result FROM flow_charts WHERE key=? AND fingerprint=?').get(key, fingerprint) as { result: string } | undefined
    try { return row ? JSON.parse(row.result) as FlowChartResult : null } catch { return null }
  }
  saveFlowCharts(key: string, fingerprint: string, result: FlowChartResult): void { this.db.prepare('INSERT INTO flow_charts (key, result, fingerprint, created_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET result=excluded.result, fingerprint=excluded.fingerprint, created_at=excluded.created_at').run(key, JSON.stringify(result), fingerprint, now()) }
  /** The recorded map of an instructional, with the transcripts it was made from (as transcriptFingerprint gave them). */
  instructionalMap(instructionalId: string): { map: InstructionalMap; fingerprint: string } | null {
    const row = this.db.prepare('SELECT map, fingerprint FROM instructional_maps WHERE instructional_id=?').get(instructionalId) as { map: string; fingerprint: string } | undefined
    if (!row) return null
    try { return { map: JSON.parse(row.map) as InstructionalMap, fingerprint: row.fingerprint } } catch { return null }
  }
  saveInstructionalMap(instructionalId: string, map: InstructionalMap, fingerprint: string): void { this.db.prepare('INSERT INTO instructional_maps (instructional_id, map, fingerprint, created_at) VALUES (?,?,?,?) ON CONFLICT(instructional_id) DO UPDATE SET map=excluded.map, fingerprint=excluded.fingerprint, created_at=excluded.created_at').run(instructionalId, JSON.stringify(map), fingerprint, now()) }
  /** The conversation kept beside an instructional on the Watch page: the one it already has, or a new one. */
  sessionForInstructional(instructionalId: string, title: string): ChatSession { const row = this.db.prepare('SELECT id FROM sessions WHERE instructional_ids=? ORDER BY updated_at DESC LIMIT 1').get(JSON.stringify([instructionalId])) as { id: string } | undefined; return (row && this.listSessions().find(session => session.id === row.id)) || this.createSession(title, instructionalId) }
  deleteSession(id: string): boolean { const tx = this.db.transaction(() => { const ids = this.db.prepare('SELECT id FROM analysis_turns WHERE session_id=?').all(id) as Array<{ id: string }>; for (const turn of ids) this.db.prepare('DELETE FROM analysis_tool_calls WHERE turn_id=?').run(turn.id); this.db.prepare('DELETE FROM analysis_turns WHERE session_id=?').run(id); this.db.prepare('DELETE FROM messages WHERE session_id=?').run(id); const diagramIds = this.db.prepare('SELECT id FROM diagrams WHERE session_id=?').all(id) as Array<{ id: string }>; for (const diagram of diagramIds) this.db.prepare('DELETE FROM diagram_annotations WHERE diagram_id=?').run(diagram.id); this.db.prepare('DELETE FROM diagrams WHERE session_id=?').run(id); return this.db.prepare('DELETE FROM sessions WHERE id=?').run(id).changes > 0 }); return tx() }
  /** Empties a conversation and keeps it: its messages and audit trail go, and the analyst starts from nothing next time. */
  clearSession(id: string): void { this.db.transaction(() => { this.db.prepare('DELETE FROM analysis_tool_calls WHERE turn_id IN (SELECT id FROM analysis_turns WHERE session_id=?)').run(id); this.db.prepare('DELETE FROM analysis_turns WHERE session_id=?').run(id); this.db.prepare('DELETE FROM messages WHERE session_id=?').run(id); this.db.prepare('UPDATE sessions SET response_id=NULL, conversation_id=NULL WHERE id=?').run(id) })() }
  listSessions(): ChatSession[] { return (this.db.prepare('SELECT id,title,instructional_ids as scope,created_at as createdAt,updated_at as updatedAt FROM sessions ORDER BY updated_at DESC').all() as Array<Omit<ChatSession, 'instructionalId'> & { scope: string }>).map(({ scope, ...session }) => ({ ...session, instructionalId: (JSON.parse(scope) as string[])[0] ?? null })) }
  /** Whether a question was ever asked. Opening an instructional makes its conversation, which stays empty until then. */
  anyQuestionAsked(): boolean { return this.db.prepare("SELECT 1 FROM messages WHERE role='user' LIMIT 1").get() !== undefined }
  conversationId(sessionId: string): string | null { const row = this.db.prepare('SELECT conversation_id FROM sessions WHERE id=?').get(sessionId) as { conversation_id: string | null } | undefined; return row?.conversation_id ?? null }
  setConversationId(sessionId: string, conversationId: string): void { this.db.prepare('UPDATE sessions SET conversation_id=? WHERE id=?').run(conversationId, sessionId) }
  responseId(sessionId: string): string | null { const row = this.db.prepare('SELECT response_id FROM sessions WHERE id=?').get(sessionId) as { response_id: string | null } | undefined; return row?.response_id ?? null }
  setResponseId(sessionId: string, responseId: string): void { this.db.prepare('UPDATE sessions SET response_id=? WHERE id=?').run(responseId, sessionId) }
  messages(sessionId: string): ChatMessage[] { return (this.db.prepare('SELECT id,session_id as sessionId,role,text,citations,legacy_unverified as legacyUnverified,created_at as createdAt FROM messages WHERE session_id=? ORDER BY created_at').all(sessionId) as Array<Omit<ChatMessage,'citations'|'legacyUnverified'> & { citations: string; legacyUnverified: number }>).map(x => ({ ...x, legacyUnverified: Boolean(x.legacyUnverified), citations: JSON.parse(x.citations) })) }
  addMessage(sessionId: string, role: ChatMessage['role'], text: string, citations: Citation[] = []): ChatMessage { const item = { id: randomUUID(), sessionId, role, text, citations, createdAt: now() }; this.db.prepare('INSERT INTO messages (id,session_id,role,text,citations,created_at) VALUES (@id,@sessionId,@role,@text,@citations,@createdAt)').run({ ...item, citations: JSON.stringify(citations) }); this.db.prepare('UPDATE sessions SET updated_at=? WHERE id=?').run(now(), sessionId); return item }
  createTurn(sessionId: string, model: string, retainedTokens: number): AnalysisTurn { const ordinal = (this.db.prepare('SELECT count(*) as count FROM analysis_turns WHERE session_id=?').get(sessionId) as { count: number }).count + 1; const item = { id: randomUUID(), sessionId, ordinal, status: 'running' as const, model, promptVersion: 'evidence-v1', responseId: null, inputTokens: null, outputTokens: null, totalTokens: null, retainedTokens, latencyMs: null, error: null, createdAt: now(), completedAt: null }; this.db.prepare('INSERT INTO analysis_turns VALUES (@id,@sessionId,@ordinal,@status,@model,@promptVersion,@responseId,@inputTokens,@outputTokens,@totalTokens,@retainedTokens,@latencyMs,@error,@createdAt,@completedAt)').run(item); return item }
  completeTurn(id: string, patch: Partial<Pick<AnalysisTurn,'responseId'|'inputTokens'|'outputTokens'|'totalTokens'|'latencyMs'|'error'>> = {}): void { this.db.prepare('UPDATE analysis_turns SET status=@status,response_id=@responseId,input_tokens=@inputTokens,output_tokens=@outputTokens,total_tokens=@totalTokens,latency_ms=@latencyMs,error=@error,completed_at=@completedAt WHERE id=@id').run({ id, status: 'completed', ...patch, responseId: patch.responseId ?? null, inputTokens: patch.inputTokens ?? null, outputTokens: patch.outputTokens ?? null, totalTokens: patch.totalTokens ?? null, latencyMs: patch.latencyMs ?? null, error: patch.error ?? null, completedAt: now() }) }
  failTurn(id: string, error: string, latencyMs: number): void { this.db.prepare('UPDATE analysis_turns SET status=?,error=?,latency_ms=?,completed_at=? WHERE id=?').run('failed', error, latencyMs, now(), id) }
  turns(sessionId: string): AnalysisTurn[] { return this.db.prepare('SELECT id,session_id as sessionId,ordinal,status,model,prompt_version as promptVersion,response_id as responseId,input_tokens as inputTokens,output_tokens as outputTokens,total_tokens as totalTokens,retained_tokens as retainedTokens,latency_ms as latencyMs,error,created_at as createdAt,completed_at as completedAt FROM analysis_turns WHERE session_id=? ORDER BY ordinal').all(sessionId) as AnalysisTurn[] }
  retainedTokens(sessionId: string): number { return (this.db.prepare("SELECT coalesce(sum(coalesce(total_tokens, retained_tokens)),0) as total FROM analysis_turns WHERE session_id=? AND status='completed'").get(sessionId) as { total: number }).total }
  addToolCall(turnId: string, sequence: number, name: string, args: unknown, result: unknown, evidenceIds: string[] = [], error: string | null = null, latencyMs: number | null = null): void { const item = { id: randomUUID(), turnId, sequence, name, arguments: JSON.stringify(args), resultSummary: JSON.stringify(result).slice(0, 4_000), evidenceIds: JSON.stringify(evidenceIds), status: error ? 'failed' : 'completed', latencyMs, error, createdAt: now() }; this.db.prepare('INSERT INTO analysis_tool_calls VALUES (@id,@turnId,@sequence,@name,@arguments,@resultSummary,@evidenceIds,@status,@latencyMs,@error,@createdAt)').run(item) }
  audit(turnId: string): AnalysisToolCall[] { return (this.db.prepare('SELECT id,turn_id as turnId,sequence,name,arguments,result_summary as resultSummary,evidence_ids as evidenceIds,status,latency_ms as latencyMs,error,created_at as createdAt FROM analysis_tool_calls WHERE turn_id=? ORDER BY sequence').all(turnId) as Array<Omit<AnalysisToolCall,'evidenceIds'> & { evidenceIds: string }>).map(row => ({ ...row, evidenceIds: JSON.parse(row.evidenceIds) })) }
  replaceVisualFrames(videoId: string, frames: Omit<VisualFrame,'id'|'videoId'|'createdAt'>[]): void { const tx = this.db.transaction(() => { this.db.prepare('DELETE FROM visual_frames WHERE video_id=?').run(videoId); const stmt = this.db.prepare('INSERT INTO visual_frames VALUES (?,?,?,?,?,?,?,?,?,?)'); for (const frame of frames) stmt.run(randomUUID(), videoId, frame.timestampMs, frame.path, frame.width, frame.height, frame.fingerprint, frame.version, frame.sceneScore, now()) }); tx() }
  /** The path of the last frame at or before a moment of a video, or null. */
  frameBefore(videoId: string, positionMs: number): string | null { return (this.db.prepare('SELECT path FROM visual_frames WHERE video_id=? AND timestamp_ms<=? ORDER BY timestamp_ms DESC LIMIT 1').get(this.canonicalVideoId(videoId), positionMs) as { path: string } | undefined)?.path ?? null }
  visualFrames(videoId: string, startMs?: number, endMs?: number, limit = 12): VisualFrame[] { const where = startMs === undefined ? '' : ' AND timestamp_ms>=? AND timestamp_ms<=?'; const args: unknown[] = [this.canonicalVideoId(videoId)]; if (startMs !== undefined) args.push(startMs, endMs ?? startMs); args.push(limit); return this.db.prepare(`SELECT id,video_id as videoId,timestamp_ms as timestampMs,path,width,height,fingerprint,version,scene_score as sceneScore,created_at as createdAt FROM visual_frames WHERE video_id=?${where} ORDER BY timestamp_ms LIMIT ?`).all(...args) as VisualFrame[] }
}
