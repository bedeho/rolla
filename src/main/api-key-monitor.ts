import type { ApiKeyCheck, ApiKeyStatus } from '../shared/api-key'
import { suggestsKeyProblem } from '../shared/api-key'
import { checkApiKey } from './openai-check'

type Check = (key: string) => Promise<ApiKeyCheck>

/**
 * Keeps the status of the saved OpenAI key and tells the window when it changes.
 * It checks the key when asked to and after a request fails in a way a bad key or a lost
 * connection would explain. It has no Electron imports.
 */
export class ApiKeyMonitor {
  private status: ApiKeyStatus
  private running: Promise<ApiKeyStatus> | null = null
  private generation = 0

  constructor(private key: () => string | null, private onChange: (status: ApiKeyStatus) => void, private check: Check = key => checkApiKey(key)) {
    this.status = key() ? { state: 'checking' } : { state: 'missing' }
  }

  current(): ApiKeyStatus { return this.status }

  /** Checks the saved key again. Calls made while a check runs share it. */
  refresh(): Promise<ApiKeyStatus> {
    if (this.running) return this.running
    const generation = ++this.generation
    const key = this.key()
    if (!key) { this.set({ state: 'missing' }); return Promise.resolve(this.status) }
    if (this.status.state !== 'checked') this.set({ state: 'checking' })
    this.running = this.check(key)
      .catch((error): ApiKeyCheck => ({ ok: false, problem: 'error', message: `The key check failed: ${error instanceof Error ? error.message : String(error)}.`, missingModels: [] }))
      .then(check => {
        // A key saved while this check ran has its own check; this result is about the old key.
        if (generation === this.generation) this.set({ state: 'checked', check, checkedAt: new Date().toISOString() })
        return this.status
      })
      .finally(() => { if (generation === this.generation) this.running = null })
    return this.running
  }

  /** Records the check of a key that has just been saved. */
  saved(check: ApiKeyCheck): void {
    this.generation++; this.running = null
    this.set({ state: 'checked', check, checkedAt: new Date().toISOString() })
  }

  /** Records that the saved key was removed. A check still running for it is ignored. */
  removed(): void {
    this.generation++; this.running = null
    this.set({ state: 'missing' })
  }

  /** After a failed OpenAI request: checks the key again if the failure could mean it stopped working. */
  noteFailure(error: unknown): void {
    if (suggestsKeyProblem(error)) void this.refresh()
  }

  private set(status: ApiKeyStatus): void { this.status = status; this.onChange(status) }
}
