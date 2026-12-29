// What the Processing drawer lists: everything Rolla is working on in the background (downloads, folders
// being read, transcription), and what stopped and needs someone. One row per piece of work, built
// here from what each part of the app reports, so they all look and read the same.
import { chartNeedsAccess, chartTitle, CHART_PAUSE_ACTION, STEP_PROGRESS, type ChartMaking } from './agent-chart'
import type { FanaticsDownload } from './bjjfanatics'
import { chaptersDone, heldText, makingTitle, needsAccess, PAUSE_ACTION, type ChapterMaking } from './chapter-maker'
import { displayTitle } from './instructional-title'
import type { FolderImportJob, Instructional, ProcessingStage, Video } from './types'
import type { YouTubeImport } from './youtube'

/** What a row's button does; the window carries it out. */
export type ActivityAction =
  | { do: 'retry-youtube' | 'cancel-youtube' | 'dismiss-youtube'; id: string }
  | { do: 'retry-fanatics' | 'cancel-fanatics'; id: string }
  | { do: 'retry-import'; id: string }
  | { do: 'delete-instructional'; id: string }
  | { do: 'resume-chapters' | 'stop-chapters' | 'resume-chart' | 'stop-chart'; id: string }
  | { do: 'retry-videos'; ids: string[] }

interface Row {
  id: string
  title: string
  coverPath: string | null
  /** The instructional to open: only one with videos to watch. */
  instructionalId: string | null
}
export interface ActivityWork extends Row {
  /** Being worked on now, rather than waiting for its turn. */
  active: boolean
  status: string
  /** The status in a few words, for the closed drawer: what is being done now. */
  brief: string
  /** The video being worked on. */
  current: string | null
  /** 0–1, or null when there is no telling. */
  progress: number | null
  bytesPerSecond: number | null
  /** When something that is waiting is tried again, in milliseconds since 1970. */
  retryAt: number | null
  retry: ActivityAction | null
  cancel: ActivityAction | null
}
export interface ActivityProblem extends Row {
  summary: string
  /** Why, and for which videos: one entry per reason. */
  reasons: Array<{ message: string; videos: string[] }>
  retryAt: number | null
  retry: ActivityAction | null
  /** A button that opens the instructional, where the answer is given. */
  open?: string
  dismiss: { label: string; action: ActivityAction } | null
  /** A newer Rolla is what fixes it. */
  needsUpdate: boolean
}
export interface Activity { problems: ActivityProblem[]; working: ActivityWork[]; waiting: ActivityWork[] }

/** Nothing under way, and nothing stuck. */
export const isIdle = ({ problems, working, waiting }: Activity): boolean => !problems.length && !working.length && !waiting.length

export interface ActivitySources {
  instructionals: Array<Instructional & { videos: Video[] }>
  youtube: YouTubeImport[]
  folders: FolderImportJob[]
  fanatics: FanaticsDownload[]
  chapters?: ChapterMaking[]
  charts?: ChartMaking[]
}

const VERBS: Partial<Record<ProcessingStage, string>> = {
  waiting_for_source: 'Fetching from cloud storage',
  inspecting: 'Checking',
  extracting_subtitles: 'Reading subtitles',
  extracting_audio: 'Transcribing',
  transcribing: 'Transcribing',
  indexing: 'Transcribing',
}
const STOPPED: ReadonlySet<ProcessingStage> = new Set(['warning', 'failed', 'cancelled'])
const count = (number: number) => `${number.toLocaleString('en-US')} video${number === 1 ? '' : 's'}`
const share = (part: number, total: number) => (total === 1 ? 'The video' : part === total ? (total === 2 ? 'Both videos' : `All ${count(total)}`) : `${part.toLocaleString('en-US')} of ${count(total)}`)
const position = (verb: string, at: number, total: number) => (total === 1 ? verb : `${verb} ${Math.min(at, total).toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`)

function byReason(items: Array<{ title: string; message: string }>): ActivityProblem['reasons'] {
  const reasons = new Map<string, string[]>()
  for (const { title, message } of items) reasons.set(message, [...(reasons.get(message) ?? []), title])
  return [...reasons].map(([message, videos]) => ({ message, videos })).sort((a, b) => b.videos.length - a.videos.length)
}

/** Its videos are on their way, or failed to come, and none is there: the Processing drawer's business, not the library's. */
export function isArriving(instructional: { id: string; videos: unknown[] }, youtube: YouTubeImport[], folders: FolderImportJob[]): boolean {
  return !instructional.videos.length && (youtube.some(item => item.instructionalId === instructional.id) || folders.some(job => job.instructionalId === instructional.id && job.status !== 'completed'))
}

export function buildActivity({ instructionals, youtube, folders, fanatics, chapters = [], charts = [] }: ActivitySources): Activity {
  const problems: ActivityProblem[] = []
  const work: ActivityWork[] = []

  // One problem stops every YouTube download, so it is said once.
  const stopped = youtube.find(item => item.state === 'stopped' && item.problem)
  if (stopped?.problem) problems.push({
    id: 'youtube', title: 'YouTube downloads have stopped', coverPath: null, instructionalId: null,
    summary: stopped.problem.message, reasons: [], retryAt: stopped.retryAt,
    retry: { do: 'retry-youtube', id: stopped.id }, dismiss: null, needsUpdate: stopped.problem.kind === 'outdated',
  })

  for (const download of fanatics) {
    const row = { id: `fanatics:${download.productId}`, title: displayTitle(download.title).title, coverPath: null, instructionalId: null }
    if (download.status === 'downloading') work.push({ ...row, active: true, status: download.step || 'Downloading', brief: download.step || 'Downloading', current: null, progress: download.progress, bytesPerSecond: null, retryAt: null, retry: null, cancel: { do: 'cancel-fanatics', id: download.productId } })
    if (download.status === 'failed') problems.push({
      ...row, summary: download.error?.message ?? 'The download from BJJ Fanatics didn’t work.', reasons: [], retryAt: null,
      retry: { do: 'retry-fanatics', id: download.productId }, dismiss: { label: 'Dismiss', action: { do: 'cancel-fanatics', id: download.productId } }, needsUpdate: false,
    })
  }

  const downloads = new Map(youtube.map(item => [item.instructionalId, item]))
  const jobs = new Map<string, FolderImportJob[]>()
  for (const job of folders) if (job.status !== 'completed') jobs.set(job.instructionalId, [...(jobs.get(job.instructionalId) ?? []), job])

  const chartOf = new Map(charts.map(item => [item.instructionalId, item]))
  const makings = new Map(chapters.map(item => [item.instructionalId, item]))

  for (const { id, title: fullTitle, coverThumbnailPath, videos } of instructionals) {
    const row = { title: displayTitle(fullTitle).title, coverPath: coverThumbnailPath, instructionalId: videos.length ? id : null }
    const making = makings.get(id)
    if (making && making.state !== 'idle') {
      const nameOf = (videoId: string) => videos.find(video => video.id === videoId)?.title ?? 'A video'
      const resume = { do: 'resume-chapters', id } as const
      const stop = { do: 'stop-chapters', id } as const
      const failed = making.videos.filter(video => video.status === 'failed')
      if (making.state === 'failed') problems.push({
        ...row, id: `chapters:${id}`, summary: `${share(failed.length, making.videos.length)} couldn’t be given chapters`,
        reasons: byReason(failed.map(video => ({ title: nameOf(video.videoId), message: video.detail ?? 'It didn’t work.' }))), retryAt: null,
        retry: resume, dismiss: { label: 'Dismiss', action: stop }, needsUpdate: false,
      })
      else if (making.state === 'paused' && making.pause) problems.push({
        ...row, id: `chapters:${id}`, summary: makingTitle(making), reasons: [{ message: heldText(making) ?? '', videos: [] }], retryAt: null,
        // Set up on the instructional's page, or agreed to there: a key's owner sees what it costs first.
        ...(needsAccess(making) || making.pause === 'own-key' ? { retry: null, open: PAUSE_ACTION[making.pause] } : { retry: resume }),
        dismiss: { label: 'Stop', action: stop }, needsUpdate: false,
      })
      else {
        const reading = making.videos.find(video => video.status === 'working')
        work.push({
          ...row, id: `chapters:${id}`, active: making.state === 'working', status: makingTitle(making) + (making.state === 'waiting' && making.message ? ` · ${making.message}` : ''),
          brief: making.stopping ? 'Finishing chapters' : making.videos.length === 1 ? 'Generating chapters' : position('Chapters', chaptersDone(making) + 1, making.videos.length),
          current: reading ? nameOf(reading.videoId) : null, progress: chaptersDone(making) / making.videos.length, bytesPerSecond: null,
          retryAt: making.retryAt, retry: making.state === 'waiting' ? resume : null, cancel: making.stopping ? null : stop,
        })
      }
    }
    const chart = chartOf.get(id)
    if (chart && chart.state !== 'idle') {
      const resume = { do: 'resume-chart', id } as const
      const stop = { do: 'stop-chart', id } as const
      const shared = { ...row, id: `chart:${id}`, retryAt: chart.retryAt }
      if (chart.state === 'failed' || chart.state === 'paused') problems.push({
        ...shared, summary: chartTitle(chart), reasons: chart.message ? [{ message: chart.message, videos: [] }] : [],
        // Set up on the instructional's page, or agreed to there: a key's owner sees what it costs first.
        ...(chart.pause && (chartNeedsAccess(chart) || chart.pause === 'own-key') ? { retry: null, open: CHART_PAUSE_ACTION[chart.pause] } : { retry: resume }),
        dismiss: { label: chart.state === 'failed' ? 'Dismiss' : 'Stop', action: stop }, needsUpdate: false,
      })
      else work.push({
        ...shared, active: chart.step !== null, status: chart.state === 'working' && !chart.step ? 'Waiting to make the flow chart' : chartTitle(chart) + (chart.state === 'waiting' && chart.message ? ` · ${chart.message}` : ''),
        brief: 'Making a flow chart', current: null, progress: chart.step && STEP_PROGRESS[chart.step], bytesPerSecond: null,
        retry: chart.state === 'waiting' ? resume : null, cancel: stop,
      })
    }
    const download = downloads.get(id)
    const failed = download?.failed ?? []
    if (download && failed.length) problems.push({
      ...row, id: `download:${id}`, summary: `${share(failed.length, download.total)} couldn’t be downloaded`,
      reasons: byReason(failed.map(item => ({ title: item.title, message: item.problem.message }))), retryAt: null,
      retry: { do: 'retry-youtube', id: download.id }, dismiss: { label: 'Dismiss', action: { do: 'dismiss-youtube', id: download.id } },
      needsUpdate: failed.some(item => item.problem.kind === 'outdated'),
    })
    const broken = videos.filter(video => STOPPED.has(video.stage))
    if (broken.length) problems.push({
      ...row, id: `videos:${id}`, summary: `${share(broken.length, videos.length)} couldn’t be transcribed`,
      reasons: byReason(broken.map(video => ({ title: video.title, message: video.error || 'It was stopped before it was done.' }))), retryAt: null,
      retry: { do: 'retry-videos', ids: broken.map(video => video.id) }, dismiss: null, needsUpdate: false,
    })
    const reading = jobs.get(id) ?? []
    for (const job of reading) {
      // A folder that failed after some of its videos were added has nothing left to say.
      if (job.status !== 'paused' && !(job.status === 'failed' && !videos.length)) continue
      problems.push({
        ...row, id: `folder:${job.id}`, summary: job.error || 'Reading its folder was interrupted.', reasons: [], retryAt: null,
        retry: { do: 'retry-import', id: job.id }, dismiss: videos.length ? null : { label: 'Remove', action: { do: 'delete-instructional', id } }, needsUpdate: false,
      })
    }

    const arriving = download && download.state !== 'finished' ? download : null
    const folder = reading.find(job => job.status === 'running') ?? reading.find(job => job.status === 'queued')
    const processing = videos.filter(video => video.stage !== 'ready' && !STOPPED.has(video.stage))
    if (!arriving && !folder && !processing.length) continue

    const total = Math.max(videos.length, arriving ? arriving.total - failed.length : 0)
    const now = processing.find(video => video.stage !== 'queued')
    const parts: string[] = []
    const doing: string[] = []
    if (arriving) {
      const { done, total: wanted, current, state, problem } = arriving
      const soFar = done ? ` · ${done.toLocaleString('en-US')} of ${count(wanted)} downloaded` : ''
      if (state === 'downloading') {
        const now = position(current?.step === 'finishing' ? 'Finishing' : 'Downloading', done + failed.length + 1, wanted)
        parts.push(now)
        doing.push(now)
      } else if (state === 'waiting') parts.push((problem?.kind === 'limited' ? 'Waiting: YouTube is limiting downloads for now' : 'Waiting for the internet') + soFar)
      else if (state === 'stopped') parts.push(`Paused${soFar}`)
      else parts.push(wanted === 1 ? 'Waiting to download' : `${count(wanted - done - failed.length)} waiting to download`)
    }
    if (folder) parts.push(folder.status === 'running' ? (folder.discoveredFiles ? `Reading the folder: ${folder.completedFiles.toLocaleString('en-US')} of ${folder.discoveredFiles.toLocaleString('en-US')} files` : 'Reading the folder') : 'Waiting to read the folder')
    if (folder?.status === 'running') doing.push('Reading the folder')
    if (now) {
      const step = position(VERBS[now.stage] ?? 'Transcribing', videos.length - processing.length + 1, total)
      parts.push(step)
      doing.push(step)
    }
    // Beside a download or a folder being read, this says nothing new.
    else if (processing.length && !parts.length) parts.push(processing.length === 1 ? 'Waiting to be transcribed' : `${count(processing.length)} waiting to be transcribed`)

    // A downloaded video still has to be transcribed, so each half counts for half.
    const processed = videos.reduce((sum, video) => sum + (video.stage === 'ready' || STOPPED.has(video.stage) ? 1 : arriving ? 0.5 + video.progress / 200 : video.progress / 100), 0)
    const onItsWay = arriving?.current ? (arriving.current.progress ?? (arriving.current.step === 'finishing' ? 1 : 0)) / 2 : 0
    // With every video that is there done, what is left is the folder still being read.
    const onlyFolder = !arriving && !processing.length ? folder : undefined
    const waitingForYouTube = arriving?.state === 'waiting' ? arriving : null
    work.push({
      ...row, id: `work:${id}`,
      active: arriving?.state === 'downloading' || folder?.status === 'running' || now !== undefined,
      status: parts.join(' · '),
      brief: doing[0] ?? parts.join(' · '),
      current: arriving?.current?.title ?? now?.title ?? null,
      progress: onlyFolder ? (onlyFolder.discoveredFiles ? onlyFolder.completedFiles / onlyFolder.discoveredFiles : null) : total ? Math.min(1, (processed + onItsWay) / total) : null,
      bytesPerSecond: arriving?.current?.bytesPerSecond ?? null,
      // The connection coming back is noticed at once, so only YouTube's own limit has a time to tell.
      retryAt: waitingForYouTube?.problem?.kind === 'limited' ? waitingForYouTube.retryAt : null,
      retry: waitingForYouTube ? { do: 'retry-youtube', id: waitingForYouTube.id } : null,
      cancel: arriving ? { do: 'cancel-youtube', id: arriving.id } : null,
    })
  }
  return { problems, working: work.filter(item => item.active), waiting: work.filter(item => !item.active) }
}

/** "in 14 minutes", for something that is tried again by itself. */
export function untilRetry(retryAt: number, now: number): string {
  const minutes = Math.ceil((retryAt - now) / 60_000)
  return minutes > 90 ? `in about ${Math.round(minutes / 60)} hours` : minutes > 1 ? `in ${minutes} minutes` : 'in a moment'
}
