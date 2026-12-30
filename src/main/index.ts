import { ChartMaker } from './chart-maker'
import { MyCharts } from './my-charts'
import { app, autoUpdater as nativeUpdater, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, protocol, safeStorage, shell } from 'electron'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { AppDatabase } from './database'
import { mediaResponse } from './media-response'
import { PhoneViewer, phoneHostPage } from './phone-viewer'
import { ChangeThrottle, WatchState } from './watch-state'
import { servableMediaPath } from './media-access'
import { playbackStream, playerWaiting, stopPlaybackStreams } from './playback-stream'
import { PlaybackQualities, runFfmpeg } from './playback-quality'
import type { PlaybackQuality } from '../shared/playback-quality'
import { fileState, requestDownload } from './cloud-files'
import { ChapterStills, LARGE_STILL_SIDE } from './chapter-stills'
import { PreviewMaker, runQuietly } from './preview-sheets'
import { ROUGH_STEP_MS, readPreviewRequest, type PreviewRequest } from '../shared/timeline-preview'
import { AnalysisService } from './analysis'
import { renderAnnotatedFrame } from './annotation-render'
import { FlowChartService } from './flow-chart-service'
import { ChartChanges } from './chart-changes'
import { ChangeRefused } from './flow-chart-changer'
import { flowChartAnswer } from '../shared/flow-chart-answer'
import { linkAskMarkers } from '../shared/entity-links'
import { QuizGenerationService } from './quiz-service'
import { askForChapters, ChapterMaker } from './chapter-maker'
import { WatchQuizService, quizPauseText } from './watch-quiz-service'
import { createCoverThumbnail, extractAnalysisFrame, MediaProcessor } from './media'
import { inspectInstructionalFolder, inspectMediaPaths, instructionalFolders, instructionalTitle, type ImportedFile } from './library-import'
import { ProcessingJobManager } from './job-manager'
import { FolderImportManager } from './folder-import-manager'
import { migrateLegacyDataFolder, rebaseLegacyDataPaths } from './legacy-data'
import { captureConsole, fileLog } from './main-log'
import { crashReportsStatus, reportYouTubeProblem, startCrashReports, stopCrashReports } from './crash-reports'
import type { Citation, AnalysisEvent, AppStatus, AnalysisModel, ChartOwner, Diagram, DiagramAnnotation, FolderImportPreview, Instructional, ProcessingLogEntry, QuizGenerationInput, ReasoningEffort, Video, WatchContext } from '../shared/types'
import { mediaPathFromUrl, mediaUrl } from '../shared/media-url'
import { chartCredit, chartPicture } from '../shared/chart-picture'
import { diagramBoxes, mermaidPdfHtml } from '../shared/diagram-pdf'
import { chartPagesHtml, chartPrintouts, freeNames, printoutName } from '../shared/chart-pages'
import { takeChartPicture } from './chart-picture'
import { printPdf } from './print-pdf'
import { PDF_FONTS } from './pdf-fonts'
import { DEFAULT_ANALYSIS_MODEL, DEFAULT_REASONING_EFFORT, isAnalysisModel, isReasoningEffort, QUIZ_MODEL, TITLE_MODEL, WATCH_QUIZ_MODEL } from '../shared/models'
import { apiAvailability, usableModel, type ApiAvailability } from '../shared/api-key'
import { ApiKeyMonitor } from './api-key-monitor'
import { OpenAIAccess } from './openai-access'
import { creditsServerUrl, deviceHash, isTestCopy, RollaCredit } from './rolla-credit'
import { sharingServerUrl, UseSharing } from './use-sharing'
import { hostPlatform } from '../shared/phone-outcome'
import { randomUUID } from 'node:crypto'
import { OPENAI_BILLING_URL } from '../shared/openai-failure'
import { APP_NAME } from '../shared/app-config'
import { CRASH_REPORTS_ARG, DISCORD_INVITE_URL } from '../shared/community'
import { acceptsCurrentDisclaimer, DISCLAIMER_VERSION, type DisclaimerAcceptance } from '../shared/legal'
import { checkApiKey, fallbackSessionTitle, formatProblem } from './openai-check'
import { keyFor } from '../shared/api-key-format'
import { ffmpegPath } from './ffmpeg'
import { AppUpdater, testFeed, updateSettings } from './updater'
import { checkResult, restartWarnings } from './update-prompts'
import { Questions } from './questions'
import { appMenuTemplate, windowFrameOptions, windowShortcut } from './window-frame'
import { autoUpdater } from 'electron-updater'
import { FanaticsService } from './bjjfanatics'
import { YouTubeService } from './youtube'
import { YouTubeReporter } from './youtube-report'
import { Ytdlp, ytdlpPath } from './ytdlp'
import { storeDataFolder, storePackage } from './microsoft-store'
import type { YouTubeSource } from '../shared/youtube'
import type { Question } from '../shared/question'
import { catalogPath, StoreCatalog, STORES } from './store-catalog'
import { localInstructionals } from './fanatics-match'
import { LabelService } from './labels'
import { PersonalLibraryReader } from './personal-library'
import { createMainWindow, showMainWindow } from './main-window'
import { addTray } from './tray'
import type { LabelInput } from '../shared/labels'
import type { ShownChart } from '../shared/agent-chart'
import type { ChartDetails } from '../shared/my-chart'
import type { DownloadedVolume } from './fanatics-download'

let fanatics: FanaticsService
let youtube: YouTubeService | undefined
let storeCatalog: StoreCatalog
let labels: LabelService
let keyMonitor: ApiKeyMonitor
let openai: OpenAIAccess
let sharing: UseSharing
let credit: RollaCredit
let phone: PhoneViewer | undefined
let previews: PreviewMaker | undefined
let watchState: WatchState
let watchQuiz: WatchQuizService
let chapterMaker: ChapterMaker | null = null
let chartMaker: ChartMaker | null = null
let myCharts: MyCharts
let db: AppDatabase; let processor: ProcessingJobManager; let folderImporter: FolderImportManager; let media: MediaProcessor; let analysis: AnalysisService; let flowCharts: FlowChartService; let quizzes: QuizGenerationService; let window: BrowserWindow | null = null
const thumbnailJobs = new Set<string>()
let thumbnailQueue = Promise.resolve()
/** Set in the Rolla that the Microsoft Store has: its package's name in Windows. */
const storeFamily = storePackage(app.getAppPath())
// Keep all data in another folder (tests, or a second profile). Set before anything reads userData.
if (process.env.ROLLA_USER_DATA_DIR) app.setPath('userData', resolve(process.env.ROLLA_USER_DATA_DIR))
// The Microsoft Store's Rolla has a folder of its own (microsoft-store.ts).
else if (storeFamily && process.env.LOCALAPPDATA) app.setPath('userData', storeDataFolder(storeFamily, process.env.LOCALAPPDATA))
// From source Electron takes the name, and so the folder, from package.json. Someone's own version has
// its name in app.config.json, and must not open the library of the Rolla installed beside it.
else if (app.getName() !== APP_NAME) { app.setName(APP_NAME); app.setPath('userData', join(app.getPath('appData'), APP_NAME)) }
// Must run before anything touches userData (the single-instance lock creates it).
const legacyAppRunning = migrateLegacyDataFolder(app.getPath('appData'), app.getPath('userData')) === 'legacy-app-running'
if (legacyAppRunning) dialog.showErrorBox('Quit the old app first', 'The app under its old name (BJJ Analyst) is still open. Quit it, then open Rolla again so your library can move over.')
const isPrimaryInstance = !legacyAppRunning && app.requestSingleInstanceLock()
// Console output reaches only the terminal that started the app, so keep a copy in logs/main.log, with
// renderer console messages, crashes and process deaths, to read whichever way the app was started.
captureConsole(fileLog(() => join(app.getPath('userData'), 'logs', 'main.log')))
process.on('uncaughtExceptionMonitor', (error, origin) => console.error(`[main] ${origin === 'unhandledRejection' ? 'Unhandled rejection' : 'Uncaught exception'}:`, error))
process.on('warning', warning => console.warn('[main] Warning:', warning.stack ?? warning.message))
app.on('render-process-gone', (_event, contents, details) => console.error(`[renderer] Process gone (${details.reason}, exit code ${details.exitCode}) at ${contents.getURL()}`))
app.on('child-process-gone', (_event, details) => console.error(`[process] ${details.name ?? details.type} gone (${details.reason}, exit code ${details.exitCode})`))
const processingLog: ProcessingLogEntry[] = []
const dataRoot = () => app.getPath('userData'); const settingsPath = () => join(dataRoot(), 'settings.json')
// Crash reports are on unless the person turned them off (Feedback dialog). Sentry must start before
// the app registers its own scheme: it registers one too, and keeps both only in this order.
let crashReportsOn = readSettings().crashReports !== false
if (isPrimaryInstance) startCrashReports(() => crashReportsOn)
// The page reads a playing video's stream itself (video-feed.ts), which takes fetch and, as its own address is another, CORS.
protocol.registerSchemesAsPrivileged([{ scheme: 'rolla-media', privileges: { standard: true, stream: true, supportFetchAPI: true, corsEnabled: true } }])
const processorLogPath = () => join(dataRoot(), 'logs', 'processor.log')
// resources/icon.png sits next to out/ in development and inside the app bundle when packaged.
const appIconPath = () => { const path = join(app.getAppPath(), 'resources', 'icon.png'); return existsSync(path) ? path : undefined }
const MAX_PROCESSOR_LOG_BYTES = 5 * 1024 * 1024
// A generated title is a nicety: never let a slow or failing title call stop a conversation from starting.
async function sessionTitle(firstPrompt: string): Promise<string> {
  // Skip the title call when the key or the title model cannot be used: it would only fail.
  if (!currentAvailability().models.includes(TITLE_MODEL)) return fallbackSessionTitle(firstPrompt)
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 10_000) })
  try { return (await Promise.race([analysis.titleFor(firstPrompt), timeout])) || fallbackSessionTitle(firstPrompt) }
  catch (error) { openai.failed(error); console.warn(`[analysis] Title generation failed; using the question instead: ${error instanceof Error ? error.message : error}`); return fallbackSessionTitle(firstPrompt) }
  finally { clearTimeout(timer) }
}
/**
 * Refuses an OpenAI request the saved key cannot serve, with a message saying why. A failure that
 * may have passed (no connection, rate limit, no credit) is checked again first, so a stale result
 * never blocks. An account seen without credit moments ago is not asked again: no one adds credit that fast.
 */
function currentAvailability(): ApiAvailability { return apiAvailability(keyMonitor.current(), credit.current()) }
// A key being checked counts as usable, but says nothing new yet: paused quizzes wait for the result.
function quizAccessChanged(): void {
  if (!watchQuiz || !keyMonitor || !credit) return
  const usable = keyMonitor.current().state !== 'checking' && currentAvailability().usable
  watchQuiz.accessChanged(usable)
  chapterMaker?.accessChanged(usable)
  chartMaker?.accessChanged(usable)
}
async function requireOpenAI(): Promise<ApiAvailability> {
  const status = keyMonitor.current()
  let availability = currentAvailability()
  const justChecked = status.state === 'checked' && Date.now() - Date.parse(status.checkedAt) < 10_000
  if (!availability.usable && availability.source === 'credit') { await credit.refresh(); availability = currentAvailability() }
  else if (!availability.usable && (availability.fix === 'check-again' || (availability.fix === 'add-credit' && !justChecked))) availability = apiAvailability(await keyMonitor.refresh(), credit.current())
  if (!availability.usable) throw new Error(availability.message ?? 'OpenAI is not available.')
  return availability
}
// The saved OpenAI key, decrypted once at startup (decryption is async), so the services can read it synchronously.
// anthropicKey is only ever removed: Rolla once took Anthropic keys too, and forgets any it saved then.
type KeyField = 'apiKey' | 'anthropicKey'
const savedKeys: Record<KeyField, string | null> = { apiKey: null, anthropicKey: null }
function apiKey(): string | null { return savedKeys.apiKey }
function readSettings(): Record<string, unknown> { try { return JSON.parse(readFileSync(settingsPath(), 'utf8')) } catch { return {} } }
// Keeps anything else the settings file holds.
function writeSettings(patch: Record<string, unknown>): void { writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), ...patch }), { mode: 0o600 }) }
async function loadKey(field: KeyField): Promise<void> {
  savedKeys[field] = null
  const encrypted = readSettings()[field]
  if (typeof encrypted !== 'string' || !encrypted) return
  try {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'))
    savedKeys[field] = result
    if (shouldReEncrypt) await saveKey(field, result)
  } catch (error) { console.error('[settings] Could not decrypt the saved API key; enter it again:', error instanceof Error ? error.message : error) }
}
// Keeps anything else the settings file holds. The key is decrypted again before it is written, so a format the next start cannot read never replaces a working one.
async function saveKey(field: KeyField, key: string): Promise<void> {
  const encrypted = await safeStorage.encryptStringAsync(key)
  if ((await safeStorage.decryptStringAsync(encrypted)).result !== key) throw new Error('The encrypted key did not decrypt to the same key.')
  writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), [field]: encrypted.toString('base64') }), { mode: 0o600 })
  savedKeys[field] = key
}
// Removes only the key, keeping anything else the settings file holds.
function removeKey(field: KeyField): void {
  const settings = readSettings()
  if (field in settings) { delete settings[field]; writeFileSync(settingsPath(), JSON.stringify(settings), { mode: 0o600 }) }
  savedKeys[field] = null
}
// The Rolla credit session token, kept encrypted in the settings file like the API key.
async function loadCreditToken(): Promise<string | null> {
  const encrypted = readSettings().creditToken
  if (typeof encrypted !== 'string' || !encrypted) return null
  try { return (await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'))).result } catch { return null }
}
async function saveCreditToken(token: string | null): Promise<void> {
  const settings = readSettings()
  if (token) settings.creditToken = (await safeStorage.encryptStringAsync(token)).toString('base64'); else delete settings.creditToken
  writeFileSync(settingsPath(), JSON.stringify(settings), { mode: 0o600 })
}
// An id for this install, used to name the Mac only when its hardware id cannot be read.
function installId(): string {
  const settings = readSettings()
  if (typeof settings.installId === 'string') return settings.installId
  const id = randomUUID()
  writeFileSync(settingsPath(), JSON.stringify({ ...settings, installId: id }), { mode: 0o600 })
  return id
}
// The Rolla credits server: set at build time, or with ROLLA_CREDITS_URL ("off" for none). A test copy
// uses only one it is given.
const TEST_COPY = isTestCopy(app.isPackaged, process.env)
const CREDITS_URL = creditsServerUrl(process.env.ROLLA_CREDITS_URL, import.meta.env.MAIN_VITE_ROLLA_CREDITS_URL, TEST_COPY)
// A test copy that a script drives stays off the screen, and on macOS out of the Dock and behind the app
// in use. Only a test copy: anyone else's Rolla would seem not to start.
const HIDE_WINDOW = TEST_COPY && process.env.ROLLA_HIDE_WINDOW === '1'
if (HIDE_WINDOW && process.platform === 'darwin') app.setActivationPolicy('accessory')
const agreedToDisclaimer = () => acceptsCurrentDisclaimer(readSettings().disclaimer)
// The phone viewer's page and signaling server (phone/): set at build time, or with ROLLA_PHONE_URL when running from source.
const PHONE_URL = process.env.ROLLA_PHONE_URL || import.meta.env.MAIN_VITE_ROLLA_PHONE_URL || null
// What the About box says under the version, on every platform.
const ABOUT_LEGAL = 'Free and open source under the MIT License. Provided as is, without warranty: you use Rolla at your own risk.'
// Rolla's own menu, and on Windows, where the window has no menu bar, the View menu's shortcuts
// (see window-frame.ts). The system's title bar on Linux, and the dialogs and menus everywhere,
// are told that Rolla is dark (nativeTheme, set before the window opens).
function setUpWindowFrame(target: BrowserWindow): void {
  if (process.platform === 'darwin') app.setAboutPanelOptions({ credits: ABOUT_LEGAL })
  const showAbout = () => void askPerson({ title: `${APP_NAME} ${app.getVersion()}`, detail: `${ABOUT_LEGAL}\n\nElectron ${process.versions.electron} · ${process.platform} ${process.arch}`, confirm: 'OK', cancel: null })
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate({ openReleaseNotes: () => void shell.openExternal(updateSettings(app.getAppPath()).releasesUrl), showAbout, showLegal: () => sendToRenderer('legal:open'), checkForUpdates: () => void checkForUpdates() }, !app.isPackaged, process.platform)))
  if (process.platform !== 'win32') return
  target.webContents.on('before-input-event', (event, input) => {
    const shortcut = windowShortcut(input)
    if (!shortcut) return
    event.preventDefault()
    const contents = target.webContents
    if (shortcut === 'full-screen') target.setFullScreen(!target.isFullScreen())
    else contents.setZoomLevel(shortcut === 'zoom-reset' ? 0 : contents.getZoomLevel() + (shortcut === 'zoom-in' ? 0.5 : -0.5))
  })
}
// The packaged app updates itself, if it was built to (updater.ts); from source it doesn't.
let updater: AppUpdater | null = null
const appStatus = (): AppStatus => ({ update: updater?.status() ?? null })
function startPackagedServices(): void {
  if (!app.isPackaged) return
  const { mode, releasesUrl } = updateSettings(app.getAppPath())
  if (mode !== 'off' && !process.env.ROLLA_DISABLE_UPDATES) {
    const feed = testFeed()
    if (feed) autoUpdater.setFeedURL(feed)
    updater = new AppUpdater(autoUpdater, mode, releasesUrl, () => sendToRenderer('app:status', appStatus()), url => shell.openExternal(url), {
      native: process.platform === 'darwin' && mode === 'install' ? nativeUpdater : undefined,
      prepare: async () => { await stopWork(); quitting = true },
      relaunch: () => { app.relaunch(); app.quit() }
    })
    updater.start()
  }
}
// AI requests being answered. A restart loses them, unlike transcription and downloads, which continue.
let aiRequests = 0
function handleAiRequest(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.handle(channel, async (...args) => { aiRequests++; try { return await listener(...args) } finally { aiRequests-- } })
}
const questions = new Questions(question => sendToRenderer('questions:ask', question))
/** Asks in Rolla's window, in the app's own dialog. A closed window is shown first. */
function askPerson(question: Question): Promise<boolean> {
  showWindow()
  return questions.ask(question)
}
// Whether a message, or anything else longer than a line, is typed and not sent.
async function hasUnsentText(): Promise<boolean> {
  if (!window || window.isDestroyed()) return false
  try { return Boolean(await window.webContents.executeJavaScript("[...document.querySelectorAll('textarea')].some(field => field.value.trim() !== '')")) } catch { return false }
}
let askingAboutUpdate = false
/** Restarts into the downloaded update, asking first when that would interrupt something. */
async function installUpdate(): Promise<void> {
  if (updater?.status().state !== 'ready' || askingAboutUpdate) return
  askingAboutUpdate = true
  try {
    const work = { aiRequests, transcribing: processor.activeCount(), fanaticsDownloads: fanatics?.activeCount() ?? 0, unsentText: await hasUnsentText() }
    const warnings = restartWarnings(work)
    if (warnings.length && !(await askPerson({ title: 'Restart Rolla to update now?', detail: `${warnings.join('\n\n')}\n\nIf you wait, the update installs when you quit Rolla.`, confirm: 'Restart now', cancel: 'Later', danger: work.aiRequests > 0 || work.unsentText }))) return
  } finally { askingAboutUpdate = false }
  await updater.install()
}
let checkingForUpdates = false
/** "Check for Updates…": unlike the checks Rolla makes by itself, this one always says what it found. */
async function checkForUpdates(): Promise<void> {
  if (checkingForUpdates) return
  checkingForUpdates = true
  let action: ReturnType<typeof checkResult>['action']
  try {
    await updater?.check()
    const result = checkResult(updater?.status() ?? null, app.getVersion(), app.isPackaged, storeFamily !== null)
    const confirm = result.action === 'restart' ? 'Restart to update' : result.action === 'open-page' ? 'Open download page' : 'OK'
    if (await askPerson({ title: result.message, detail: result.detail, confirm, cancel: result.action ? 'Later' : null })) action = result.action
  } finally { checkingForUpdates = false }
  if (action === 'restart') await installUpdate()
  else if (action === 'open-page') await updater?.openPage()
}
function createWindow(): void {
  if (process.platform !== 'darwin') nativeTheme.themeSource = 'dark'
  window = createMainWindow({
    constructorOptions: { width: 1440, height: 900, minWidth: 1100, minHeight: 700, icon: appIconPath(), ...windowFrameOptions(process.platform), webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, additionalArguments: crashReportsStatus(crashReportsOn).active ? [CRASH_REPORTS_ARG] : [] } },
    page: process.env.ELECTRON_RENDERER_URL ? { url: process.env.ELECTRON_RENDERER_URL } : { file: join(__dirname, '../renderer/index.html') },
    devTools: Boolean(process.env.ELECTRON_RENDERER_URL),
    hidden: HIDE_WINDOW,
    openExternal: url => void shell.openExternal(url),
    setUp: setUpWindowFrame,
    onFullScreen: fullScreen => sendToRenderer('window:full-screen', fullScreen),
    quitting: () => quitting,
    onHidden: () => sendToRenderer('window:hidden'),
    onClosed: () => { window = null; questions.dismissAll() }
  })
}
function showWindow(): void { if (window && !HIDE_WINDOW) showMainWindow(window) }
function sendToRenderer(channel: string, ...args: unknown[]): void {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
  window.webContents.send(channel, ...args)
}
function sendAnalysisEvent(event: AnalysisEvent): void { sendToRenderer('analysis:event', event) }
/** Where the viewer is, as the renderer sent it: dropped unless it is a video id and a time. */
function watchContext(value: unknown): WatchContext | undefined {
  const context = value as Partial<WatchContext> | null | undefined
  return context && typeof context.videoId === 'string' && typeof context.positionMs === 'number' && Number.isFinite(context.positionMs) ? { videoId: context.videoId, positionMs: Math.max(0, Math.round(context.positionMs)) } : undefined
}
function log(message: string, videoId?: string): void { const entry = { at: new Date().toLocaleTimeString(), videoId, message }; processingLog.unshift(entry); processingLog.splice(100); mkdirSync(join(dataRoot(), 'logs'), { recursive: true }); const path = processorLogPath(); if (existsSync(path) && statSync(path).size >= MAX_PROCESSOR_LOG_BYTES) writeFileSync(path, ''); appendFileSync(path, `${new Date().toISOString()}${videoId ? ` [${videoId}]` : ''} ${message}\n`); console.info(`[processor] ${message}`); sendToRenderer('library:log', entry) }
function queueCoverThumbnail(instructional: Instructional): void {
  // A recorded cover image whose file is gone is made again.
  if (!instructional.coverPath || (instructional.coverThumbnailPath && existsSync(instructional.coverThumbnailPath)) || thumbnailJobs.has(instructional.id)) return
  thumbnailJobs.add(instructional.id)
  thumbnailQueue = thumbnailQueue.catch(() => undefined).then(async () => {
    const thumbnailPath = await createCoverThumbnail(instructional.coverPath!, instructional.id, join(dataRoot(), 'assets', 'covers'))
    if (!thumbnailPath) return
    db.updateInstructionalCoverThumbnail(instructional.id, thumbnailPath)
  }).finally(() => thumbnailJobs.delete(instructional.id))
}
function backfillCoverThumbnails(): void { for (const instructional of db.listInstructionals()) queueCoverThumbnail(instructional) }
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
function diagramPdfHtml(diagram: Diagram, annotations: DiagramAnnotation[]): string {
  const graph = diagram.graph; if (!graph) throw new Error('This diagram has no generated graph to export.')
  const label = (nodeId: string, fallback: string) => annotations.find(item => item.nodeId === nodeId && !item.needsReview)?.label || fallback
  const children = (parentId: string | null) => graph.nodes.filter(node => (annotations.find(item => item.nodeId === node.id && !item.needsReview)?.parentId ?? node.parentId) === parentId)
  const rows = (parentId: string | null, depth = 0): string => children(parentId).map(node => `<li style="margin-left:${depth * 18}px"><strong>${escapeHtml(label(node.id, node.label))}</strong> <span class="kind">${escapeHtml(node.kind.replace('_', ' '))}</span><br><span>${escapeHtml(node.description)}</span>${node.ports.length ? `<br><span class="ports">Ports: ${escapeHtml(node.ports.map(port => `${port.direction}: ${port.label}`).join(' · '))}</span>` : ''}${node.evidence.length ? `<br><span class="evidence">Evidence: ${escapeHtml(node.evidence.map(citation => `${citation.kind ?? 'transcript'} ${Math.floor(citation.startMs / 1000)}s`).join(', '))}</span>` : ''}</li>${rows(node.id, depth + 1)}`).join('')
  const transitions = graph.transitions.map(edge => { const from = graph.nodes.find(node => node.id === edge.source); const to = graph.nodes.find(node => node.id === edge.target); return `<li><strong>${escapeHtml(label(edge.source, from?.label ?? edge.source))}</strong> → <strong>${escapeHtml(label(edge.target, to?.label ?? edge.target))}</strong><br>${escapeHtml(edge.label)}${edge.guard ? ` <span class="guard">[${escapeHtml(edge.guard)}]</span>` : ''}${edge.effect ? ` / ${escapeHtml(edge.effect)}` : ''}</li>` }).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4 landscape;margin:14mm}body{font:11pt -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#172016}h1{font-size:25pt;margin:0 0 4px}h2{font-size:15pt;border-bottom:1px solid #aebca8;padding-bottom:5px;margin:18px 0 8px}.eyebrow,.kind,.ports,.evidence{color:#56704e;font-size:9pt;text-transform:uppercase;letter-spacing:.05em}.meta{color:#51604e;margin:0 0 12px}.note{padding:10px 12px;background:#eef4ea;border-left:4px solid #789466;border-radius:3px}ul{margin:6px 0;padding-left:20px}li{break-inside:avoid;margin:0 0 9px;line-height:1.35}.guard{color:#775c19}.footer{position:fixed;bottom:0;font-size:8pt;color:#768070}</style></head><body><p class="eyebrow">BJJ instructional map · ${escapeHtml(diagram.kind.replace('_', ' '))}</p><h1>${escapeHtml(diagram.title)}</h1><p class="meta">Perspective: ${escapeHtml(graph.perspective)} · Scope: ${escapeHtml(graph.scope)} · Updated ${escapeHtml(new Date(diagram.updatedAt).toLocaleString())}</p><p class="note">${escapeHtml(graph.note)}</p><h2>State and subsystem map</h2><ul>${rows(null)}</ul><h2>Transitions</h2><ul>${transitions}</ul><p class="footer">Generated locally by Rolla · Evidence references point to local instructional sources.</p></body></html>`
}
// The PDFs saved since the app started: the only files the window may ask to open or show by path.
const exportedPdfs = new Set<string>()
function exportedPdf(path: unknown): string {
  if (typeof path !== 'string' || !exportedPdfs.has(path)) throw new Error('This PDF was not saved by Rolla.')
  if (!existsSync(path)) throw new Error('The PDF is no longer where it was saved.')
  return path
}
async function exportDiagramPdf(id: string): Promise<string | null> {
  const diagram = db.getDiagram(id); if (!diagram) throw new Error('Diagram not found')
  const result = await dialog.showSaveDialog(window!, { title: 'Export diagram as PDF', defaultPath: `${diagram.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'diagram'}.pdf`, filters: [{ name: 'PDF document', extensions: ['pdf'] }] })
  if (result.canceled || !result.filePath) return null
  const printer = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  try { await printer.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(diagramPdfHtml(diagram, db.annotations(id)))}`); writeFileSync(result.filePath, await printer.webContents.printToPDF({ printBackground: true, landscape: true, pageSize: 'A4' })); exportedPdfs.add(result.filePath); return result.filePath } finally { if (!printer.isDestroyed()) printer.destroy() }
}
// A diagram drawn in a chat answer, saved as it is shown. Its state images are local frame files;
// the PDF page may load nothing but itself, so each is inlined, and only from the frames folder.
function inlineDiagramFrames(svg: string): string {
  const framesRoot = join(dataRoot(), 'assets')
  return svg.replace(/\bhref="(rolla-media:\/\/[^"]+)"/g, (_, url: string) => {
    let path: string | null = null
    try { path = mediaPathFromUrl(url.replace(/&amp;/g, '&')) } catch { path = null }
    const file = path ? resolve(path) : null
    const inside = file ? relative(framesRoot, file) : ''
    if (!file || !inside || inside.startsWith('..') || isAbsolute(inside) || extname(file).toLowerCase() !== '.jpg' || !existsSync(file)) return 'href=""'
    return `href="data:image/jpeg;base64,${readFileSync(file).toString('base64')}"`
  })
}
/** The instructionals these videos are from, in words. */
function creditOf(videoIds: unknown): string {
  const titles = new Map(db.listInstructionals().map(item => [item.id, item.title]))
  return chartCredit((Array.isArray(videoIds) ? videoIds : []).filter((id): id is string => typeof id === 'string').map(id => titles.get(db.getVideo(id)?.instructionalId ?? '') ?? ''))
}
/** A drawing sent by the window to leave the app, with its name and the instructionals its clips are from. */
function drawingToShare(title: unknown, svg: unknown, videoIds: unknown): { name: string; svg: string; credit: string } {
  if (typeof svg !== 'string' || !svg.trim().startsWith('<svg') || svg.length > 20_000_000) throw new Error('This diagram can’t be exported.')
  return { name: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Diagram', svg: inlineDiagramFrames(svg), credit: creditOf(videoIds) }
}
async function copyChartPicture(title: unknown, svg: unknown, videoIds: unknown): Promise<void> {
  const drawing = drawingToShare(title, svg, videoIds)
  const picture = await takeChartPicture(chartPicture(drawing.name, drawing.svg, drawing.credit, PDF_FONTS))
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(picture)], { type: 'image/png' }) })])
}
async function exportMermaidPdf(title: unknown, svg: unknown, boxes: unknown, videoIds: unknown): Promise<string | null> {
  const { name, svg: drawn, credit } = drawingToShare(title, svg, videoIds)
  const html = mermaidPdfHtml(name, drawn, diagramBoxes(boxes), PDF_FONTS, credit)
  const result = await dialog.showSaveDialog(window!, { title: 'Export diagram as PDF', defaultPath: `${name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'diagram'}.pdf`, filters: [{ name: 'PDF document', extensions: ['pdf'] }] })
  if (result.canceled || !result.filePath) return null
  writeFileSync(result.filePath, await printPdf(html))
  exportedPdfs.add(result.filePath)
  return result.filePath
}
/** Saves a chart's printouts. One is named in the save dialog. For two a folder is chosen, and their names tell them apart. */
async function exportChartPages(title: unknown, value: unknown): Promise<string[] | null> {
  const printouts = chartPrintouts(value)
  const names = printouts.map(({ way }) => printoutName(typeof title === 'string' ? title : '', way))
  let paths: string[]
  if (names.length === 1) {
    const result = await dialog.showSaveDialog(window!, { title: 'Save the flow chart to print', defaultPath: `${names[0]}.pdf`, filters: [{ name: 'PDF document', extensions: ['pdf'] }] })
    if (result.canceled || !result.filePath) return null
    paths = [result.filePath]
  } else {
    const words = `Choose where to save the ${names.length} PDFs`
    const result = await dialog.showOpenDialog(window!, { title: words, message: words, buttonLabel: 'Save here', properties: ['openDirectory', 'createDirectory'] })
    const folder = result.filePaths[0]
    if (result.canceled || !folder) return null
    // Nobody was asked whether to replace a file, so none is.
    paths = freeNames(names, name => existsSync(join(folder, `${name}.pdf`))).map(name => join(folder, `${name}.pdf`))
  }
  const files = await Promise.all(printouts.map(({ pages }, index) => printPdf(chartPagesHtml(names[index], pages.map(page => ({ ...page, svg: inlineDiagramFrames(page.svg) })), PDF_FONTS))))
  files.forEach((file, index) => { writeFileSync(paths[index], file); exportedPdfs.add(paths[index]) })
  return paths
}
function importFiles(instructionalId: string, files: ImportedFile[]) { if (!files.length) log('No valid video files were received.'); return files.map(file => { const video = db.createVideo({ instructionalId, title: MediaProcessor.title(file.path), sourcePath: file.path, sourceSize: file.size, sourceMtimeMs: file.mtimeMs }); log(`Queued ${video.title}`, video.id); processor.enqueue(video.id); return video }) }
async function importPaths(instructionalId: string, paths: string[]) { const folder = await inspectInstructionalFolderForPaths(paths); return importFiles(instructionalId, folder) }
async function inspectInstructionalFolderForPaths(paths: string[]): Promise<ImportedFile[]> { return (await inspectMediaPaths(paths)).videoPaths.map(path => { const stat = statSync(path); return { path, size: stat.size, mtimeMs: stat.mtimeMs } }) }
async function previewInstructionalFolders(paths: string[]): Promise<FolderImportPreview[]> { const previews: FolderImportPreview[] = []; for (const folder of paths) { try { if (statSync(folder).isDirectory()) previews.push({ folder, title: instructionalTitle(folder), coverPath: null, videoCount: null }) } catch { /* inaccessible and malformed drops are excluded */ } } return previews }
async function importInstructionalFolder(folder: string, title = instructionalTitle(folder)) { const contents = await inspectInstructionalFolder(folder); if (!contents.videos.length) throw new Error(`No decodable video files were found in ${folder}.`); const instructional = db.createInstructional(title, contents.coverPath); queueCoverThumbnail(instructional); const videos = importFiles(instructional.id, contents.videos); log(`Imported instructional: ${instructional.title} (${videos.length} videos; ${contents.ignored.length} non-media files ignored)`); return { instructional, videos, ignored: contents.ignored } }
/** Adds a downloaded BJJ Fanatics instructional, with each volume's chapters, and returns its id. */
function importFanaticsDownload(input: { title: string; coverPath: string | null; volumes: DownloadedVolume[]; sourceUrl: string }): string {
  const instructional = db.createInstructional(input.title, input.coverPath)
  queueCoverThumbnail(instructional)
  const videos = importFiles(instructional.id, input.volumes.map(volume => { const stat = statSync(volume.path); return { path: volume.path, size: stat.size, mtimeMs: stat.mtimeMs } }))
  videos.forEach((video, index) => { const volume = input.volumes[index]; if (volume.chapters.length) db.replaceVideoChapters(video.id, 'bjjfanatics', volume.chapters, { sourceUrl: input.sourceUrl, volumeLabel: volume.label }) })
  log(`Imported instructional from BJJ Fanatics: ${instructional.title} (${videos.length} videos)`)
  labels.schedule()
  return instructional.id
}
async function importInstructionalRoot(root: string) { const results: Array<{ instructional: Instructional; videos: Video[]; ignored: string[] }> = []; for (const folder of instructionalFolders(root)) results.push(await importInstructionalFolder(folder)); return results }
// The store catalogue is the one shipped in the app. ROLLA_STORE_CATALOG names another file to use.
function openStoreCatalog(): void {
  storeCatalog = new StoreCatalog(catalogPath(), message => console.info(`[catalog] ${message}`))
}
async function bootstrap(): Promise<void> {
  await loadKey('apiKey')
  removeKey('anthropicKey')
  // Rolla's window reads the library again when this says so, at most once a second while videos are processed.
  const libraryChanges = new ChangeThrottle(() => sendToRenderer('library:changed'), 1000)
  db = new AppDatabase(join(dataRoot(), 'library.sqlite'), () => libraryChanges.push({ what: 'library' }))
  // Rolla's window and the phones share one watch state; a change on either side is told to the other.
  watchState = new WatchState({
    db,
    readSettings,
    writeSettings,
    toWindow: change => sendToRenderer('watch:changed', change),
    toPhones: change => phone?.changed(change),
  })
  openStoreCatalog()
  const rebased = rebaseLegacyDataPaths(db, app.getPath('appData'), dataRoot()); if (rebased) console.info(`[library] Pointed ${rebased} stored paths at the moved data folder.`)
  media = new MediaProcessor(db, join(dataRoot(), 'assets'), () => undefined); processor = new ProcessingJobManager(db, join(dataRoot(), 'assets'), join(dataRoot(), 'logs', 'jobs'), video => { log(`${video.title}: ${video.stage}${video.error ? ` — ${video.error}` : ''}`, video.id); sendToRenderer('library:progress', video); if (video.stage === 'ready' || video.stage === 'warning') { labels.schedule(); watchState.changed({ what: 'library' }, 'window') } }, event => sendToRenderer('processing:event', event)); labels = new LabelService(db, () => { sendToRenderer('labels:changed'); watchState.changed({ what: 'labels' }, 'window') }); folderImporter = new FolderImportManager(db, job => { labels.schedule(); const instructional = db.listInstructionals().find(item => item.id === job.instructionalId); if (instructional) queueCoverThumbnail(instructional); sendToRenderer('library:import', job) }, videoId => processor.enqueue(videoId)); processor.recover(); folderImporter.recover(); keyMonitor = new ApiKeyMonitor(apiKey, status => { sendToRenderer('settings:key-status', status); quizAccessChanged() }); void keyMonitor.refresh(); credit = new RollaCredit({ url: CREDITS_URL, device: () => deviceHash(installId), loadToken: loadCreditToken, saveToken: saveCreditToken, wanted: () => !apiKey(), onChange: status => { sendToRenderer('credit:status', status); quizAccessChanged() } }); // Credit pays for whichever provider has no key saved; with both keys saved, the server is not asked.
  // Nothing is sent to the Rolla server before the disclaimer is agreed to: legal:accept starts this then.
  if (!apiKey() && agreedToDisclaimer()) void credit.refresh()
  sharing = new UseSharing({ url: sharingServerUrl(CREDITS_URL, TEST_COPY), version: app.getVersion(), platform: hostPlatform(process.platform), read: () => readSettings().sharing, write: saved => writeSettings({ sharing: saved }) })
  app.on('browser-window-focus', () => void sharing.opened())
  openai = new OpenAIAccess(apiKey, error => { if (!apiKey()) credit.noteFailure(error); else keyMonitor.noteFailure(error) }, credit); flowCharts = new FlowChartService(db, openai); analysis = new AnalysisService(db, openai, renderAnnotatedFrame, storeCatalog, flowCharts); quizzes = new QuizGenerationService(db, openai)
  watchQuiz = new WatchQuizService({ db, openai, state: watchState, model: async () => { let availability: ApiAvailability; try { availability = await requireOpenAI() } catch { throw new Error(quizPauseText(currentAvailability())) } return usableModel(WATCH_QUIZ_MODEL, availability) }, readSettings, writeSettings, log,
    // A file still in the cloud would be downloaded whole for its frames.
    frame: async (id, atMs, maxSide) => { const video = db.getVideo(id); return video && await fileState(video.sourcePath) === 'local' ? extractAnalysisFrame(video.sourcePath, atMs, maxSide) : null } })
  chapterMaker = new ChapterMaker({
    db, log,
    ask: askForChapters(openai),
    availability: async () => { try { return await requireOpenAI() } catch { return currentAvailability() } },
    failed: error => openai.failed(error),
    emit: making => sendToRenderer('chapters:making', making),
    saving: (videoId, save) => watchQuiz.keepQuestions(videoId, save),
    // The phones show the new chapters, and the labels read them.
    saved: () => { watchState.changed({ what: 'library' }, 'window'); labels.schedule() },
  })
  myCharts = new MyCharts(db, join(dataRoot(), 'assets', 'chart-covers'), createCoverThumbnail)
  chartMaker = new ChartMaker({
    db, log, fileState,
    folder: join(dataRoot(), 'chart-runs'),
    ask: (request, signal) => openai.request(request, signal),
    availability: async () => { try { return await requireOpenAI() } catch { return currentAvailability() } },
    failed: error => openai.failed(error),
    description: title => storeCatalog.descriptionOf(title),
    emit: making => sendToRenderer('chart-maker:making', making),
    keep: (instructionalId, shown) => db.addChart(instructionalId, shown),
  })
  // A video converted for playback from a position, for Rolla's player and for phones.
  // Phones pick a quality; Rolla's own player doesn't, and gets 720p.
  const qualities = new PlaybackQualities(runFfmpeg(ffmpegPath))
  const timeline = previews = new PreviewMaker({ assetsRoot: join(dataRoot(), 'assets'), video: id => db.getVideo(id), fileState, run: runQuietly(ffmpegPath), playerWaiting, log: message => console.warn(`[previews] ${message}`) })
  const playbackResponse = async (videoId: string, start: number, signal: AbortSignal, quality?: PlaybackQuality): Promise<Response> => {
    const video = db.getVideo(videoId)
    if (!video || !existsSync(video.sourcePath)) return new Response('Video unavailable', { status: 404 })
    if (!Number.isSafeInteger(start) || start < 0 || (video.durationMs && start >= video.durationMs)) return new Response('Invalid playback position', { status: 416 })
    // ffmpeg would block on a file still in the cloud until all of it downloads; ask for it instead.
    if (await fileState(video.sourcePath) === 'cloud') { requestDownload(video.sourcePath); return new Response('Downloading from cloud storage', { status: 503, headers: { 'Retry-After': '5' } }) }
    // Watched for the first time since Rolla made these: its timeline gets its pictures, once the player has what it needs.
    timeline.want(video.id, start)
    if (!quality) return playbackStream(video.sourcePath, start, signal)
    let plan = await qualities.video(video.sourcePath, quality)
    let from = start
    if (plan.kind === 'copy') {
      // The file's own video can only start at a keyframe; if there's none to find, convert instead.
      const keyframe = await qualities.keyframeAtOrBefore(video.sourcePath, start)
      if (keyframe === null) plan = await qualities.video(video.sourcePath, '1080p')
      else from = keyframe
    }
    if (signal.aborted) return new Response('Cancelled', { status: 499 })
    const response = playbackStream(video.sourcePath, from, signal, plan)
    response.headers.set('X-Rolla-Start-Ms', String(from))
    response.headers.set('X-Rolla-Quality', plan.quality)
    return response
  }
  const previewResponse = async (videoId: string, request: PreviewRequest): Promise<Response> => {
    const jpeg = 'sheet' in request ? await timeline.sheet(videoId, request.sheet) : await roughPreview(videoId, request.atMs)
    return jpeg ? new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg' } }) : new Response('No picture', { status: 404, headers: { 'Cache-Control': 'no-store' } })
  }
  // The frame taken when the video was added, if one was taken around then.
  const roughPreview = async (videoId: string, atMs: number): Promise<Buffer | null> => {
    const frame = db.visualFrames(videoId, Math.max(0, atMs - ROUGH_STEP_MS + 1), atMs, 3).at(-1)
    return frame ? readFile(frame.path).catch(() => null) : null
  }
  const stills = new ChapterStills({ video: id => db.getVideo(id), fileState, extract: extractAnalysisFrame })
  const stillResponse = async (videoId: string, atMs: number, maxSide?: number): Promise<Response> => {
    const picture = await stills.picture(videoId, atMs, maxSide)
    return picture ? new Response(new Uint8Array(picture), { headers: { 'Content-Type': 'image/jpeg' } }) : new Response('No picture', { status: 404 })
  }
  protocol.handle('rolla-media', async request => {
    const url = new URL(request.url)
    if (url.host === 'still') return stillResponse(decodeURIComponent(url.pathname.slice(1)), Number(url.searchParams.get('at')), url.searchParams.has('large') ? LARGE_STILL_SIDE : undefined)
    if (url.host === 'preview') {
      const number = (name: string) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined)
      const wanted = readPreviewRequest({ sheet: number('sheet'), atMs: number('at') })
      return wanted ? previewResponse(decodeURIComponent(url.pathname.slice(1)), wanted) : new Response('Invalid picture', { status: 400 })
    }
    if (url.host === 'playback') {
      const response = await playbackResponse(decodeURIComponent(url.pathname.slice(1)), Number(url.searchParams.get('start')), request.signal)
      response.headers.set('Access-Control-Allow-Origin', '*')
      return response
    }
    // Only the library's own videos and covers, and what Rolla made from them: never any file on the disk.
    const path = servableMediaPath(mediaPathFromUrl(request.url), dataRoot(), file => db.isLibraryFile(file))
    if (!path || !existsSync(path)) return new Response('Not found', { status: 404 })
    return mediaResponse(path, request.headers.get('range'))
  })
  const viewer = new PhoneViewer({
    db,
    state: watchState,
    quiz: () => watchQuiz,
    labels: () => labels.library(),
    phoneUrl: PHONE_URL,
    version: app.getVersion(),
    playback: playbackResponse,
    playbackOptions: async videoId => {
      const video = db.getVideo(videoId)
      const local = video && existsSync(video.sourcePath) && await fileState(video.sourcePath) !== 'cloud'
      return qualities.options(local ? video.sourcePath : null)
    },
    file: async path => (existsSync(path) ? mediaResponse(path, null) : new Response('Not found', { status: 404 })),
    still: stillResponse,
    preview: previewResponse,
    readSettings,
    writeSettings,
    onStatus: status => sendToRenderer('phone:status', status),
    hostPage: phoneHostPage(process.env.ELECTRON_RENDERER_URL, __dirname),
    preloadPath: join(__dirname, '../preload/phone-host.js'),
  })
  phone = viewer
  // Test this machine's encoders once phone viewing is on and Rolla has settled, not when a phone first plays.
  if (viewer.status().enabled) setTimeout(() => void qualities.encoders(), 20_000)
  ipcMain.handle('phone:status', () => viewer.status())
  ipcMain.handle('phone:set-enabled', (_, enabled: unknown) => viewer.setEnabled(enabled === true))
  ipcMain.handle('phone:set-keep-awake', (_, keepAwake: unknown) => viewer.setKeepAwake(keepAwake === true))
  ipcMain.handle('phone:start-pairing', () => viewer.startPairing())
  ipcMain.handle('phone:stop-pairing', () => viewer.stopPairing())
  ipcMain.handle('phone:confirm-pairing', (_, accept: unknown) => viewer.confirmPairing(accept === true))
  ipcMain.handle('phone:remove-device', (_, id: unknown) => viewer.removeDevice(String(id)))
  ipcMain.handle('phone:reset-pairing', () => viewer.resetPairing())
  ipcMain.handle('phone:refresh-apps', () => viewer.refreshApps())
  fanatics = new FanaticsService({ db, downloadsRoot: () => join(dataRoot(), 'bjjfanatics'), ffmpeg: ffmpegPath, appVersion: app.getVersion(), parentWindow: () => window, log, emit: download => sendToRenderer('fanatics:download', download), importDownload: importFanaticsDownload })
  const youtubeReporter = new YouTubeReporter(reportYouTubeProblem)
  const downloads = youtube = new YouTubeService({
    db,
    ytdlp: new Ytdlp({ program: ytdlpPath(), ffmpeg: ffmpegPath, cacheDir: join(dataRoot(), 'youtube', '.cache') }),
    root: () => join(dataRoot(), 'youtube'),
    appVersion: app.getVersion(),
    fetch: (url, init) => net.fetch(url, init),
    online: () => net.isOnline(),
    emit: imports => sendToRenderer('youtube:changed', imports),
    onVideo: video => { processor.enqueue(video.id); sendToRenderer('library:progress', video); labels.schedule() },
    onInstructional: (id, change) => {
      if (change === 'added') labels.schedule()
      else { const instructional = db.listInstructionals().find(item => item.id === id); if (instructional) queueCoverThumbnail(instructional) }
    },
    checkForUpdate: () => void updater?.check(),
    log,
    report: problem => youtubeReporter.report(problem),
  })
  powerMonitor.on('resume', () => { downloads.connectionMayBeBack(); chapterMaker?.connectionMayBeBack(); chartMaker?.connectionMayBeBack() })
  // A moment after opening: a download that outlived a crash of Rolla ends by itself first.
  setTimeout(() => { downloads.recover(); chapterMaker?.recover(); chartMaker?.recover() }, 3000)
  const youtubeSource = (value: unknown): YouTubeSource => { if (value !== 'playlist' && value !== 'video') throw new Error('Unknown kind of YouTube link.'); return value }
  ipcMain.handle('youtube:preview', (_, source: unknown, link: unknown) => downloads.preview(youtubeSource(source), String(link)))
  ipcMain.handle('youtube:add', (_, source: unknown, id: unknown) => { if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{2,64}$/.test(id)) throw new Error('Not a YouTube id.'); return downloads.add(youtubeSource(source), id) })
  ipcMain.handle('youtube:imports', () => downloads.imports())
  ipcMain.handle('youtube:retry', (_, id: unknown) => downloads.retry(String(id)))
  ipcMain.handle('youtube:cancel', (_, id: unknown) => downloads.cancel(String(id)))
  ipcMain.handle('youtube:dismiss', (_, id: unknown) => downloads.dismiss(String(id)))
  ipcMain.handle('catalog:products', (_, keys: unknown) => storeCatalog.views(storeCatalog.get(Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string').slice(0, 50) : []), localInstructionals(db)))
  ipcMain.handle('catalog:open', async (_, key: unknown) => {
    // Only a product page on the store's own site: the URL comes from the catalogue, not the page.
    const record = typeof key === 'string' ? storeCatalog.get([key])[0] : undefined
    const store = record && STORES.find(item => item.id === record.store)
    if (record && store && record.url.startsWith(`${store.origin}/products/`)) await shell.openExternal(record.url)
  })
  ipcMain.handle('catalog:status', () => storeCatalog.status())
  ipcMain.handle('fanatics:sign-in', () => fanatics.signIn())
  ipcMain.handle('fanatics:sign-out', () => fanatics.signOut())
  ipcMain.handle('fanatics:library', (_, sync?: boolean) => fanatics.listLibrary(Boolean(sync)))
  ipcMain.handle('fanatics:resolve-link', (_, link: string) => fanatics.resolveLink(String(link)))
  ipcMain.handle('fanatics:start-import', (_, productId: string, force?: boolean) => fanatics.startImport(String(productId), Boolean(force)))
  ipcMain.handle('fanatics:link', (_, productId: string, instructionalId: string) => fanatics.link(String(productId), String(instructionalId)))
  ipcMain.handle('fanatics:cancel', (_, productId: string) => fanatics.cancel(String(productId)))
  ipcMain.handle('fanatics:downloads', () => fanatics.downloadsShown())
  ipcMain.handle('fanatics:report-bug', (_, report: string) => fanatics.reportBug(String(report)))
  ipcMain.handle('library:list', () => ({ instructionals: db.listInstructionals(), videos: db.listVideosInChapterOrder() }))
  ipcMain.handle('library:inspections', (_, ids?: string[]) => db.listVideoInspections(ids))
  ipcMain.handle('library:create', (_, title: string, coverPath?: string | null) => { const instructional = db.createInstructional(title, coverPath && existsSync(coverPath) ? coverPath : null); queueCoverThumbnail(instructional); labels.schedule(); return instructional })
  ipcMain.handle('library:delete', async (_, id: string) => { const instructional = db.listInstructionals().find(item => item.id === id); if (!instructional) return false; if (!(await askPerson({ title: `Delete “${instructional.title}”?`, detail: 'Generated transcripts and media assets will be removed. Your original video files will remain untouched.', confirm: 'Delete instructional', danger: true }))) return false; const videoIds = db.listVideos().filter(video => video.instructionalId === id).map(video => video.id); await youtube?.removeInstructional(id); await folderImporter.removeInstructional(id); await processor.removeVideos(videoIds); await previews?.forget(videoIds); for (const videoId of db.deleteInstructional(id)) rmSync(join(dataRoot(), 'assets', videoId), { recursive: true, force: true }); rmSync(join(dataRoot(), 'assets', 'covers', `${id}.jpg`), { force: true }); log(`Deleted instructional: ${instructional.title}`); watchState.changed({ what: 'library' }, 'window'); return true })
  ipcMain.handle('library:add-videos', async (_, instructionalId: string) => { const result = await dialog.showOpenDialog({ properties: ['openFile','multiSelections'] }); return result.canceled ? [] : importPaths(instructionalId, result.filePaths) })
  ipcMain.handle('library:choose-import-items', async () => { const result = await dialog.showOpenDialog({ properties: ['openFile', 'openDirectory', 'multiSelections'] }); return result.canceled ? [] : result.filePaths })
  ipcMain.handle('library:import-files', (_, instructionalId: string, paths: string[]) => importPaths(instructionalId, paths))
  ipcMain.handle('library:inspect-files', (_, paths: string[]) => inspectMediaPaths(paths))
  ipcMain.handle('library:preview-folders', (_, paths: string[]) => previewInstructionalFolders(paths))
  ipcMain.handle('library:queue-folders', (_, folders: Array<{ folder: string; title: string }>) => { const jobs = folders.map(item => db.createFolderImport(item.folder, item.title)); for (const job of jobs) folderImporter.enqueue(job.id); return jobs })
  ipcMain.handle('library:imports', () => db.listFolderImports())
  ipcMain.handle('library:queue-health', () => folderImporter.health())
  ipcMain.handle('library:resume-imports', (_, id: unknown) => { folderImporter.resume(typeof id === 'string' ? id : undefined); return folderImporter.health() })
  ipcMain.handle('library:import-root', (_, root: string) => importInstructionalRoot(root))
  ipcMain.handle('library:retry', (_, id: string) => processor.enqueue(id))
  ipcMain.handle('library:cancel', (_, id: string) => processor.cancel(id))
  ipcMain.handle('library:jobs', (_, id?: string) => processor.jobs(id))
  ipcMain.handle('library:job-events', (_, id: string) => db.events(id))
  ipcMain.handle('library:logs', () => processingLog)
  ipcMain.handle('library:log-path', () => processorLogPath())
  ipcMain.handle('terminology:review', (_, videoId: string) => db.terminologyReview(videoId))
  ipcMain.handle('terminology:resolve', (_, id: string, status: 'accepted'|'rejected', termId?: string) => db.reviewTermMention(id, status, termId))
  ipcMain.handle('terminology:refresh', async (_, instructionalId?: string) => {
    if (!instructionalId) return processor.refreshTerminology()
    const instructional = db.listInstructionals().find(item => item.id === instructionalId); if (!instructional) return 0
    const videoIds = db.listVideos().filter(video => video.instructionalId === instructionalId && video.transcriptOrigin).map(video => video.id)
    if (!videoIds.length) return 0
    const yes = await askPerson({ title: `Refresh transcripts for “${instructional.title}”?`, detail: `${videoIds.length} video${videoIds.length === 1 ? '' : 's'} will be transcribed again with the current BJJ terminology prompt. Videos with embedded subtitles are only reindexed.`, confirm: 'Refresh transcripts' })
    return yes ? processor.refreshTerminology(videoIds) : 0
  })
  ipcMain.handle('library:set-cover', async (_, instructionalId: string) => {
    const instructional = db.listInstructionals().find(item => item.id === instructionalId); if (!instructional) return false
    const result = await dialog.showOpenDialog(window!, { title: `Choose a cover for “${instructional.title}”`, properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
    const source = result.filePaths[0]; if (result.canceled || !source) return false
    const sources = join(dataRoot(), 'assets', 'covers', 'sources'); mkdirSync(sources, { recursive: true })
    const coverPath = join(sources, `${instructionalId}${extname(source).toLowerCase() || '.jpg'}`)
    for (const old of [instructional.coverPath, instructional.coverThumbnailPath]) if (old && old.startsWith(join(dataRoot(), 'assets', 'covers')) && old !== coverPath) rmSync(old, { force: true })
    if (resolve(source) !== coverPath) copyFileSync(source, coverPath)
    rmSync(join(dataRoot(), 'assets', 'covers', `${instructionalId}.jpg`), { force: true })
    db.updateInstructionalCover(instructionalId, coverPath); db.updateInstructionalCoverThumbnail(instructionalId, null)
    const thumbnailPath = await createCoverThumbnail(coverPath, instructionalId, join(dataRoot(), 'assets', 'covers'))
    db.updateInstructionalCoverThumbnail(instructionalId, thumbnailPath)
    return true
  })
  ipcMain.handle('sessions:list', () => db.listSessions()); ipcMain.handle('sessions:any-asked', () => db.anyQuestionAsked()); ipcMain.handle('sessions:create', (_, title?: string) => db.createSession(title)); ipcMain.handle('sessions:start', async (_, firstPrompt: string) => db.createSession(await sessionTitle(firstPrompt))); ipcMain.handle('sessions:for-instructional', (_, instructionalId: string) => { const instructional = db.listInstructionals().find(item => item.id === instructionalId); if (!instructional) throw new Error('This instructional is no longer in your library.'); return db.sessionForInstructional(instructional.id, instructional.title) }); ipcMain.handle('sessions:delete', (_, id: string) => db.deleteSession(id)); ipcMain.handle('sessions:clear', (_, id: string) => db.clearSession(id)); ipcMain.handle('sessions:messages', (_, id: string) => db.messages(id)); ipcMain.handle('sessions:turns', (_, id: string) => db.turns(id)); ipcMain.handle('sessions:audit', (_, id: string) => db.audit(id))
  // retry: the question was sent before and got no answer, so it is saved only if it is not already the last message.
  handleAiRequest('sessions:send', async (_, sessionId: string, text: string, model: AnalysisModel = DEFAULT_ANALYSIS_MODEL, effort: ReasoningEffort = DEFAULT_REASONING_EFFORT, retry = false, context?: WatchContext | null) => { const send = (event: Omit<AnalysisEvent, 'sessionId'>) => sendAnalysisEvent({ ...event, sessionId }); if (!isAnalysisModel(model)) throw new Error('Unsupported analysis model.'); if (!isReasoningEffort(effort)) throw new Error('Unsupported reasoning effort.'); model = usableModel(model, await requireOpenAI()); const last = retry ? db.messages(sessionId).at(-1) : undefined; if (!(last?.role === 'user' && last.text === text)) db.addMessage(sessionId, 'user', text); try { const result = await analysis.answer(sessionId, text, value => send({ type: 'delta', text: value }), value => send({ type: 'tool', text: value }), value => send({ type: 'replace', text: value }), model, effort, watchContext(context)); const message = db.addMessage(sessionId, 'assistant', result.text, result.citations); send({ type: 'complete', message }) } catch (error) { send({ type: 'error', text: openai.failed(error) }) } })
  ipcMain.handle('quizzes:list', () => db.listQuizzes())
  ipcMain.handle('quizzes:get', (_, id: string) => db.getQuiz(id))
  handleAiRequest('quizzes:generate', async (_, input: QuizGenerationInput) => { const model = usableModel(QUIZ_MODEL, await requireOpenAI()); try { return await quizzes.generate(input, status => sendToRenderer('quiz:generation-event', { status }), model) } catch (error) { throw new Error(openai.failed(error), { cause: error }) } })
  ipcMain.handle('quizzes:start-attempt', (_, quizId: string) => db.startQuizAttempt(quizId))
  ipcMain.handle('quizzes:submit-answer', (_, attemptId: string, questionId: string, optionId: string) => db.submitQuizAnswer(attemptId, questionId, optionId))
  ipcMain.handle('quizzes:attempts', (_, quizId: string) => db.quizAttempts(quizId))
  ipcMain.handle('quizzes:get-attempt', (_, id: string) => db.getQuizAttempt(id))
  ipcMain.handle('diagrams:list', (_, sessionId?: string) => db.listDiagrams(sessionId))
  ipcMain.handle('diagrams:get', (_, id: string) => { const diagram = db.getDiagram(id); return diagram ? { diagram, annotations: db.annotations(id) } : null })
  // A diagram is a flow chart, made the same way as in a conversation and saved as the same text.
  const chartFor = async (instructionalIds: string[], topic: string) => { const { text, citations } = flowChartAnswer(await flowCharts.draw({ instructionalIds, topic })); return { text: linkAskMarkers(text), citations } }
  handleAiRequest('diagrams:create', async (_, input: { sessionId: string; title: string; instructionalIds: string[]; prompt: string }) => {
    if (!db.listSessions().some(item => item.id === input.sessionId)) throw new Error('Analysis session not found')
    await requireOpenAI()
    const diagram = db.createDiagram(input)
    try { return db.updateDiagram(diagram.id, { answer: await chartFor(input.instructionalIds, input.prompt), status: 'ready', error: null }) }
    catch (error) { return db.updateDiagram(diagram.id, { status: 'failed', error: openai.failed(error) }) }
  })
  handleAiRequest('diagrams:revise', async (_, id: string, prompt: string) => {
    const current = db.getDiagram(id); if (!current) throw new Error('Diagram not found')
    await requireOpenAI(); db.updateDiagram(id, { prompt, status: 'generating', error: null })
    try { return db.updateDiagram(id, { answer: await chartFor(current.instructionalIds, prompt), graph: null, status: 'ready', error: null }) }
    catch (error) { return db.updateDiagram(id, { status: 'failed', error: openai.failed(error) }) }
  })
  // A chart that is already shown, changed the way its reader asks. Every view of it is told.
  const chartChanges = new ChartChanges(db, flowCharts)
  const chartOwner = (value: unknown): ChartOwner => { const owner = value as Partial<ChartOwner> | null; if (!owner || (owner.kind !== 'message' && owner.kind !== 'diagram') || typeof owner.id !== 'string') throw new Error('Chart not found'); return { kind: owner.kind, id: owner.id } }
  handleAiRequest('charts:change', async (_, value: unknown, index: number, request: string, inside: string | null) => {
    const owner = chartOwner(value); await requireOpenAI()
    try {
      const update = await chartChanges.change(owner, index, String(request), typeof inside === 'string' ? inside : null, status => sendToRenderer('charts:status', { id: owner.id, index, status }))
      sendToRenderer('charts:update', update); return update
    } catch (error) { if (error instanceof ChangeRefused) throw error; throw new Error(openai.failed(error), { cause: error }) }
  })
  ipcMain.handle('charts:undo', (_, value: unknown, index: number) => { const update = chartChanges.undo(chartOwner(value), index); sendToRenderer('charts:update', update); return update })
  ipcMain.handle('diagrams:delete', (_, id: string) => db.deleteDiagram(id))
  ipcMain.handle('diagrams:save-annotation', (_, input) => db.saveDiagramAnnotation(input))
  ipcMain.handle('diagrams:delete-annotation', (_, id: string) => db.deleteDiagramAnnotation(id))
  ipcMain.handle('diagrams:export-pdf', (_, id: string) => exportDiagramPdf(id))
  ipcMain.handle('diagrams:credit', (_, videoIds: unknown) => creditOf(videoIds))
  ipcMain.handle('diagrams:export-chart-pages', (_, title: unknown, printouts: unknown) => exportChartPages(title, printouts))
  ipcMain.handle('diagrams:export-mermaid-pdf', (_, title: unknown, svg: unknown, boxes: unknown, videoIds: unknown) => exportMermaidPdf(title, svg, boxes, videoIds))
  ipcMain.handle('diagrams:copy-picture', (_, title: unknown, svg: unknown, videoIds: unknown) => copyChartPicture(title, svg, videoIds))
  ipcMain.handle('diagrams:open-pdf', async (_, path: unknown) => { const error = await shell.openPath(exportedPdf(path)); if (error) throw new Error(error) })
  ipcMain.handle('diagrams:reveal-pdf', (_, path: unknown) => shell.showItemInFolder(exportedPdf(path)))
  ipcMain.handle('settings:has-key', () => Boolean(apiKey()))
  ipcMain.handle('settings:key-status', () => keyMonitor.current())
  ipcMain.handle('settings:refresh-key', () => keyMonitor.refresh())
  // The fixed address where credit is added to an OpenAI account, opened in the user's browser.
  ipcMain.handle('settings:open-billing', () => shell.openExternal(OPENAI_BILLING_URL))
  ipcMain.handle('credit:status', () => credit.current())
  ipcMain.handle('credit:refresh', () => credit.refresh())
  ipcMain.handle('credit:sign-in-code', (_, email: unknown) => credit.requestSignInCode(typeof email === 'string' ? email : ''))
  ipcMain.handle('credit:sign-in', (_, email: unknown, code: unknown) => credit.signIn(typeof email === 'string' ? email : '', typeof code === 'string' ? code : ''))
  ipcMain.handle('credit:sign-out', () => credit.signOut())
  ipcMain.handle('window:is-full-screen', () => window?.isFullScreen() ?? false)
  ipcMain.handle('feedback:send', (_, message: unknown, email: unknown) => credit.sendFeedback({ message: typeof message === 'string' ? message : '', email: typeof email === 'string' ? email : '', appVersion: app.getVersion(), platform: `${process.platform} ${process.arch}` }))
  ipcMain.handle('questions:waiting', () => questions.list())
  ipcMain.handle('questions:answer', (_, id: unknown, yes: unknown) => questions.answer(String(id), yes === true))
  ipcMain.handle('app:status', () => appStatus())
  ipcMain.handle('app:check-for-updates', () => checkForUpdates())
  ipcMain.handle('app:install-update', () => installUpdate())
  ipcMain.handle('app:open-update-page', () => updater?.openPage())
  ipcMain.handle('settings:crash-reports', () => crashReportsStatus(crashReportsOn))
  ipcMain.handle('settings:set-crash-reports', (_, enabled: unknown) => {
    crashReportsOn = enabled !== false
    if (!crashReportsOn) stopCrashReports()
    writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), crashReports: crashReportsOn }), { mode: 0o600 })
    return crashReportsStatus(crashReportsOn)
  })
  // The disclaimer people agree to before first use (legal.tsx), and again when DISCLAIMER_VERSION is raised.
  ipcMain.handle('legal:status', () => {
    const saved = readSettings().disclaimer
    return { accepted: acceptsCurrentDisclaimer(saved), acceptedAt: acceptsCurrentDisclaimer(saved) ? (saved as DisclaimerAcceptance).acceptedAt ?? null : null }
  })
  ipcMain.handle('legal:accept', () => {
    const disclaimer: DisclaimerAcceptance = { version: DISCLAIMER_VERSION, acceptedAt: new Date().toISOString() }
    writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), disclaimer }), { mode: 0o600 })
    if (!apiKey()) void credit.refresh()
  })
  // Whether the person shares which days they open Rolla (use-sharing.ts).
  ipcMain.handle('sharing:status', () => sharing.status())
  ipcMain.handle('sharing:answer', (_, share: unknown) => sharing.answer(share === true))
  // "Quit Rolla" on the first-run notice, for someone who doesn't agree.
  ipcMain.handle('legal:quit', () => app.quit())
  ipcMain.handle('community:open-discord', () => DISCORD_INVITE_URL ? shell.openExternal(DISCORD_INVITE_URL) : undefined)
  ipcMain.handle('credit:ask-plan', (_, email: unknown) => credit.askForPlan(typeof email === 'string' ? email : ''))
  // A key is checked before it is saved, and one OpenAI refuses is not saved, so a typo never replaces a working key.
  // The check sends one tiny request too: a new OpenAI account often has a valid key and no credit.
  ipcMain.handle('settings:save-key', async (_, key: string) => {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Secure key storage is unavailable.')
    // A key shaped wrong, or another company's, is refused here without sending it to anyone.
    const typed = keyFor(String(key ?? ''))
    if (!typed) return checkApiKey('')
    if ('problem' in typed) return formatProblem(typed.problem)
    const check = await checkApiKey(typed.key, undefined, undefined, { probe: true })
    if (check.problem === 'missing' || check.problem === 'rejected') return check
    await saveKey('apiKey', typed.key)
    keyMonitor.saved(check)
    return check
  })
  // Removes only the key, keeping anything else the settings file holds.
  ipcMain.handle('settings:remove-key', () => {
    removeKey('apiKey')
    keyMonitor.removed()
    // Free credit, if any is left, pays for answers again.
    void credit.refresh()
    return keyMonitor.current()
  })
  // With a typed key, tests that key only; without, checks the saved key again and records the result.
  ipcMain.handle('settings:check-key', async (_, key?: string) => {
    const typed = keyFor(String(key ?? ''))
    if (typed && 'problem' in typed) return formatProblem(typed.problem)
    if (typed) return checkApiKey(typed.key, undefined, undefined, { probe: true })
    const status = await keyMonitor.refresh({ probe: true })
    return status.state === 'checked' ? status.check : checkApiKey('')
  })
  ipcMain.handle('chapters:instructional', (_, id: string) => db.instructionalChapters(id))
  const maker = (): ChapterMaker => { if (!chapterMaker) throw new Error('Rolla is still starting. Try again in a moment.'); return chapterMaker }
  ipcMain.handle('chapters:making', (_, id: unknown) => maker().making(String(id)))
  ipcMain.handle('chapters:making-all', () => maker().list())
  ipcMain.handle('chapters:make', (_, id: unknown) => maker().start(String(id)))
  ipcMain.handle('chapters:resume', (_, id: unknown) => maker().resume(String(id)))
  ipcMain.handle('chapters:stop', (_, id: unknown) => maker().stop(String(id)))
  const charts = (): ChartMaker => { if (!chartMaker) throw new Error('Rolla is still starting. Try again in a moment.'); return chartMaker }
  ipcMain.handle('chart-maker:making', (_, id: unknown) => charts().making(String(id)))
  ipcMain.handle('chart-maker:making-all', () => charts().list())
  ipcMain.handle('chart-maker:make', (_, id: unknown) => charts().start(String(id)))
  ipcMain.handle('chart-maker:resume', (_, id: unknown) => charts().resume(String(id)))
  ipcMain.handle('chart-maker:stop', (_, id: unknown) => charts().stop(String(id)))
  ipcMain.handle('chart-maker:charts', (_, id: unknown) => db.charts(String(id)))
  ipcMain.handle('chart-maker:remove', (_, id: unknown) => db.removeChart(String(id)))
  ipcMain.handle('my-charts:list', () => myCharts.list())
  ipcMain.handle('my-charts:get', (_, id: unknown) => myCharts.get(String(id)))
  ipcMain.handle('my-charts:create', (_, shown: ShownChart, details: ChartDetails) => myCharts.create(shown, details))
  ipcMain.handle('my-charts:update', (_, id: unknown, details: ChartDetails) => myCharts.update(String(id), details))
  ipcMain.handle('my-charts:save', (_, id: unknown, shown: ShownChart) => myCharts.save(String(id), shown))
  ipcMain.handle('my-charts:remove', (_, id: unknown) => myCharts.remove(String(id)))
  ipcMain.handle('my-charts:pick-cover', async () => {
    const result = await dialog.showOpenDialog(window!, { title: 'Choose a cover', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
    return result.canceled || !result.filePaths[0] ? null : myCharts.addCover(result.filePaths[0])
  })
  ipcMain.handle('my-charts:rollas', () => myCharts.rollas())
  ipcMain.handle('my-charts:rolla-chart', (_, ref: unknown) => myCharts.rollaChart(String(ref)))
  ipcMain.handle('my-charts:from-drawing', (_, source: unknown, citations: Citation[]) => myCharts.fromDrawing(String(source), citations))
  ipcMain.handle('labels:library', () => labels.library())
  // What Rolla's window changes here it shows itself; the phones are told.
  const labelsEdited = <T>(result: T): T => { watchState.changed({ what: 'labels' }, 'window'); return result }
  ipcMain.handle('labels:set', (_, instructionalId: string, labelId: string, applied: boolean) => labelsEdited(labels.set(String(instructionalId), String(labelId), Boolean(applied))))
  ipcMain.handle('labels:create', (_, input: LabelInput) => labelsEdited(labels.create(input)))
  ipcMain.handle('labels:update', (_, id: string, patch: { name?: string; description?: string }) => labelsEdited(labels.update(String(id), patch ?? {})))
  ipcMain.handle('labels:delete', (_, id: string) => labelsEdited(labels.delete(String(id))))
  ipcMain.handle('labels:relabel', async () => { await labels.relabelAll(); return labels.library() })
  ipcMain.handle('media:file-states', async (_, ids: string[], download?: string[]) => Object.fromEntries(await Promise.all(ids.map(async id => {
    const video = db.getVideo(id); const state = video ? await fileState(video.sourcePath) : 'missing'
    if (state === 'cloud' && download?.includes(id)) requestDownload(video!.sourcePath)
    return [id, state] as const
  }))))
  ipcMain.handle('media:source-url', (_, id: string) => { const video = db.getVideo(id); return video && existsSync(video.sourcePath) ? mediaUrl(video.sourcePath) : null })
  ipcMain.handle('media:reveal', (_, id: string) => { const video = db.getVideo(id); if (!video || !existsSync(video.sourcePath)) throw new Error('The original video file is unavailable.'); shell.showItemInFolder(video.sourcePath) })
  ipcMain.handle('media:play', async (_, id: string) => { const video = db.getVideo(id); if (!video || !existsSync(video.sourcePath)) throw new Error('The original video file is unavailable.'); const error = await shell.openPath(video.sourcePath); if (error) throw new Error(error) })
  ipcMain.handle('media:snippet', async (_, id: string, start: number, end: number) => { const path = await media.snippet(id,start,end); return path ? mediaUrl(path) : null })
  ipcMain.handle('media:state-preview', async (_, id: string, start: number, end: number) => { const path = await media.statePreview(id,start,end); return path ? mediaUrl(path) : null })
  ipcMain.handle('media:frame', async (_, id: string, timestamp: number) => { const path = await media.evidence(id, timestamp, timestamp); return path ? mediaUrl(path) : null })
  // These are source subtitles, kept separate from the model's optional citation
  // label. The renderer uses their original timestamps to keep the cue in sync.
  ipcMain.handle('media:subtitles', (_, id: string) => db.subtitles(id))
  // The shared watch state (src/main/watch-state.ts): what has been watched of each video, for the share
  // watched shown on the Instructionals page; which chapters have been viewed and which are favourites,
  // for the player's outline; favourite instructionals; where each instructional was left off; and the
  // player's settings. Changes made here are told to the phones.
  ipcMain.handle('watch:record', (_, id: string, startMs: number, endMs: number) => (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs && startMs >= 0 && db.getVideo(String(id)) ? watchState.record(String(id), startMs, endMs, 'window') : { total: 0, ranges: [] }))
  ipcMain.handle('watch:ranges', (_, instructionalId: string) => db.watchRanges(String(instructionalId)))
  ipcMain.handle('watch:marks', (_, instructionalId: string) => db.chapterMarks(String(instructionalId)))
  ipcMain.handle('watch:set-mark', (_, videoId: string, startMs: number, patch: { favourite?: unknown; viewed?: unknown }) => watchState.setMark(videoId, startMs, patch, 'window'))
  ipcMain.handle('watch:favourites', () => db.favouriteInstructionals())
  ipcMain.handle('watch:set-favourite', (_, instructionalId: string, favourite: boolean) => watchState.setFavourite(instructionalId, favourite === true, 'window'))
  ipcMain.handle('watch:watched', () => db.watchedByVideo())
  ipcMain.handle('watch:clear', (_, instructionalId: string) => watchState.clearWatched(String(instructionalId), 'window'))
  ipcMain.handle('watch:place', (_, instructionalId: string) => watchState.place(String(instructionalId)))
  ipcMain.handle('watch:places', () => db.watchPlaces())
  const personal = new PersonalLibraryReader(db, () => labels.library())
  ipcMain.handle('watch:personal', () => personal.read())
  ipcMain.handle('watch:set-place', (_, instructionalId: string, videoId: string, positionMs: number) => watchState.setPlace(instructionalId, videoId, positionMs, 'window'))
  ipcMain.handle('watch:import-places', (_, places: unknown) => watchState.importPlaces(places))
  ipcMain.handle('watch:preferences', () => watchState.preferences())
  ipcMain.handle('watch:set-preferences', (_, patch: unknown) => watchState.setPreferences(patch, 'window'))
  // Quizzes while watching (src/main/watch-quiz-service.ts).
  ipcMain.handle('watch-quiz:setting', (_, instructionalId: unknown) => watchQuiz.setting(instructionalId))
  ipcMain.handle('watch-quiz:set-setting', (_, instructionalId: unknown, patch: unknown) => watchQuiz.setSetting(instructionalId, patch, 'window'))
  ipcMain.handle('watch-quiz:video', (_, videoId: unknown) => watchQuiz.video(videoId))
  ipcMain.handle('watch-quiz:answer', (_, questionId: unknown, choice: unknown) => watchQuiz.answer(questionId, choice ?? null, 'window'))
  ipcMain.handle('watch-quiz:overview', () => watchQuiz.overview())
  ipcMain.handle('watch-quiz:results', (_, instructionalId: unknown) => watchQuiz.results(instructionalId))
  ipcMain.handle('watch:import-preferences', (_, patch: unknown) => watchState.importPreferences(patch))
  ipcMain.handle('media:citation-cues', (_, id: string, start: number, end: number) => db.transcriptRange(id, start, end).map(segment => ({ startMs: segment.startMs, endMs: segment.endMs, text: segment.text })))
}
if (!isPrimaryInstance) app.quit()
else {
  // Opening Rolla while it runs, perhaps with its window closed.
  app.on('second-instance', showWindow)
  app.whenReady().then(async () => { const icon = appIconPath(); if (icon && process.platform === 'darwin') app.dock?.setIcon(icon); await bootstrap(); const rootArg = process.argv.find(value => value.startsWith('--import-instructionals-root=')); if (rootArg) { const root = rootArg.slice('--import-instructionals-root='.length); const imports = await importInstructionalRoot(root); console.info(`[import] Imported ${imports.length} instructionals from ${root}.`); app.quit(); return } createWindow(); if (process.platform !== 'darwin') addTray(appIconPath(), { open: showWindow, quit: () => app.quit() }); backfillCoverThumbnails(); startPackagedServices(); labels.schedule(3000); const thumbnailRetry = setInterval(backfillCoverThumbnails, 5 * 60_000); thumbnailRetry.unref(); app.on('activate', () => { if (!window?.isVisible()) showWindow() }) }).catch(error => { console.error('[import] Failed:', error instanceof Error ? error.message : error); app.exit(1) })
}
let quitting = false
let stopping: Promise<void> | null = null
const STOP_WORK_TIMEOUT_MS = 20_000
/** Ends background work, saving what the next start continues. Runs once, whether for quitting or for an update. */
function stopWork(): Promise<void> {
  return stopping ??= (async () => {
    stopPlaybackStreams()
    previews?.stop()
    fanatics?.shutdown()
    updater?.stop()
    chapterMaker?.shutdown()
    chartMaker?.shutdown()
    const stopped = Promise.all([processor.shutdown(), folderImporter.shutdown(), youtube?.shutdown()]).then(() => true)
    // Something that never ends must not keep Rolla from quitting, or an update from installing.
    const finished = await Promise.race([stopped, new Promise<false>(resolve => setTimeout(() => resolve(false), STOP_WORK_TIMEOUT_MS))])
    if (!finished) console.error('[shutdown] Background work did not stop in time; quitting anyway.')
  })().catch(error => console.error('[shutdown] Failed to stop background work:', error instanceof Error ? error.message : error))
}
app.on('before-quit', event => {
  if (quitting) return
  event.preventDefault()
  void stopWork()
    // Quit again on a later task. After SIGTERM or SIGINT, Electron emits before-quit from native code and runs promise
    // callbacks before its own quit returns; a quit started then is undone when the cancelled one finishes, leaving the app
    // running with no window.
    .finally(() => { quitting = true; setImmediate(() => app.quit()) })
})
// Rolla runs until it is told to quit, window or not. Without a listener Electron would quit.
app.on('window-all-closed', () => undefined)
