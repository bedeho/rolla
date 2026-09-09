import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, shell } from 'electron'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { AppDatabase } from './database'
import { AnalysisService } from './analysis'
import { DiagramService } from './diagram-service'
import { QuizGenerationService } from './quiz-service'
import { createCoverThumbnail, MediaProcessor } from './media'
import { inspectInstructionalFolder, inspectMediaPaths, instructionalFolders, instructionalTitle, type ImportedFile } from './library-import'
import { ProcessingJobManager } from './job-manager'
import { FolderImportManager } from './folder-import-manager'
import type { AnalysisEvent, AnalysisModel, Diagram, DiagramAnnotation, DiagramKind, FolderImportPreview, Instructional, ProcessingLogEntry, QuizGenerationInput, ReasoningEffort, Video } from '../shared/types'
import { mediaPathFromUrl, mediaUrl } from '../shared/media-url'

let db: AppDatabase; let processor: ProcessingJobManager; let folderImporter: FolderImportManager; let media: MediaProcessor; let analysis: AnalysisService; let diagrams: DiagramService; let quizzes: QuizGenerationService; let window: BrowserWindow | null = null
const thumbnailJobs = new Set<string>()
let thumbnailQueue = Promise.resolve()
const isPrimaryInstance = app.requestSingleInstanceLock()
const processingLog: ProcessingLogEntry[] = []
const dataRoot = () => app.getPath('userData'); const settingsPath = () => join(dataRoot(), 'settings.json')
const processorLogPath = () => join(dataRoot(), 'logs', 'processor.log')
const MAX_PROCESSOR_LOG_BYTES = 5 * 1024 * 1024
function apiKey(): string | null { try { const encrypted = JSON.parse(readFileSync(settingsPath(), 'utf8')).apiKey; return encrypted ? safeStorage.decryptString(Buffer.from(encrypted, 'base64')) : null } catch { return null } }
function sendToRenderer(channel: string, ...args: unknown[]): void {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
  window.webContents.send(channel, ...args)
}
function send(event: AnalysisEvent): void { sendToRenderer('analysis:event', event) }
function log(message: string, videoId?: string): void { const entry = { at: new Date().toLocaleTimeString(), videoId, message }; processingLog.unshift(entry); processingLog.splice(100); mkdirSync(join(dataRoot(), 'logs'), { recursive: true }); const path = processorLogPath(); if (existsSync(path) && statSync(path).size >= MAX_PROCESSOR_LOG_BYTES) writeFileSync(path, ''); appendFileSync(path, `${new Date().toISOString()}${videoId ? ` [${videoId}]` : ''} ${message}\n`); console.info(`[processor] ${message}`); sendToRenderer('library:log', entry) }
function queueCoverThumbnail(instructional: Instructional): void {
  if (!instructional.coverPath || instructional.coverThumbnailPath || thumbnailJobs.has(instructional.id)) return
  thumbnailJobs.add(instructional.id)
  thumbnailQueue = thumbnailQueue.catch(() => undefined).then(async () => {
    const thumbnailPath = await createCoverThumbnail(instructional.coverPath!, instructional.id, join(dataRoot(), 'assets', 'covers'))
    if (!thumbnailPath) return
    db.updateInstructionalCoverThumbnail(instructional.id, thumbnailPath)
    sendToRenderer('library:cover-thumbnail', instructional.id)
  }).finally(() => thumbnailJobs.delete(instructional.id))
}
function backfillCoverThumbnails(): void { for (const instructional of db.listInstructionals()) queueCoverThumbnail(instructional) }
const mediaTypes: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' }
function readMediaRange(path: string, start: number, length: number): ArrayBuffer {
  const buffer = Buffer.allocUnsafe(length)
  const descriptor = openSync(path, 'r')
  try { readSync(descriptor, buffer, 0, length, start) } finally { closeSync(descriptor) }
  return Uint8Array.from(buffer).buffer
}
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
function diagramPdfHtml(diagram: Diagram, annotations: DiagramAnnotation[]): string {
  const graph = diagram.graph; if (!graph) throw new Error('This diagram has no generated graph to export.')
  const label = (nodeId: string, fallback: string) => annotations.find(item => item.nodeId === nodeId && !item.needsReview)?.label || fallback
  const children = (parentId: string | null) => graph.nodes.filter(node => (annotations.find(item => item.nodeId === node.id && !item.needsReview)?.parentId ?? node.parentId) === parentId)
  const rows = (parentId: string | null, depth = 0): string => children(parentId).map(node => `<li style="margin-left:${depth * 18}px"><strong>${escapeHtml(label(node.id, node.label))}</strong> <span class="kind">${escapeHtml(node.kind.replace('_', ' '))}</span><br><span>${escapeHtml(node.description)}</span>${node.ports.length ? `<br><span class="ports">Ports: ${escapeHtml(node.ports.map(port => `${port.direction}: ${port.label}`).join(' · '))}</span>` : ''}${node.evidence.length ? `<br><span class="evidence">Evidence: ${escapeHtml(node.evidence.map(citation => `${citation.kind ?? 'transcript'} ${Math.floor(citation.startMs / 1000)}s`).join(', '))}</span>` : ''}</li>${rows(node.id, depth + 1)}`).join('')
  const transitions = graph.transitions.map(edge => { const from = graph.nodes.find(node => node.id === edge.source); const to = graph.nodes.find(node => node.id === edge.target); return `<li><strong>${escapeHtml(label(edge.source, from?.label ?? edge.source))}</strong> → <strong>${escapeHtml(label(edge.target, to?.label ?? edge.target))}</strong><br>${escapeHtml(edge.label)}${edge.guard ? ` <span class="guard">[${escapeHtml(edge.guard)}]</span>` : ''}${edge.effect ? ` / ${escapeHtml(edge.effect)}` : ''}</li>` }).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4 landscape;margin:14mm}body{font:11pt -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#172016}h1{font-size:25pt;margin:0 0 4px}h2{font-size:15pt;border-bottom:1px solid #aebca8;padding-bottom:5px;margin:18px 0 8px}.eyebrow,.kind,.ports,.evidence{color:#56704e;font-size:9pt;text-transform:uppercase;letter-spacing:.05em}.meta{color:#51604e;margin:0 0 12px}.note{padding:10px 12px;background:#eef4ea;border-left:4px solid #789466;border-radius:3px}ul{margin:6px 0;padding-left:20px}li{break-inside:avoid;margin:0 0 9px;line-height:1.35}.guard{color:#775c19}.footer{position:fixed;bottom:0;font-size:8pt;color:#768070}</style></head><body><p class="eyebrow">BJJ instructional map · ${escapeHtml(diagram.kind.replace('_', ' '))}</p><h1>${escapeHtml(diagram.title)}</h1><p class="meta">Perspective: ${escapeHtml(graph.perspective)} · Scope: ${escapeHtml(graph.scope)} · Updated ${escapeHtml(new Date(diagram.updatedAt).toLocaleString())}</p><p class="note">${escapeHtml(graph.note)}</p><h2>State and subsystem map</h2><ul>${rows(null)}</ul><h2>Transitions</h2><ul>${transitions}</ul><p class="footer">Generated locally by BJJ Analyst · Evidence references point to local instructional sources.</p></body></html>`
}
async function exportDiagramPdf(id: string): Promise<string | null> {
  const diagram = db.getDiagram(id); if (!diagram) throw new Error('Diagram not found')
  const result = await dialog.showSaveDialog(window!, { title: 'Export diagram as PDF', defaultPath: `${diagram.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'diagram'}.pdf`, filters: [{ name: 'PDF document', extensions: ['pdf'] }] })
  if (result.canceled || !result.filePath) return null
  const printer = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  try { await printer.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(diagramPdfHtml(diagram, db.annotations(id)))}`); writeFileSync(result.filePath, await printer.webContents.printToPDF({ printBackground: true, landscape: true, pageSize: 'A4' })); return result.filePath } finally { if (!printer.isDestroyed()) printer.destroy() }
}
function mediaResponse(path: string, range: string | null): Response {
  const size = statSync(path).size
  const type = mediaTypes[extname(path).toLowerCase()] ?? 'application/octet-stream'
  const headers = { 'Accept-Ranges': 'bytes', 'Content-Type': type }
  if (!range) return new Response(readFileSync(path), { headers: { ...headers, 'Content-Length': String(size) } })
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!match) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2] || 0))
  const end = Math.min(match[2] ? Number(match[2]) : size - 1, size - 1)
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  return new Response(readMediaRange(path, start, end - start + 1), { status: 206, headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` } })
}
function importFiles(instructionalId: string, files: ImportedFile[]) { if (!files.length) log('No valid video files were received.'); return files.map(file => { const video = db.createVideo({ instructionalId, title: MediaProcessor.title(file.path), sourcePath: file.path, sourceSize: file.size, sourceMtimeMs: file.mtimeMs }); log(`Queued ${video.title}`, video.id); processor.enqueue(video.id); return video }) }
async function importPaths(instructionalId: string, paths: string[]) { const folder = await inspectInstructionalFolderForPaths(paths); return importFiles(instructionalId, folder) }
async function inspectInstructionalFolderForPaths(paths: string[]): Promise<ImportedFile[]> { return (await inspectMediaPaths(paths)).videoPaths.map(path => { const stat = statSync(path); return { path, size: stat.size, mtimeMs: stat.mtimeMs } }) }
async function previewInstructionalFolders(paths: string[]): Promise<FolderImportPreview[]> { const previews: FolderImportPreview[] = []; for (const folder of paths) { try { if (statSync(folder).isDirectory()) previews.push({ folder, title: instructionalTitle(folder), coverPath: null, videoCount: null }) } catch { /* inaccessible and malformed drops are excluded */ } } return previews }
async function importInstructionalFolder(folder: string, title = instructionalTitle(folder)) { const contents = await inspectInstructionalFolder(folder); if (!contents.videos.length) throw new Error(`No decodable video files were found in ${folder}.`); const instructional = db.createInstructional(title, contents.coverPath); queueCoverThumbnail(instructional); const videos = importFiles(instructional.id, contents.videos); log(`Imported instructional: ${instructional.title} (${videos.length} videos; ${contents.ignored.length} non-media files ignored)`); return { instructional, videos, ignored: contents.ignored } }
async function importInstructionalRoot(root: string) { const results: Array<{ instructional: Instructional; videos: Video[]; ignored: string[] }> = []; for (const folder of instructionalFolders(root)) results.push(await importInstructionalFolder(folder)); return results }
async function bootstrap(): Promise<void> {
  db = new AppDatabase(join(dataRoot(), 'library.sqlite')); media = new MediaProcessor(db, join(dataRoot(), 'assets'), () => undefined); processor = new ProcessingJobManager(db, join(dataRoot(), 'assets'), join(dataRoot(), 'logs', 'jobs'), video => { log(`${video.title}: ${video.stage}${video.error ? ` — ${video.error}` : ''}`, video.id); sendToRenderer('library:progress', video) }, event => sendToRenderer('processing:event', event)); folderImporter = new FolderImportManager(db, job => { const instructional = db.listInstructionals().find(item => item.id === job.instructionalId); if (instructional) queueCoverThumbnail(instructional); sendToRenderer('library:import', job) }, videoId => processor.enqueue(videoId)); processor.recover(); folderImporter.recover(); analysis = new AnalysisService(db, apiKey); diagrams = new DiagramService(db, apiKey); quizzes = new QuizGenerationService(db, apiKey)
  protocol.handle('bjj-media', request => { const path = mediaPathFromUrl(request.url); if (!path || !existsSync(path)) return new Response('Not found', { status: 404 }); return mediaResponse(path, request.headers.get('range')) })
  ipcMain.handle('library:list', () => ({ instructionals: db.listInstructionals(), videos: db.listVideos() }))
  ipcMain.handle('library:inspections', () => db.listVideoInspections())
  ipcMain.handle('library:create', (_, title: string, coverPath?: string | null) => { const instructional = db.createInstructional(title, coverPath && existsSync(coverPath) ? coverPath : null); queueCoverThumbnail(instructional); return instructional })
  ipcMain.handle('library:delete', async (_, id: string) => { const instructional = db.listInstructionals().find(item => item.id === id); if (!instructional) return false; const result = await dialog.showMessageBox(window!, { type: 'warning', buttons: ['Cancel', 'Delete instructional'], defaultId: 0, cancelId: 0, message: `Delete “${instructional.title}”?`, detail: 'Generated transcripts and media assets will be removed. Your original video files will remain untouched.' }); if (result.response !== 1) return false; const videoIds = db.listVideos().filter(video => video.instructionalId === id).map(video => video.id); await folderImporter.removeInstructional(id); await processor.removeVideos(videoIds); for (const videoId of db.deleteInstructional(id)) rmSync(join(dataRoot(), 'assets', videoId), { recursive: true, force: true }); rmSync(join(dataRoot(), 'assets', 'covers', `${id}.jpg`), { force: true }); log(`Deleted instructional: ${instructional.title}`); return true })
  ipcMain.handle('library:add-videos', async (_, instructionalId: string) => { const result = await dialog.showOpenDialog({ properties: ['openFile','multiSelections'] }); return result.canceled ? [] : importPaths(instructionalId, result.filePaths) })
  ipcMain.handle('library:choose-import-items', async () => { const result = await dialog.showOpenDialog({ properties: ['openFile', 'openDirectory', 'multiSelections'] }); return result.canceled ? [] : result.filePaths })
  ipcMain.handle('library:import-files', (_, instructionalId: string, paths: string[]) => importPaths(instructionalId, paths))
  ipcMain.handle('library:inspect-files', (_, paths: string[]) => inspectMediaPaths(paths))
  ipcMain.handle('library:preview-folders', (_, paths: string[]) => previewInstructionalFolders(paths))
  ipcMain.handle('library:queue-folders', (_, folders: Array<{ folder: string; title: string }>) => { const jobs = folders.map(item => db.createFolderImport(item.folder, item.title)); for (const job of jobs) folderImporter.enqueue(job.id); return jobs })
  ipcMain.handle('library:imports', () => db.listFolderImports())
  ipcMain.handle('library:queue-health', () => folderImporter.health())
  ipcMain.handle('library:resume-imports', () => { folderImporter.resume(); return folderImporter.health() })
  ipcMain.handle('library:import-root', (_, root: string) => importInstructionalRoot(root))
  ipcMain.handle('library:retry', (_, id: string) => processor.enqueue(id))
  ipcMain.handle('library:cancel', (_, id: string) => processor.cancel(id))
  ipcMain.handle('library:jobs', (_, id?: string) => processor.jobs(id))
  ipcMain.handle('library:job-events', (_, id: string) => db.events(id))
  ipcMain.handle('library:logs', () => processingLog)
  ipcMain.handle('library:log-path', () => processorLogPath())
  ipcMain.handle('terminology:review', (_, videoId: string) => db.terminologyReview(videoId))
  ipcMain.handle('terminology:resolve', (_, id: string, status: 'accepted'|'rejected', termId?: string) => db.reviewTermMention(id, status, termId))
  ipcMain.handle('terminology:refresh', () => processor.refreshTerminology())
  ipcMain.handle('sessions:list', () => db.listSessions()); ipcMain.handle('sessions:create', (_, title?: string) => db.createSession(title)); ipcMain.handle('sessions:start', async (_, firstPrompt: string) => db.createSession(await analysis.titleFor(firstPrompt))); ipcMain.handle('sessions:delete', (_, id: string) => db.deleteSession(id)); ipcMain.handle('sessions:messages', (_, id: string) => db.messages(id)); ipcMain.handle('sessions:turns', (_, id: string) => db.turns(id)); ipcMain.handle('sessions:audit', (_, id: string) => db.audit(id))
  ipcMain.handle('sessions:send', async (_, sessionId: string, text: string, model: AnalysisModel = 'gpt-5.6-terra', effort: ReasoningEffort = 'medium') => { if (!['gpt-5.6-luna', 'gpt-5.6-terra'].includes(model)) throw new Error('Unsupported analysis model.'); if (!['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) throw new Error('Unsupported reasoning effort.'); db.addMessage(sessionId, 'user', text); try { send({ type: 'tool', text: 'Reviewing your instructional library' }); const result = await analysis.answer(sessionId, text, value => send({ type: 'delta', text: value }), value => send({ type: 'tool', text: value }), value => send({ type: 'replace', text: value }), model, effort); const message = db.addMessage(sessionId, 'assistant', result.text, result.citations); send({ type: 'complete', message }) } catch (error) { send({ type: 'error', text: error instanceof Error ? error.message : String(error) }) } })
  ipcMain.handle('quizzes:list', () => db.listQuizzes())
  ipcMain.handle('quizzes:get', (_, id: string) => db.getQuiz(id))
  ipcMain.handle('quizzes:generate', (_, input: QuizGenerationInput) => quizzes.generate(input, status => sendToRenderer('quiz:generation-event', { status })))
  ipcMain.handle('quizzes:start-attempt', (_, quizId: string) => db.startQuizAttempt(quizId))
  ipcMain.handle('quizzes:submit-answer', (_, attemptId: string, questionId: string, optionId: string) => db.submitQuizAnswer(attemptId, questionId, optionId))
  ipcMain.handle('quizzes:attempts', (_, quizId: string) => db.quizAttempts(quizId))
  ipcMain.handle('quizzes:get-attempt', (_, id: string) => db.getQuizAttempt(id))
  ipcMain.handle('diagrams:list', (_, sessionId?: string) => db.listDiagrams(sessionId))
  ipcMain.handle('diagrams:get', (_, id: string) => { const diagram = db.getDiagram(id); return diagram ? { diagram, annotations: db.annotations(id) } : null })
  ipcMain.handle('diagrams:create', async (_, input: { sessionId: string; title: string; kind: DiagramKind; instructionalIds: string[]; prompt: string; model?: AnalysisModel; effort?: ReasoningEffort }) => {
    const session = db.listSessions().find(item => item.id === input.sessionId)
    if (!session) throw new Error('Analysis session not found')
    const diagram = db.createDiagram(input)
    try { const graph = await diagrams.generate({ ...input, model: input.model ?? 'gpt-5.6-terra', effort: input.effort ?? 'medium' }); return db.updateDiagram(diagram.id, { graph, status: 'ready', error: null }) }
    catch (error) { return db.updateDiagram(diagram.id, { status: 'failed', error: error instanceof Error ? error.message : String(error) }) }
  })
  ipcMain.handle('diagrams:revise', async (_, id: string, prompt: string, model: AnalysisModel = 'gpt-5.6-terra', effort: ReasoningEffort = 'medium') => {
    const current = db.getDiagram(id); if (!current) throw new Error('Diagram not found'); db.updateDiagram(id, { prompt, status: 'generating', error: null })
    try { const graph = await diagrams.generate({ kind: current.kind, prompt, instructionalIds: current.instructionalIds, model, effort, current: current.graph }); db.reconcileDiagramAnnotations(id, graph); return db.updateDiagram(id, { graph, status: 'ready', error: null }) }
    catch (error) { return db.updateDiagram(id, { status: 'failed', error: error instanceof Error ? error.message : String(error) }) }
  })
  ipcMain.handle('diagrams:delete', (_, id: string) => db.deleteDiagram(id))
  ipcMain.handle('diagrams:save-annotation', (_, input) => db.saveDiagramAnnotation(input))
  ipcMain.handle('diagrams:delete-annotation', (_, id: string) => db.deleteDiagramAnnotation(id))
  ipcMain.handle('diagrams:export-pdf', (_, id: string) => exportDiagramPdf(id))
  ipcMain.handle('settings:has-key', () => Boolean(apiKey())); ipcMain.handle('settings:save-key', (_, key: string) => { if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure key storage is unavailable.'); writeFileSync(settingsPath(), JSON.stringify({ apiKey: safeStorage.encryptString(key.trim()).toString('base64') }), { mode: 0o600 }) })
  ipcMain.handle('media:source-url', (_, id: string) => { const video = db.getVideo(id); return video && existsSync(video.sourcePath) ? mediaUrl(video.sourcePath) : null })
  ipcMain.handle('media:reveal', (_, id: string) => { const video = db.getVideo(id); if (!video || !existsSync(video.sourcePath)) throw new Error('The original video file is unavailable.'); shell.showItemInFolder(video.sourcePath) })
  ipcMain.handle('media:play', async (_, id: string) => { const video = db.getVideo(id); if (!video || !existsSync(video.sourcePath)) throw new Error('The original video file is unavailable.'); const error = await shell.openPath(video.sourcePath); if (error) throw new Error(error) })
  ipcMain.handle('media:snippet', async (_, id: string, start: number, end: number) => { const path = await media.snippet(id,start,end); return path ? mediaUrl(path) : null })
  ipcMain.handle('media:state-preview', async (_, id: string, start: number, end: number) => { const path = await media.statePreview(id,start,end); return path ? mediaUrl(path) : null })
  ipcMain.handle('media:frame', async (_, id: string, timestamp: number) => { const path = await media.evidence(id, timestamp, timestamp); return path ? mediaUrl(path) : null })
  // These are source subtitles, kept separate from the model's optional citation
  // label. The renderer uses their original timestamps to keep the cue in sync.
  ipcMain.handle('media:citation-cues', (_, id: string, start: number, end: number) => db.transcriptRange(id, start, end).map(segment => ({ startMs: segment.startMs, endMs: segment.endMs, text: segment.text })))
}
if (!isPrimaryInstance) app.quit()
else {
  app.on('second-instance', () => {
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.whenReady().then(async () => { await bootstrap(); const rootArg = process.argv.find(value => value.startsWith('--import-instructionals-root=')); if (rootArg) { const root = rootArg.slice('--import-instructionals-root='.length); const imports = await importInstructionalRoot(root); console.info(`[import] Imported ${imports.length} instructionals from ${root}.`); app.quit(); return } window = new BrowserWindow({ width: 1440, height: 900, minWidth: 1100, minHeight: 700, webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } }); window.webContents.on('console-message', (_event, level, message, line, sourceId) => console.error(`[renderer:${level}] ${sourceId}:${line} ${message}`)); window.webContents.on('did-fail-load', (_event, code, description, url) => console.error(`[renderer] Failed to load ${url}: ${code} ${description}`)); window.once('closed', () => { window = null }); void window.loadURL(process.env.ELECTRON_RENDERER_URL || `file://${join(__dirname, '../renderer/index.html')}`); backfillCoverThumbnails(); const thumbnailRetry = setInterval(backfillCoverThumbnails, 5 * 60_000); thumbnailRetry.unref(); if (process.env.ELECTRON_RENDERER_URL) window.webContents.openDevTools({ mode: 'detach' }); app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void bootstrap() }) }).catch(error => { console.error('[import] Failed:', error instanceof Error ? error.message : error); app.exit(1) })
}
let quitting = false
app.on('before-quit', event => {
  if (quitting) return
  event.preventDefault()
  void Promise.all([processor.shutdown(), folderImporter.shutdown()])
    .catch(error => console.error('[shutdown] Failed to stop background work:', error instanceof Error ? error.message : error))
    .finally(() => { quitting = true; app.quit() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
