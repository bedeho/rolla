// A small picture from inside a chapter, so what comes next can be seen as well as read
// (src/shared/watch-path.ts). Taken from the video when a player asks, one at a time, and the
// latest kept in memory: nothing is added to the library's folder.
import type { FileState } from './cloud-files'

/** The longest side, in pixels: shown at most about 350 points wide. */
export const STILL_MAX_SIDE = 640
/** For a quiz question about it, where the grips have to be seen. */
export const LARGE_STILL_SIDE = 1280
const KEPT = 40

export interface ChapterStillsOptions {
  video(id: string): { sourcePath: string; durationMs: number | null } | undefined
  fileState(path: string): Promise<FileState>
  extract(path: string, atMs: number, maxSide: number): Promise<Buffer | null>
}

export class ChapterStills {
  /** The latest used last. */
  private readonly kept = new Map<string, Buffer>()
  private readonly making = new Map<string, Promise<Buffer | null>>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: ChapterStillsOptions) {}

  /** The picture at a moment of a video, or null when there is none to be had now. */
  async picture(videoId: string, atMs: number, maxSide = STILL_MAX_SIDE): Promise<Buffer | null> {
    const video = this.options.video(videoId)
    if (!video || !Number.isSafeInteger(atMs) || atMs < 0 || (video.durationMs && atMs >= video.durationMs)) return null
    const key = `${video.sourcePath}\n${atMs}\n${maxSide}`
    const kept = this.kept.get(key)
    if (kept) { this.kept.delete(key); this.kept.set(key, kept); return kept }
    let making = this.making.get(key)
    if (!making) {
      making = this.queue.then(() => this.make(video.sourcePath, atMs, maxSide, key))
      this.queue = making.catch(() => undefined)
      this.making.set(key, making)
      void making.finally(() => this.making.delete(key)).catch(() => undefined)
    }
    return making
  }

  private async make(path: string, atMs: number, maxSide: number, key: string): Promise<Buffer | null> {
    // A file still in the cloud would be downloaded whole for one picture.
    if (await this.options.fileState(path) !== 'local') return null
    const picture = await this.options.extract(path, atMs, maxSide)
    if (!picture) return null
    this.kept.set(key, picture)
    if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!)
    return picture
  }
}
