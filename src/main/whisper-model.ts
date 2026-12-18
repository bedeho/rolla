// The packaged app downloads the Whisper model (466 MB) on first launch instead of bundling it,
// which keeps installers and updates small. The download resumes after an interruption, is checked
// against the pinned SHA-256, and only then moved into place, so a half-written model is never used.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { SpeechModelStatus } from '../shared/types'
import { WHISPER_MODEL_FILE } from './whisper'

/** The same model `npm run setup` downloads (scripts/lib/common.mjs; tests/whisper-model.test.ts keeps them equal). */
export const WHISPER_MODEL = {
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
  sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
  bytes: 487601967
}

type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>
interface Options {
  dir: string
  onStatus?: (status: SpeechModelStatus) => void
  fetch?: Fetch
  model?: typeof WHISPER_MODEL
  /** Wait before trying again after a failure; doubles each time, up to an hour. */
  retryMs?: number
}

export class WhisperModelDownload {
  private state: SpeechModelStatus
  private running: Promise<boolean> | null = null
  private retryTimer: NodeJS.Timeout | null = null
  private failures = 0
  private readonly model: typeof WHISPER_MODEL
  readonly path: string

  constructor(private options: Options) {
    this.model = options.model ?? WHISPER_MODEL
    this.path = join(options.dir, WHISPER_MODEL_FILE)
    this.state = this.ready() ? { state: 'ready', received: this.model.bytes, total: this.model.bytes } : { state: 'missing', received: 0, total: this.model.bytes }
  }

  status(): SpeechModelStatus { return this.state }

  /** Whether the model is in place. Its checksum was verified before it was moved there. */
  ready(): boolean { try { return statSync(this.path).size === this.model.bytes } catch { return false } }

  /** Downloads the model unless it is there or already downloading. Resolves true once it is ready. */
  ensure(): Promise<boolean> {
    if (this.ready()) { this.set({ state: 'ready', received: this.model.bytes, total: this.model.bytes }); return Promise.resolve(true) }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    return this.running ??= this.download().finally(() => { this.running = null })
  }

  stop(): void { if (this.retryTimer) clearTimeout(this.retryTimer); this.retryTimer = null }

  private set(state: SpeechModelStatus): void {
    this.state = state
    try { this.options.onStatus?.(state) } catch (error) { console.error('[speech-model] Status listener failed:', error) }
  }

  private async download(): Promise<boolean> {
    const { url, sha256, bytes } = this.model
    const part = `${this.path}.part`
    mkdirSync(this.options.dir, { recursive: true })
    try {
      // Resume a partial download: hash what is already there, then ask for the rest.
      let have = existsSync(part) ? statSync(part).size : 0
      if (have > bytes) { rmSync(part, { force: true }); have = 0 }
      const hash = createHash('sha256')
      if (have) for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer)
      this.set({ state: 'downloading', received: have, total: bytes })
      const response = await (this.options.fetch ?? fetch)(url, have ? { headers: { Range: `bytes=${have}-` } } : undefined)
      if (have && response.status !== 206) {
        // The server sent the whole file: start over.
        await response.body?.cancel().catch(() => undefined)
        rmSync(part, { force: true })
        return this.download()
      }
      if (!response.ok || !response.body) throw new Error(`The download server answered HTTP ${response.status}.`)
      let received = have; let lastReported = 0; let interrupted: unknown = null
      // A dropped connection ends the stream normally, so everything received so far is written to
      // the .part file and the next attempt carries on from there.
      const body = response.body as unknown as AsyncIterable<Uint8Array>
      const counted = async function* (this: WhisperModelDownload) {
        try {
          for await (const chunk of body) {
            received += chunk.length; hash.update(chunk)
            if (received - lastReported >= bytes / 200 || received === bytes) { lastReported = received; this.set({ state: 'downloading', received, total: bytes }) }
            yield chunk
          }
        } catch (error) { interrupted = error }
      }.bind(this)
      await pipeline(counted, createWriteStream(part, { flags: have ? 'a' : 'w' }))
      if (interrupted) throw interrupted
      if (received !== bytes) throw new Error(`The download stopped at ${received} of ${bytes} bytes.`)
      const actual = hash.digest('hex')
      if (actual !== sha256) { rmSync(part, { force: true }); throw new Error('The downloaded model did not match its checksum, so it was discarded.') }
      renameSync(part, this.path)
      this.failures = 0
      this.set({ state: 'ready', received: bytes, total: bytes })
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[speech-model] Download failed: ${message}`)
      const received = existsSync(part) ? statSync(part).size : 0
      this.set({ state: 'failed', received, total: bytes, error: message })
      const wait = Math.min(60 * 60_000, (this.options.retryMs ?? 60_000) * 2 ** this.failures++)
      this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.ensure() }, wait)
      this.retryTimer.unref?.()
      return false
    }
  }
}
