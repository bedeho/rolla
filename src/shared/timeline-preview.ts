// Pictures along a video's timeline, so a moment can be seen before going to it.
//
// The computer keeps a picture of every video for each PREVIEW_STEP_MS, PREVIEW_PER_SHEET to a JPEG
// (src/main/preview-sheets.ts). Rolla's window and the phones both show them with what is here: which
// picture a moment has, and a store that fetches the sheets. Until a video has its sheets, the frames
// taken when it was added stand in: one every ROUGH_STEP_MS, for its first half hour.

export const PREVIEW_STEP_MS = 5_000
export const PREVIEW_COLUMNS = 5
export const PREVIEW_ROWS = 5
export const PREVIEW_PER_SHEET = PREVIEW_COLUMNS * PREVIEW_ROWS
export const PREVIEW_SHEET_MS = PREVIEW_STEP_MS * PREVIEW_PER_SHEET
/** The longest side of one picture, in pixels. */
export const PREVIEW_SIDE = 240
/** How far apart the frames taken when a video is added are (src/main/processor-worker.ts). */
export const ROUGH_STEP_MS = 45_000

/** One of a video's sheets, or the frame taken at a moment when it was added. */
export type PreviewRequest = { sheet: number } | { atMs: number }

/** How many sheets a video this long has. */
export const previewSheets = (durationMs: number | null | undefined): number =>
  durationMs && durationMs > 0 ? Math.ceil(durationMs / PREVIEW_SHEET_MS) : 0

/** The sheet a moment's picture is on, and where on it. */
export function previewPlace(atMs: number): { sheet: number; column: number; row: number } {
  const index = Math.max(0, Math.floor(atMs / PREVIEW_STEP_MS))
  const onSheet = index % PREVIEW_PER_SHEET
  return { sheet: Math.floor(index / PREVIEW_PER_SHEET), column: onSheet % PREVIEW_COLUMNS, row: Math.floor(onSheet / PREVIEW_COLUMNS) }
}

/** Reads a request that came from a page or a phone. Null when it isn't one. */
export function readPreviewRequest(value: { sheet?: unknown; atMs?: unknown }): PreviewRequest | null {
  const whole = (number: unknown): number is number => Number.isSafeInteger(number) && (number as number) >= 0
  if (whole(value.sheet)) return { sheet: value.sheet }
  return whole(value.atMs) ? { atMs: value.atMs } : null
}

/** A loaded image: a sheet, or a single frame. */
export interface PreviewImage { url: string; width: number; height: number }

/** What to draw for a moment: a part of an image, as the CSS of a box with that background. */
export interface PreviewPicture { url: string; ratio: number; size: string; position: string }

const share = (index: number, count: number) => (count > 1 ? (index / (count - 1)) * 100 : 0)

function pictureOn(image: PreviewImage, columns = 1, rows = 1, column = 0, row = 0): PreviewPicture {
  return {
    url: image.url,
    ratio: image.width / columns / (image.height / rows),
    size: `${columns * 100}% ${rows * 100}%`,
    position: `${share(column, columns)}% ${share(row, rows)}%`,
  }
}

export interface PreviewStoreOptions {
  durationMs: number
  /** Fetches an image. Null when there is none now; it is asked for again later. */
  load(request: PreviewRequest): Promise<PreviewImage | null>
  /** An image came, or turned out not to be there: what `at` returns may have changed. */
  onChange(): void
  /** Called with every image when the store is closed. */
  release?(image: PreviewImage): void
  now?(): number
}

/** A sheet that isn't there may be being made: ask again after this. */
export const PREVIEW_RETRY_MS = 4_000
/** At most this many at once, so the picture under the pointer never waits behind many others. */
const AT_ONCE = 2
/** Sheets fetched on either side of the one in use. */
const NEIGHBOURS = 2

type Entry = { image: PreviewImage } | 'loading' | { missingAt: number }

/** The pictures of one video, fetched as they are looked at: the moment pointed at first, then its neighbours. */
export class PreviewStore {
  private readonly entries = new Map<string, Entry>()
  private loading = 0
  private lookingAt: number | null = null
  private closed = false

  constructor(private readonly options: PreviewStoreOptions) {}

  /** The picture for a moment, "loading" while it is on its way, or null when there is none. */
  at(atMs: number): PreviewPicture | 'loading' | null {
    const moment = Math.max(0, Math.min(atMs, this.options.durationMs - 1))
    this.lookingAt = moment
    this.fetchNext()
    const { sheet, column, row } = previewPlace(moment)
    const whole = this.entries.get(keyOf({ sheet }))
    if (whole && whole !== 'loading' && 'image' in whole) return pictureOn(whole.image, PREVIEW_COLUMNS, PREVIEW_ROWS, column, row)
    const rough = this.entries.get(keyOf(roughOf(moment)))
    if (rough && rough !== 'loading' && 'image' in rough) return pictureOn(rough.image)
    return whole === 'loading' || rough === 'loading' ? 'loading' : null
  }

  close(): void {
    this.closed = true
    for (const entry of this.entries.values()) if (entry !== 'loading' && 'image' in entry) this.options.release?.(entry.image)
    this.entries.clear()
  }

  private now(): number { return (this.options.now ?? Date.now)() }

  /** Whether to ask for this now: never asked for, or not there a while ago. */
  private due(request: PreviewRequest): boolean {
    const entry = this.entries.get(keyOf(request))
    return !entry || (entry !== 'loading' && 'missingAt' in entry && this.now() - entry.missingAt >= PREVIEW_RETRY_MS)
  }

  private next(): PreviewRequest | null {
    if (this.lookingAt === null) return null
    const { sheet } = previewPlace(this.lookingAt)
    if (this.due({ sheet })) return { sheet }
    const here = this.entries.get(keyOf({ sheet }))
    // No sheet yet: the frame taken when the video was added, which doesn't change once asked for.
    if (here && here !== 'loading' && 'missingAt' in here) {
      const rough = roughOf(this.lookingAt)
      return this.entries.has(keyOf(rough)) ? null : rough
    }
    if (here === 'loading') return null
    const last = previewSheets(this.options.durationMs) - 1
    for (let away = 1; away <= NEIGHBOURS; away++) {
      for (const near of [sheet + away, sheet - away]) if (near >= 0 && near <= last && this.due({ sheet: near })) return { sheet: near }
    }
    return null
  }

  private fetchNext(): void {
    while (!this.closed && this.loading < AT_ONCE) {
      const request = this.next()
      if (!request) return
      const key = keyOf(request)
      this.entries.set(key, 'loading')
      this.loading++
      void this.options.load(request).catch(() => null).then(image => {
        this.loading--
        if (this.closed) { if (image) this.options.release?.(image); return }
        this.entries.set(key, image ? { image } : { missingAt: this.now() })
        this.options.onChange()
        this.fetchNext()
      })
    }
  }
}

const keyOf = (request: PreviewRequest): string => ('sheet' in request ? `sheet ${request.sheet}` : `at ${request.atMs}`)
const roughOf = (atMs: number): { atMs: number } => ({ atMs: Math.floor(atMs / ROUGH_STEP_MS) * ROUGH_STEP_MS })
