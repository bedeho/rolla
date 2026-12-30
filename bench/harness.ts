// The benchmark's Electron side, started by scripts/bench.mjs (run `npm run bench` for help).
// It runs inside Electron because the app's database driver is built for it and the saved API
// key can only be decrypted there.
//
// BENCH_MODE=snapshot  copies the instructionals named in bench/library.json, and nothing else
//                      from Rolla's library, into the benchmark folder, so every run asks the
//                      same questions of the same library.
// BENCH_MODE=run       asks the analyst the benchmark questions on a copy of that snapshot, through
//                      the app's own AnalysisService, metering every model request. BENCH_RUNS lists
//                      the runs, each with its model, budget and folder: one after the other, or at
//                      the same time with BENCH_PARALLEL=1. All are in this one process so the
//                      keychain is asked for each saved key at most once.
// BENCH_MODE=chapters  makes chapters for some of the chapter benchmark's test videos as the app does.
// BENCH_MODE=import    copies the flow charts already saved in Rolla's chats into the chart folder.
// BENCH_MODE=page      draws every chart there with the app's own renderer, for the review page.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { app, safeStorage } from 'electron'
import Database from 'better-sqlite3'
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AppDatabase } from '../src/main/database'
import { AnalysisService } from '../src/main/analysis'
import { OpenAIAccess } from '../src/main/openai-access'
import { renderAnnotatedFrame } from '../src/main/annotation-render'
import type { AnalysisModel, ReasoningEffort } from '../src/shared/models'
import { askForChapters } from '../src/main/chapter-maker'
import { chapterCostMicros } from '../src/shared/chapter-maker'
import { draftChapters, requestsFor, type DraftChapter } from '../src/shared/chapter-draft'
import { displayTitle } from '../src/shared/instructional-title'
import { nameVideos } from '../src/shared/video-names'
import { CHAPTER_MODEL } from '../src/shared/models'
import { sampleOf, type BenchVideo } from './chapters'
import { BudgetReached, SpendMeter } from './meter'
import { scoreAnswer, type Question } from './score'
import { copyLibrary, drawCharts, importSavedCharts, saveChart } from './charts'
import { RESULTS_FORMAT, renderHtml, renderReport, type QuestionResult, type RunResults } from './report'

const env = (name: string, fallback?: string): string => {
  const value = process.env[name] ?? fallback
  if (value === undefined) throw new Error(`${name} is not set.`)
  return value
}
const ROLLA_DATA = join(homedir(), 'Library', 'Application Support', 'Rolla')
const SNAPSHOT_DB = 'library-snapshot.sqlite'
const SNAPSHOT_META = 'snapshot.json'
/** Stands in for the source of a video this process cannot read, so no frame request starts an iCloud download. */
const UNREADABLE_PREFIX = '/nonexistent/rolla-bench/'

interface SnapshotMeta { createdAt: string; instructionals: string[]; videos: number; readableVideos: number; readable: string[] }

/** Whether this process can read the start of a file that is really on disk (not only in iCloud). */
function readable(path: string): boolean {
  try {
    if (!existsSync(path) || statSync(path).blocks === 0) return false
    const fd = openSync(path, 'r'); try { return readSync(fd, Buffer.alloc(1), 0, 1, 0) === 1 } finally { closeSync(fd) }
  } catch { return false }
}

/** Chats, quizzes, diagrams, imports and processing records: none of it belongs in a benchmark library. */
const HISTORY_TABLES = new Set(['sessions', 'messages', 'analysis_turns', 'analysis_tool_calls', 'quizzes', 'quiz_questions', 'quiz_options', 'quiz_attempts', 'quiz_answers', 'diagrams', 'diagram_annotations', 'folder_import_jobs', 'folder_import_items', 'processing_jobs', 'processing_events', 'fanatics_links'])

/**
 * Removes from the copy everything but the kept instructionals: other instructionals with their
 * parts, transcripts, search index, chapters and labels, and all history. A table a later app
 * version adds is filtered by its instructional_id or video_id column, or else emptied.
 */
function keepOnly(db: Database.Database, instructionalIds: string[]): void {
  const marks = instructionalIds.map(() => '?').join(',')
  const keptVideos = `(SELECT id FROM videos WHERE instructional_id IN (${marks}))`
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'transcript_fts_%'").all() as Array<{ name: string }>).map(row => row.name)
  const columns = (table: string) => (db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as Array<{ name: string }>).map(row => row.name)
  const remove = (table: string, where = '') => db.prepare(`DELETE FROM "${table}"${where ? ` WHERE ${where}` : ''}`).run(...(where ? instructionalIds : []))
  db.transaction(() => {
    // Videos go last: the other filters find the kept parts through them.
    for (const table of tables.filter(name => name !== 'videos' && name !== 'labels')) {
      const has = columns(table)
      if (HISTORY_TABLES.has(table)) remove(table)
      else if (table === 'instructionals') remove(table, `id NOT IN (${marks})`)
      else if (has.includes('instructional_id')) remove(table, `instructional_id NOT IN (${marks})`)
      else if (has.includes('video_id')) remove(table, `video_id NOT IN ${keptVideos}`)
      else remove(table)
    }
    remove('labels', `id NOT IN (SELECT label_id FROM instructional_labels WHERE instructional_id IN (${marks}))`)
    remove('videos', `instructional_id NOT IN (${marks})`)
  })()
}

async function snapshot(): Promise<void> {
  const dataDir = env('BENCH_DATA_DIR')
  const library = JSON.parse(readFileSync(env('BENCH_LIBRARY'), 'utf8')) as { instructionals: Array<{ id: string; title: string }> }
  const keep = library.instructionals.map(item => item.id)
  mkdirSync(dataDir, { recursive: true })
  const target = join(dataDir, SNAPSHOT_DB)
  await copyLibrary(join(ROLLA_DATA, 'library.sqlite'), target)
  const db = new Database(target)
  const found = (db.prepare(`SELECT id FROM instructionals WHERE id IN (${keep.map(() => '?').join(',')})`).all(...keep) as Array<{ id: string }>).map(row => row.id)
  const missing = library.instructionals.filter(item => !found.includes(item.id))
  if (missing.length) throw new Error(`Not in your library: ${missing.map(item => item.title).join(', ')}.`)
  keepOnly(db, keep)
  const videos = db.prepare('SELECT id, source_path AS path FROM videos').all() as Array<{ id: string; path: string }>
  const kept: string[] = []
  const repoint = db.prepare('UPDATE videos SET source_path=? WHERE id=?')
  for (const video of videos) { if (readable(video.path)) kept.push(video.id); else repoint.run(`${UNREADABLE_PREFIX}${video.id}`, video.id) }
  db.exec('VACUUM')
  db.close()
  rmSync(join(dataDir, 'store-catalog.sqlite'), { force: true })
  const meta: SnapshotMeta = { createdAt: new Date().toISOString(), instructionals: library.instructionals.map(item => item.title), videos: videos.length, readableVideos: kept.length, readable: kept }
  writeFileSync(join(dataDir, SNAPSHOT_META), JSON.stringify(meta, null, 2))
  console.log(`[bench] Snapshot of ${meta.instructionals.join(', ')}: ${videos.length} videos (${kept.length} readable for frames), written to ${dataDir}`)
}

// The decrypted key, kept for the next run of this process: each decryption can show a keychain prompt.
let decrypted: string | null = null
/**
 * The OpenAI key for a live run: OPENAI_API_KEY when set, so no keychain prompt appears (macOS asks
 * every time this development Electron reads an entry another build created). Otherwise the key
 * saved in Rolla's settings, or in those of another copy of Rolla (--key-from).
 */
async function savedKey(): Promise<string> {
  const fromEnv = process.env.OPENAI_API_KEY?.trim()
  if (fromEnv) return fromEnv
  if (decrypted !== null) return decrypted
  console.log('[bench] OPENAI_API_KEY is not set: decrypting the key saved in Rolla (macOS may ask for your password).')
  const settings = JSON.parse(readFileSync(join(env('BENCH_KEY_FROM', '') || ROLLA_DATA, 'settings.json'), 'utf8')) as Record<string, unknown>
  const encrypted = settings.apiKey
  if (typeof encrypted !== 'string' || !encrypted) throw new Error('Rolla has no saved OpenAI key.')
  try {
    decrypted = (await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'))).result
    return decrypted
  } catch {
    throw new Error(`The saved key cannot be decrypted with the keychain entry "${app.getName()} Safe Storage". It may have been saved under another app name: try --keychain-name with that name, or enter the key again in Rolla's Settings.`)
  }
}

/** The fetch of a real request, saved before any run's meter replaces the global one. */
const realFetch = globalThis.fetch.bind(globalThis)

/**
 * What the run that is asking uses: its meter, and the app's warnings during its question. Runs made
 * at the same time share this process, so each request and warning has to find its own run.
 */
const current = new AsyncLocalStorage<{ meter: SpendMeter; warnings: string[] }>()
const warn = console.warn.bind(console)
console.warn = (...args: unknown[]) => { current.getStore()?.warnings.push(args.map(String).join(' ')); warn(...args) }

/** The replies of earlier chart rounds, one file each. A fresh round reads none of them, and keeps its own. */
function keptReplies(dir: string, fresh: boolean): { get(key: string): string | undefined; set(key: string, reply: string): void } {
  const file = (key: string) => join(dir, `${key}.json`)
  return {
    get: key => (!fresh && existsSync(file(key)) ? readFileSync(file(key), 'utf8') : undefined),
    set: (key, reply) => { mkdirSync(dir, { recursive: true }); writeFileSync(file(key), reply) },
  }
}

async function run(model: AnalysisModel, runDir: string, budgetUsd: number): Promise<void> {
  const dataDir = env('BENCH_DATA_DIR')
  const dry = env('BENCH_DRY', '0') === '1'
  const effort = env('BENCH_EFFORT') as ReasoningEffort
  const only = new Set(env('BENCH_ONLY', '').split(',').filter(Boolean))
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0) throw new Error('Each run needs a budget above 0.')
  const meta = JSON.parse(readFileSync(join(dataDir, SNAPSHOT_META), 'utf8')) as SnapshotMeta
  const questions = (JSON.parse(readFileSync(env('BENCH_QUESTIONS'), 'utf8')) as Question[]).filter(question => !only.size || only.has(question.id))
  if (!questions.length) throw new Error('No questions match BENCH_ONLY.')

  mkdirSync(runDir, { recursive: true })
  const dbPath = join(runDir, 'library.sqlite')
  copyFileSync(join(dataDir, SNAPSHOT_DB), dbPath)
  const key = dry ? 'dry-run-key' : await savedKey()
  const charts = env('BENCH_CHARTS', '0') === '1'
  const meter = new SpendMeter({ budgetUsd, dry, fetch: realFetch, replies: charts ? keptReplies(join(dataDir, 'replies'), env('BENCH_FRESH', '0') === '1') : undefined })
  globalThis.fetch = (input, init) => {
    const asking = current.getStore()
    if (!asking) throw new Error('A request was made outside any run, so nothing would count what it costs.')
    return asking.meter.fetch(input, init)
  }

  if (charts) {
    // Charts already made would be shown again instead of being made with the rules as they are now.
    const raw = new Database(dbPath); if (raw.prepare("SELECT 1 FROM sqlite_master WHERE name='flow_charts'").get()) raw.prepare('DELETE FROM flow_charts').run(); raw.close()
  }
  const db = new AppDatabase(dbPath)
  const access = new OpenAIAccess(() => key)
  // No store catalogue: the benchmark may refer to no instructional outside bench/library.json.
  const service = new AnalysisService(db, access, renderAnnotatedFrame)
  const results: QuestionResult[] = []
  const startedAt = new Date().toISOString()
  let stopped = false

  for (const question of questions) {
    const empty = { checks: [], score: null, costUsd: 0, requests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, maxInputTokens: 0, images: 0, tools: [], seconds: 0, firstTextSeconds: null, modelSeconds: 0, slowestRequestSeconds: 0, diagramRepaired: false }
    if (stopped) { results.push({ id: question.id, kind: question.kind, question: question.question, status: 'skipped', ...empty }); continue }
    console.log(`[bench] ${question.id}: asking (spent so far $${meter.spentUsd.toFixed(3)})`)
    meter.startQuestion(question.id)
    const session = db.createSession(`Benchmark ${question.id}`, question.instructionalId ?? null)
    const started = Date.now(); let firstText: number | null = null; let diagramRepaired = false
    const warnings: string[] = []
    let status: QuestionResult['status'] = 'answered'; let error: string | undefined
    let answer: Awaited<ReturnType<AnalysisService['answer']>> | null = null
    try {
      answer = await current.run({ meter, warnings }, () => service.answer(session.id, question.question,
        () => { firstText ??= Date.now() },
        tool => { if (tool.startsWith('Repairing diagram')) diagramRepaired = true; console.log(`[bench]   · ${tool}`) },
        () => undefined, model, effort))
    } catch (caught) {
      const reached = caught instanceof BudgetReached || (caught instanceof Error && caught.cause instanceof BudgetReached) || String(caught).includes('Benchmark budget')
      status = reached ? 'budget' : 'failed'; error = caught instanceof Error ? caught.message : String(caught)
      if (reached) stopped = true
    }
    await meter.settle()
    const mine = meter.requests.filter(request => request.questionId === question.id)
    const turn = db.turns(session.id)[0]
    const tools = turn ? db.audit(turn.id).map(call => `${call.name}${call.status === 'failed' ? ' (failed)' : ''}`) : []
    const hasDiagram = Boolean(answer?.text.includes('```mermaid'))
    const scored = answer ? scoreAnswer(question, {
      text: answer.text,
      citations: answer.citations.map(citation => ({ kind: citation.kind ?? 'transcript', videoId: citation.videoId, startMs: citation.startMs, endMs: citation.endMs, annotated: Boolean(citation.annotations?.length) })),
      instructionalOf: videoId => db.getVideo(videoId)?.instructionalId,
      diagramValid: hasDiagram ? !warnings.some(line => line.includes('clip-marker issues')) : null,
    }) : null
    const result: QuestionResult = {
      id: question.id, kind: question.kind, question: question.question, status, error, text: answer?.text,
      checks: scored?.checks ?? [], score: scored?.score ?? null,
      costUsd: mine.reduce((sum, request) => sum + request.costUsd, 0), requests: mine.length,
      inputTokens: mine.reduce((sum, request) => sum + request.inputTokens, 0),
      cachedTokens: mine.reduce((sum, request) => sum + request.cachedTokens, 0),
      outputTokens: mine.reduce((sum, request) => sum + request.outputTokens, 0),
      maxInputTokens: Math.max(0, ...mine.map(request => request.inputTokens)),
      images: mine.at(-1)?.images ?? 0,
      tools, seconds: (Date.now() - started) / 1000, firstTextSeconds: firstText === null ? null : (firstText - started) / 1000,
      modelSeconds: mine.reduce((sum, request) => sum + request.ms, 0) / 1000, slowestRequestSeconds: Math.max(0, ...mine.map(request => request.ms)) / 1000, diagramRepaired,
    }
    results.push(result)
    writeFileSync(join(runDir, `${question.id}.json`), JSON.stringify({ ...result, citations: answer?.citations ?? [], requests: mine }, null, 2))
    if (question.instructionalId && answer) saveChart(runDir, db, { instructionalId: question.instructionalId, question: question.question, text: answer.text, citations: answer.citations, at: new Date().toISOString(), label: env('BENCH_NOTE', '') || `Round of ${startedAt.slice(0, 10)}`, costUsd: result.costUsd })
    console.log(`[bench] ${question.id}: ${status}, score ${result.score === null ? '—' : Math.round(result.score * 100) + '%'}, $${result.costUsd.toFixed(3)}, ${mine.length} requests`)
  }

  db.close()
  const runResults: RunResults = {
    format: RESULTS_FORMAT, startedAt, finishedAt: new Date().toISOString(), model, effort, dry, budgetUsd, spentUsd: meter.spentUsd,
    commit: env('BENCH_COMMIT', 'unknown'),
    snapshot: { createdAt: meta.createdAt, instructionals: meta.instructionals, videos: meta.videos, readableVideos: meta.readableVideos },
    questions: results,
  }
  writeFileSync(join(runDir, 'results.json'), JSON.stringify(runResults, null, 2))
  writeFileSync(join(runDir, 'requests.json'), JSON.stringify(meter.requests, null, 2))
  writeFileSync(join(runDir, 'report.md'), renderReport(runResults))
  writeFileSync(join(runDir, 'report.html'), renderHtml([runResults]))
  // The copy of the library is only needed while the run lasts.
  for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true })
  if (meter.reused) console.log(`[bench] ${meter.reused} requests were the same as in an earlier round and cost nothing.`)
  console.log(`[bench] Done: ${dry ? 'nothing spent (dry run)' : `$${meter.spentUsd.toFixed(3)} spent`}. Report: ${join(runDir, 'report.md')}`)
}

/** At most this many requests in all, retries included, for each video asked for. */
const REQUESTS_PER_VIDEO = 2

/** Makes chapters for test videos of as many instructors as there are, and saves them with what they cost. bench-chapters.mjs scores them. */
async function makeChapters(): Promise<void> {
  const dir = env('BENCH_DATA_DIR'), runDir = env('BENCH_RUN_DIR'), dry = env('BENCH_DRY') === '1', wanted = Number(env('BENCH_VIDEOS'))
  const corpus = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as { videos: BenchVideo[] }
  const videos = sampleOf(corpus.videos.filter(video => video.split === 'test'), text => createHash('sha1').update(text).digest('hex')).slice(0, wanted)
  const characters = (video: BenchVideo) => video.lines.reduce((sum, line) => sum + line.text.length, 0)
  const estimatedUsd = videos.reduce((sum, video) => sum + chapterCostMicros(characters(video), requestsFor(characters(video))), 0) / 1e6
  console.log(`[bench] ${videos.length} videos, ${new Set(videos.map(video => video.group)).size} instructors, ${videos.reduce((sum, video) => sum + requestsFor(characters(video)), 0)} requests, about $${estimatedUsd.toFixed(3)}.`)
  const key = dry ? 'dry-run-key' : await savedKey()
  let sent = 0
  const counted: typeof fetch = (input, init) => { if (++sent > videos.length * REQUESTS_PER_VIDEO) throw new BudgetReached('Benchmark budget of requests spent.'); return realFetch(input, init) }
  const meter = new SpendMeter({ budgetUsd: Number(env('BENCH_BUDGET_USD')), dry, fetch: counted, replies: keptReplies(join(dir, 'replies', 'paid'), false) })
  globalThis.fetch = meter.fetch
  const ask = askForChapters(new OpenAIAccess(() => key))
  const made: Array<{ id: string; ms: number; chapters: DraftChapter[] | null; error?: string }> = []
  let next = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < videos.length) {
      const video = videos[next++], started = Date.now()
      const name = nameVideos([{ id: video.id, title: video.title, sourcePath: `/course/${video.title}.mp4` }]).names.get(video.id) ?? video.title
      try {
        const chapters = await draftChapters(ask, { instructional: displayTitle(video.instructional).title, name, lines: video.lines, durationMs: video.durationMs })
        made.push({ id: video.id, ms: Date.now() - started, chapters })
        console.log(`[bench] ${name}: ${chapters.length} chapters in ${((Date.now() - started) / 1000).toFixed(0)} s`)
      } catch (error) {
        made.push({ id: video.id, ms: Date.now() - started, chapters: null, error: error instanceof Error ? error.message : String(error) })
        console.log(`[bench] ${name}: failed, ${error instanceof Error ? error.message : error}`)
      }
    }
  }))
  await meter.settle()
  mkdirSync(runDir, { recursive: true })
  writeFileSync(join(runDir, 'made.json'), JSON.stringify({ at: new Date().toISOString(), model: CHAPTER_MODEL, estimatedUsd, spentUsd: meter.spentUsd, requests: meter.requests, videos: made }, null, 1))
  console.log(`[bench] ${dry ? 'Dry run' : `$${meter.spentUsd.toFixed(3)} spent`}, ${meter.requests.length} requests. ${runDir}`)
}

// The keychain entry that protects Rolla's saved keys belongs to the app's name. A key saved
// before the app was renamed is still protected by the entry of its old name.
app.setName(env('BENCH_KEYCHAIN_NAME', 'Rolla'))
app.setPath('userData', join(env('BENCH_DATA_DIR'), 'electron-profile'))
app.on('window-all-closed', () => { /* offscreen render windows come and go; keep running */ })
app.whenReady().then(async () => {
  try {
    const mode = env('BENCH_MODE')
    if (mode === 'snapshot') await snapshot()
    else if (mode === 'chapters') await makeChapters()
    else if (mode === 'import') await importSavedCharts(join(env('BENCH_IMPORT_FROM', '') || ROLLA_DATA, 'library.sqlite'), env('BENCH_DATA_DIR'), env('BENCH_NOTE', ''))
    else if (mode === 'page') await drawCharts(env('BENCH_DATA_DIR'), env('BENCH_DRAW_PAGE'), JSON.parse(readFileSync(env('BENCH_LIBRARY'), 'utf8')).instructionals)
    else {
      const runs = JSON.parse(env('BENCH_RUNS')) as Array<{ model: AnalysisModel; runDir: string; budgetUsd: number }>
      const start = ({ model, runDir, budgetUsd }: (typeof runs)[number], index: number) => { console.log(`[bench] Run ${index + 1} of ${runs.length}: ${model}`); return run(model, runDir, budgetUsd) }
      if (env('BENCH_PARALLEL', '0') === '1') {
        // Asked for once, before every run asks the keychain for it at the same time.
        if (env('BENCH_DRY', '0') !== '1') await savedKey()
        // One that fails must not end the others: what they have asked is paid for.
        const failed = (await Promise.allSettled(runs.map(start))).filter(result => result.status === 'rejected')
        if (failed.length) throw new Error(failed.map(result => String(result.reason)).join('; '))
      } else for (const [index, item] of runs.entries()) await start(item, index)
    }
    app.exit(0)
  } catch (error) {
    console.error('[bench] Failed:', error instanceof Error ? error.message : error)
    // A failed run leaves no copy of the library behind, and no folder if nothing else was written.
    const runDir = process.env.BENCH_RUN_DIR
    if (runDir && existsSync(runDir)) {
      for (const suffix of ['', '-wal', '-shm']) rmSync(join(runDir, `library.sqlite${suffix}`), { force: true })
      if (!readdirSync(runDir).length) rmSync(runDir, { recursive: true })
    }
    app.exit(1)
  }
})
