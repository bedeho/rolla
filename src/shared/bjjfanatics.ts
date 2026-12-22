// Types shared by the BJJ Fanatics integration in the main process and its panel in the app.
//
// Everything crosses IPC as plain data: errors are returned as a `FanaticsFailure` value rather
// than thrown, because Electron drops everything but the message from an error thrown across IPC.

/** What went wrong, which decides what the panel tells the user and offers next. */
export type FanaticsFailureKind =
  /** Not signed in, or the sign-in expired: offer to sign in. */
  | 'signed-out'
  /** The computer could not reach BJJ Fanatics: check the connection and try again. */
  | 'offline'
  /** BJJ Fanatics answered in a way Rolla does not understand, or is down: our integration needs fixing. */
  | 'integration'
  /** The instructional is not in this account's library. */
  | 'not-owned'
  /** The text pasted is not a link to a BJJ Fanatics instructional. */
  | 'bad-link'
  /** The instructional is in the library but uses a video host Rolla cannot download from yet. */
  | 'unsupported'
  /** Downloading or joining the videos failed on this computer (disk full, ffmpeg missing, …). */
  | 'download'

export interface FanaticsFailure {
  kind: FanaticsFailureKind
  /** One or two sentences for the user. */
  message: string
  /** Diagnostic text for a bug report: never holds the sign-in token or the account's email. */
  report: string
}

export type FanaticsResult<T> = { ok: true; value: T } | { ok: false; error: FanaticsFailure }

/** How sure Rolla is that an instructional already in the library is this product. */
export type FanaticsMatchKind =
  /** Imported from (or linked to) this product before: certain. */
  | 'linked'
  /** Title, instructor and volume numbers agree (and the length, when known). */
  | 'likely'
  /** Similar title: worth a question before downloading gigabytes. */
  | 'possible'

export interface FanaticsMatch {
  kind: FanaticsMatchKind
  instructionalId: string
  title: string
  /** Why Rolla thinks so, for the user: "Same title and instructor". */
  reason: string
}

export interface FanaticsDownload {
  productId: string
  title: string
  status: 'downloading' | 'failed' | 'cancelled' | 'completed'
  /** 0–1. */
  progress: number
  /** What is happening now: "Downloading volume 2 of 4". */
  step: string
  error: FanaticsFailure | null
}

export interface FanaticsProduct {
  id: string
  /** The store title, usually "Title by Instructor". */
  title: string
  imageUrl: string | null
  /** The best match in the local library, if any. */
  match: FanaticsMatch | null
  download: FanaticsDownload | null
}

export interface FanaticsLibrary {
  products: FanaticsProduct[]
  /** When the list was fetched from BJJ Fanatics (ISO time). */
  fetchedAt: string
}

/** The answer to "add this product": either it started, or Rolla wants a decision first. */
export type FanaticsImportStart =
  | { state: 'started'; download: FanaticsDownload }
  | { state: 'already-linked'; match: FanaticsMatch }
  | { state: 'confirm'; matches: FanaticsMatch[]; volumes: number; durationMs: number }

export interface FanaticsApi {
  /** Opens the BJJ Fanatics sign-in window; resolves when signed in, or with an error if closed. */
  signIn(): Promise<FanaticsResult<{ signedIn: true }>>
  signOut(): Promise<void>
  /** The account's purchases, or 'signed-out'. `sync` asks BJJ Fanatics to pick up recent purchases first. */
  library(sync?: boolean): Promise<FanaticsResult<FanaticsLibrary>>
  /** The library product a pasted link points to. */
  resolveLink(link: string): Promise<FanaticsResult<{ productId: string }>>
  /** Starts downloading a product, unless it may already be in the library and `force` is unset. */
  startImport(productId: string, force?: boolean): Promise<FanaticsResult<FanaticsImportStart>>
  /** Records that a product is an instructional already in the library, without downloading it. */
  link(productId: string, instructionalId: string): Promise<FanaticsResult<FanaticsMatch>>
  /** Stops a download, or forgets one that failed. */
  cancel(productId: string): Promise<void>
  /** The downloads that are running or failed. */
  downloads(): Promise<FanaticsDownload[]>
  /** Opens a pre-filled bug report on GitHub in the browser. */
  reportBug(report: string): Promise<void>
  onDownload(listener: (download: FanaticsDownload) => void): () => void
}
