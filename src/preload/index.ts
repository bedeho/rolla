import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { RollaApi } from '../shared/types'
import { CRASH_REPORTS_ARG } from '../shared/community'

const api: RollaApi = {
  app: { status: () => ipcRenderer.invoke('app:status'), onStatus: listener => { const handler = (_: Electron.IpcRendererEvent, status: Parameters<typeof listener>[0]) => listener(status); ipcRenderer.on('app:status', handler); return () => ipcRenderer.removeListener('app:status', handler) }, checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'), installUpdate: () => ipcRenderer.invoke('app:install-update'), openUpdatePage: () => ipcRenderer.invoke('app:open-update-page') },
  library: { list: () => ipcRenderer.invoke('library:list'), inspections: (ids?: string[]) => ipcRenderer.invoke('library:inspections', ids), createInstructional: (title, coverPath) => ipcRenderer.invoke('library:create', title, coverPath), deleteInstructional: id => ipcRenderer.invoke('library:delete', id), addVideos: id => ipcRenderer.invoke('library:add-videos', id), chooseImportItems: () => ipcRenderer.invoke('library:choose-import-items'), importFiles: (id, paths) => ipcRenderer.invoke('library:import-files', id, paths), inspectFiles: paths => ipcRenderer.invoke('library:inspect-files', paths), previewFolders: paths => ipcRenderer.invoke('library:preview-folders', paths), queueFolders: folders => ipcRenderer.invoke('library:queue-folders', folders), imports: () => ipcRenderer.invoke('library:imports'), queueHealth: () => ipcRenderer.invoke('library:queue-health'), resumeImports: id => ipcRenderer.invoke('library:resume-imports', id), retry: id => ipcRenderer.invoke('library:retry', id), cancel: id => ipcRenderer.invoke('library:cancel', id), refreshTerminology: (instructionalId?: string) => ipcRenderer.invoke('terminology:refresh', instructionalId), setCover: (instructionalId: string) => ipcRenderer.invoke('library:set-cover', instructionalId), jobs: id => ipcRenderer.invoke('library:jobs', id), jobEvents: id => ipcRenderer.invoke('library:job-events', id), logs: () => ipcRenderer.invoke('library:logs'), logPath: () => ipcRenderer.invoke('library:log-path'), terminologyReview: id => ipcRenderer.invoke('terminology:review', id), reviewTerminology: (id, status, termId) => ipcRenderer.invoke('terminology:resolve', id, status, termId), onChanged: listener => { const handler = () => listener(); ipcRenderer.on('library:changed', handler); return () => ipcRenderer.removeListener('library:changed', handler) }, onProgress: listener => { const handler = (_: Electron.IpcRendererEvent, video: Parameters<typeof listener>[0]) => listener(video); ipcRenderer.on('library:progress', handler); return () => ipcRenderer.removeListener('library:progress', handler) }, onJobEvent: listener => { const handler = (_: Electron.IpcRendererEvent, event: Parameters<typeof listener>[0]) => listener(event); ipcRenderer.on('processing:event', handler); return () => ipcRenderer.removeListener('processing:event', handler) }, onImport: listener => { const handler = (_: Electron.IpcRendererEvent, job: Parameters<typeof listener>[0]) => listener(job); ipcRenderer.on('library:import', handler); return () => ipcRenderer.removeListener('library:import', handler) } },
  files: { path: file => webUtils.getPathForFile(file) },
  questions: { waiting: () => ipcRenderer.invoke('questions:waiting'), answer: (id, yes) => ipcRenderer.invoke('questions:answer', id, yes), onAsk: listener => { const handler = (_: Electron.IpcRendererEvent, question: Parameters<typeof listener>[0]) => listener(question); ipcRenderer.on('questions:ask', handler); return () => ipcRenderer.removeListener('questions:ask', handler) } },
  sessions: { list: () => ipcRenderer.invoke('sessions:list'), anyAsked: () => ipcRenderer.invoke('sessions:any-asked'), create: title => ipcRenderer.invoke('sessions:create', title), start: firstPrompt => ipcRenderer.invoke('sessions:start', firstPrompt), forInstructional: instructionalId => ipcRenderer.invoke('sessions:for-instructional', instructionalId), delete: id => ipcRenderer.invoke('sessions:delete', id), clear: id => ipcRenderer.invoke('sessions:clear', id), messages: id => ipcRenderer.invoke('sessions:messages', id), turns: id => ipcRenderer.invoke('sessions:turns', id), audit: id => ipcRenderer.invoke('sessions:audit', id), send: (id, text, model, effort, retry, context) => ipcRenderer.invoke('sessions:send', id, text, model, effort, retry, context), onEvent: listener => { const handler = (_: Electron.IpcRendererEvent, event: Parameters<typeof listener>[0]) => listener(event); ipcRenderer.on('analysis:event', handler); return () => ipcRenderer.removeListener('analysis:event', handler) } },
  quizzes: { list: () => ipcRenderer.invoke('quizzes:list'), get: id => ipcRenderer.invoke('quizzes:get', id), generate: input => ipcRenderer.invoke('quizzes:generate', input), startAttempt: id => ipcRenderer.invoke('quizzes:start-attempt', id), submitAnswer: (attemptId, questionId, optionId) => ipcRenderer.invoke('quizzes:submit-answer', attemptId, questionId, optionId), attempts: id => ipcRenderer.invoke('quizzes:attempts', id), getAttempt: id => ipcRenderer.invoke('quizzes:get-attempt', id), onGenerationEvent: listener => { const handler = (_: Electron.IpcRendererEvent, event: Parameters<typeof listener>[0]) => listener(event); ipcRenderer.on('quiz:generation-event', handler); return () => ipcRenderer.removeListener('quiz:generation-event', handler) } },
  charts: { change: (owner, index, request, inside) => ipcRenderer.invoke('charts:change', owner, index, request, inside), undo: (owner, index) => ipcRenderer.invoke('charts:undo', owner, index), onStatus: listener => { const receive = (_: unknown, event: Parameters<typeof listener>[0]) => listener(event); ipcRenderer.on('charts:status', receive); return () => ipcRenderer.removeListener('charts:status', receive) }, onUpdate: listener => { const receive = (_: unknown, update: Parameters<typeof listener>[0]) => listener(update); ipcRenderer.on('charts:update', receive); return () => ipcRenderer.removeListener('charts:update', receive) } },
  diagrams: { list: sessionId => ipcRenderer.invoke('diagrams:list', sessionId), get: id => ipcRenderer.invoke('diagrams:get', id), create: input => ipcRenderer.invoke('diagrams:create', input), revise: (id, prompt) => ipcRenderer.invoke('diagrams:revise', id, prompt), delete: id => ipcRenderer.invoke('diagrams:delete', id), saveAnnotation: input => ipcRenderer.invoke('diagrams:save-annotation', input), deleteAnnotation: id => ipcRenderer.invoke('diagrams:delete-annotation', id), exportPdf: id => ipcRenderer.invoke('diagrams:export-pdf', id), exportMermaidPdf: (title, svg, boxes, videoIds) => ipcRenderer.invoke('diagrams:export-mermaid-pdf', title, svg, boxes, videoIds), credit: videoIds => ipcRenderer.invoke('diagrams:credit', videoIds), exportChartPages: (title, printouts) => ipcRenderer.invoke('diagrams:export-chart-pages', title, printouts), copyPicture: (title, svg, videoIds) => ipcRenderer.invoke('diagrams:copy-picture', title, svg, videoIds), openPdf: path => ipcRenderer.invoke('diagrams:open-pdf', path), revealPdf: path => ipcRenderer.invoke('diagrams:reveal-pdf', path) },
  legal: { status: () => ipcRenderer.invoke('legal:status'), accept: () => ipcRenderer.invoke('legal:accept'), quit: () => ipcRenderer.invoke('legal:quit'), onOpen: listener => { const handler = () => listener(); ipcRenderer.on('legal:open', handler); return () => ipcRenderer.removeListener('legal:open', handler) } },
  community: { sendFeedback: (message, email) => ipcRenderer.invoke('feedback:send', message, email), openDiscord: () => ipcRenderer.invoke('community:open-discord'), crashReports: { active: process.argv.includes(CRASH_REPORTS_ARG), status: () => ipcRenderer.invoke('settings:crash-reports'), setEnabled: enabled => ipcRenderer.invoke('settings:set-crash-reports', enabled) }, sharing: { status: () => ipcRenderer.invoke('sharing:status'), answer: share => ipcRenderer.invoke('sharing:answer', share) } },
  settings: { hasApiKey: () => ipcRenderer.invoke('settings:has-key'), keyStatus: () => ipcRenderer.invoke('settings:key-status'), refreshKey: () => ipcRenderer.invoke('settings:refresh-key'), openBilling: () => ipcRenderer.invoke('settings:open-billing'), creditStatus: () => ipcRenderer.invoke('credit:status'), refreshCredit: () => ipcRenderer.invoke('credit:refresh'), askForPlan: email => ipcRenderer.invoke('credit:ask-plan', email), requestSignInCode: email => ipcRenderer.invoke('credit:sign-in-code', email), signIn: (email, code) => ipcRenderer.invoke('credit:sign-in', email, code), signOut: () => ipcRenderer.invoke('credit:sign-out'), onCreditStatus: listener => { const handler = (_: Electron.IpcRendererEvent, status: Parameters<typeof listener>[0]) => listener(status); ipcRenderer.on('credit:status', handler); return () => ipcRenderer.removeListener('credit:status', handler) }, onKeyStatus: listener => { const handler = (_: Electron.IpcRendererEvent, status: Parameters<typeof listener>[0]) => listener(status); ipcRenderer.on('settings:key-status', handler); return () => ipcRenderer.removeListener('settings:key-status', handler) }, saveApiKey: value => ipcRenderer.invoke('settings:save-key', value), removeApiKey: () => ipcRenderer.invoke('settings:remove-key'), checkApiKey: value => ipcRenderer.invoke('settings:check-key', value) },
  chartMaker: {
    making: id => ipcRenderer.invoke('chart-maker:making', id),
    makingAll: () => ipcRenderer.invoke('chart-maker:making-all'),
    make: id => ipcRenderer.invoke('chart-maker:make', id),
    resume: id => ipcRenderer.invoke('chart-maker:resume', id),
    stop: id => ipcRenderer.invoke('chart-maker:stop', id),
    charts: id => ipcRenderer.invoke('chart-maker:charts', id),
    remove: id => ipcRenderer.invoke('chart-maker:remove', id),
    onMaking: listener => { const handler = (_: Electron.IpcRendererEvent, making: Parameters<typeof listener>[0]) => listener(making); ipcRenderer.on('chart-maker:making', handler); return () => ipcRenderer.removeListener('chart-maker:making', handler) }
  },
  chapters: {
    forInstructional: id => ipcRenderer.invoke('chapters:instructional', id),
    making: id => ipcRenderer.invoke('chapters:making', id),
    makingAll: () => ipcRenderer.invoke('chapters:making-all'),
    make: id => ipcRenderer.invoke('chapters:make', id),
    resume: id => ipcRenderer.invoke('chapters:resume', id),
    stop: id => ipcRenderer.invoke('chapters:stop', id),
    onMaking: listener => { const handler = (_: Electron.IpcRendererEvent, making: Parameters<typeof listener>[0]) => listener(making); ipcRenderer.on('chapters:making', handler); return () => ipcRenderer.removeListener('chapters:making', handler) }
  },
  myCharts: {
    list: () => ipcRenderer.invoke('my-charts:list'),
    get: id => ipcRenderer.invoke('my-charts:get', id),
    create: (shown, details) => ipcRenderer.invoke('my-charts:create', shown, details),
    update: (id, details) => ipcRenderer.invoke('my-charts:update', id, details),
    save: (id, shown) => ipcRenderer.invoke('my-charts:save', id, shown),
    remove: id => ipcRenderer.invoke('my-charts:remove', id),
    pickCover: () => ipcRenderer.invoke('my-charts:pick-cover'),
    rollas: () => ipcRenderer.invoke('my-charts:rollas'),
    rollaChart: ref => ipcRenderer.invoke('my-charts:rolla-chart', ref),
    fromDrawing: (source, citations) => ipcRenderer.invoke('my-charts:from-drawing', source, citations)
  },
  labels: { library: () => ipcRenderer.invoke('labels:library'), set: (instructionalId, labelId, applied) => ipcRenderer.invoke('labels:set', instructionalId, labelId, applied), create: input => ipcRenderer.invoke('labels:create', input), update: (id, patch) => ipcRenderer.invoke('labels:update', id, patch), delete: id => ipcRenderer.invoke('labels:delete', id), relabel: () => ipcRenderer.invoke('labels:relabel'), onChanged: listener => { const handler = () => listener(); ipcRenderer.on('labels:changed', handler); return () => ipcRenderer.removeListener('labels:changed', handler) } },
  catalog: { products: keys => ipcRenderer.invoke('catalog:products', keys), open: key => ipcRenderer.invoke('catalog:open', key), status: () => ipcRenderer.invoke('catalog:status') },
  fanatics: { signIn: () => ipcRenderer.invoke('fanatics:sign-in'), signOut: () => ipcRenderer.invoke('fanatics:sign-out'), library: sync => ipcRenderer.invoke('fanatics:library', sync), resolveLink: link => ipcRenderer.invoke('fanatics:resolve-link', link), startImport: (productId, force) => ipcRenderer.invoke('fanatics:start-import', productId, force), link: (productId, instructionalId) => ipcRenderer.invoke('fanatics:link', productId, instructionalId), cancel: productId => ipcRenderer.invoke('fanatics:cancel', productId), downloads: () => ipcRenderer.invoke('fanatics:downloads'), reportBug: report => ipcRenderer.invoke('fanatics:report-bug', report), onDownload: listener => { const handler = (_: Electron.IpcRendererEvent, download: Parameters<typeof listener>[0]) => listener(download); ipcRenderer.on('fanatics:download', handler); return () => ipcRenderer.removeListener('fanatics:download', handler) } },
  youtube: {
    preview: (source, link) => ipcRenderer.invoke('youtube:preview', source, link),
    add: (source, sourceId) => ipcRenderer.invoke('youtube:add', source, sourceId),
    imports: () => ipcRenderer.invoke('youtube:imports'),
    retry: importId => ipcRenderer.invoke('youtube:retry', importId),
    cancel: importId => ipcRenderer.invoke('youtube:cancel', importId),
    dismiss: importId => ipcRenderer.invoke('youtube:dismiss', importId),
    onChange: listener => { const handler = (_: Electron.IpcRendererEvent, imports: Parameters<typeof listener>[0]) => listener(imports); ipcRenderer.on('youtube:changed', handler); return () => ipcRenderer.removeListener('youtube:changed', handler) },
  },
  media: { fileStates: (ids, download) => ipcRenderer.invoke('media:file-states', ids, download), sourceUrl: id => ipcRenderer.invoke('media:source-url', id), reveal: id => ipcRenderer.invoke('media:reveal', id), play: id => ipcRenderer.invoke('media:play', id), snippet: (id, start, end) => ipcRenderer.invoke('media:snippet', id, start, end), statePreview: (id, start, end) => ipcRenderer.invoke('media:state-preview', id, start, end), frame: (id, timestamp) => ipcRenderer.invoke('media:frame', id, timestamp), citationCues: (id, start, end) => ipcRenderer.invoke('media:citation-cues', id, start, end), subtitles: id => ipcRenderer.invoke('media:subtitles', id) },
  watchQuiz: {
    setting: instructionalId => ipcRenderer.invoke('watch-quiz:setting', instructionalId),
    setSetting: (instructionalId, patch) => ipcRenderer.invoke('watch-quiz:set-setting', instructionalId, patch),
    video: videoId => ipcRenderer.invoke('watch-quiz:video', videoId),
    answer: (questionId, choice) => ipcRenderer.invoke('watch-quiz:answer', questionId, choice),
    results: instructionalId => ipcRenderer.invoke('watch-quiz:results', instructionalId),
    overview: () => ipcRenderer.invoke('watch-quiz:overview'),
  },
  watch: {
    record: (id, startMs, endMs) => ipcRenderer.invoke('watch:record', id, startMs, endMs),
    watched: () => ipcRenderer.invoke('watch:watched'),
    clear: instructionalId => ipcRenderer.invoke('watch:clear', instructionalId),
    ranges: instructionalId => ipcRenderer.invoke('watch:ranges', instructionalId),
    marks: instructionalId => ipcRenderer.invoke('watch:marks', instructionalId),
    setMark: (videoId, startMs, patch) => ipcRenderer.invoke('watch:set-mark', videoId, startMs, patch),
    favourites: () => ipcRenderer.invoke('watch:favourites'),
    setFavourite: (instructionalId, favourite) => ipcRenderer.invoke('watch:set-favourite', instructionalId, favourite),
    place: instructionalId => ipcRenderer.invoke('watch:place', instructionalId),
    places: () => ipcRenderer.invoke('watch:places'),
    personal: () => ipcRenderer.invoke('watch:personal'),
    setPlace: (instructionalId, videoId, positionMs) => ipcRenderer.invoke('watch:set-place', instructionalId, videoId, positionMs),
    importPlaces: places => ipcRenderer.invoke('watch:import-places', places),
    preferences: () => ipcRenderer.invoke('watch:preferences'),
    setPreferences: patch => ipcRenderer.invoke('watch:set-preferences', patch),
    importPreferences: patch => ipcRenderer.invoke('watch:import-preferences', patch),
    onChanged: listener => { const handler = (_: Electron.IpcRendererEvent, change: Parameters<typeof listener>[0]) => listener(change); ipcRenderer.on('watch:changed', handler); return () => ipcRenderer.removeListener('watch:changed', handler) }
  },
  phone: {
    status: () => ipcRenderer.invoke('phone:status'),
    setEnabled: enabled => ipcRenderer.invoke('phone:set-enabled', enabled),
    setKeepAwake: keepAwake => ipcRenderer.invoke('phone:set-keep-awake', keepAwake),
    startPairing: () => ipcRenderer.invoke('phone:start-pairing'),
    stopPairing: () => ipcRenderer.invoke('phone:stop-pairing'),
    confirmPairing: accept => ipcRenderer.invoke('phone:confirm-pairing', accept),
    removeDevice: id => ipcRenderer.invoke('phone:remove-device', id),
    resetPairing: () => ipcRenderer.invoke('phone:reset-pairing'),
    refreshApps: () => ipcRenderer.invoke('phone:refresh-apps'),
    onStatus: listener => { const handler = (_: Electron.IpcRendererEvent, status: Parameters<typeof listener>[0]) => listener(status); ipcRenderer.on('phone:status', handler); return () => ipcRenderer.removeListener('phone:status', handler) }
  }
}
contextBridge.exposeInMainWorld('rolla', api)

// Closing the window only hides it (main/main-window.ts). Videos stop then, and none starts until the
// window is back: one still loading would otherwise begin to play with nothing on screen.
let closed = false
ipcRenderer.on('window:hidden', () => {
  closed = true
  if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined)
  for (const video of document.querySelectorAll('video')) video.pause()
})
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') closed = false })
document.addEventListener('play', event => { if (closed && event.target instanceof HTMLMediaElement) event.target.pause() }, true)

// On macOS and Windows the window has no title bar: the page's top bar makes room for the window
// buttons, at its left on macOS and its right on Windows (styles.css .inset-title-bar), except in
// full screen, where the system hides them. Linux keeps the desktop's title bar (main/window-frame.ts).
const windowButtons = process.platform === 'darwin' ? 'left' : process.platform === 'win32' ? 'right' : null
if (windowButtons) {
  const frame = (fullScreen: boolean) => { document.documentElement.classList.add('inset-title-bar', `window-buttons-${windowButtons}`); document.documentElement.classList.toggle('full-screen', fullScreen) }
  window.addEventListener('DOMContentLoaded', () => { frame(false); void ipcRenderer.invoke('window:is-full-screen').then(value => frame(Boolean(value))) })
  ipcRenderer.on('window:full-screen', (_, fullScreen: boolean) => frame(Boolean(fullScreen)))
}
