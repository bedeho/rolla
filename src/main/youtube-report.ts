// What a YouTube problem looks like in a crash report: which kind it was and what yt-dlp said, but
// never which video. Titles, ids, links and file names are taken out here, before the report goes
// through the same clean-up as every other one (crash-scrub.ts).
import type { YouTubeFailureKind } from '../shared/youtube'

export interface YouTubeProblem {
  kind: YouTubeFailureKind
  /** What Rolla was doing: "Downloading a video". */
  operation: string
  /** Whether it has stopped every download. */
  stopped: boolean
  /** The version of yt-dlp. */
  downloader: string | null
  /** What yt-dlp printed. */
  output: string
  /** Titles, ids and folders the output may mention. */
  names: string[]
}
export interface YouTubeProblemReport {
  message: string
  level: 'error' | 'warning'
  fingerprint: string[]
  tags: Record<string, string>
  details: string
}

/** Problems of Rolla, its downloader or YouTube. The rest are the video's, the connection's or the disk's. */
const REPORTED: ReadonlySet<YouTubeFailureKind> = new Set(['outdated', 'unknown', 'program', 'files', 'limited'])
/** One outage fails the same way over and over: each kind is told once in this long. */
export const REPORT_AGAIN_AFTER = 6 * 60 * 60_000
const LINES = 12
/** The `feature` tag of these reports. */
export const YOUTUBE = 'youtube'

/** The errors and warnings yt-dlp printed, without anything that says what was being downloaded. */
export function anonymousOutput(output: string, names: string[]): string {
  const lines = output.split('\n').map(line => line.trimEnd()).filter(Boolean)
  // The other lines tell of its progress, and name what it is working on.
  const problems = lines.filter(line => /^(?:ERROR|WARNING|Traceback|\w*(?:Error|Exception)\b|Exited with|Nothing arrived|Not found|No video)/.test(line))
  let text = (problems.length ? problems : lines).slice(-LINES).join('\n')
  text = text.replace(/https?:\/\/[^\s'"<>]+/gi, '<link>')
  // Longest first, so that a title inside a folder's name doesn't leave the rest of it behind.
  for (const name of [...new Set(names)].filter(name => name.trim().length > 2).sort((a, b) => b.length - a.length)) text = text.replaceAll(name, '<name>')
  return text
    .replace(/(\[youtube[^\]]*\]) [\w-]{2,64}:/gi, '$1 <id>:')
    .replace(/(?:[A-Za-z]:)?[\\/][^\n'":]*[\\/][^\n'":]*/g, '<path>')
    .slice(0, 2000)
}

/** Decides what is worth reporting, and says it once per kind in a while. */
export class YouTubeReporter {
  private sent = new Map<string, number>()
  constructor(private send: (report: YouTubeProblemReport) => void, private now: () => number = Date.now) {}

  report(problem: YouTubeProblem): void {
    if (!REPORTED.has(problem.kind)) return
    const key = `${problem.kind}:${problem.operation}:${problem.stopped}`
    const last = this.sent.get(key)
    if (last !== undefined && this.now() - last < REPORT_AGAIN_AFTER) return
    this.sent.set(key, this.now())
    this.send({
      message: problem.stopped ? `YouTube downloads stopped: ${problem.kind}` : `YouTube: ${problem.operation.toLowerCase()} failed (${problem.kind})`,
      level: problem.kind === 'limited' ? 'warning' : 'error',
      fingerprint: ['youtube', problem.kind, problem.operation, problem.stopped ? 'stopped' : 'failed'],
      tags: { feature: YOUTUBE, 'youtube.problem': problem.kind, 'youtube.stopped': String(problem.stopped), 'yt-dlp': problem.downloader ?? 'none' },
      details: anonymousOutput(problem.output, problem.names),
    })
  }
}
