import type { ApiKeyCheck, ApiKeyStatus } from '../shared/api-key'
import { suggestsKeyProblem } from '../shared/api-key'
import { classifyOpenAIError, type FailureProvider } from '../shared/openai-failure'
import { checkApiKey } from './openai-check'

/** probe: also send a tiny request to a model, the only way to see an account without credit. */
type Check = (key: string, probe: boolean) => Promise<ApiKeyCheck>

/**
 * Keeps the status of a saved key, OpenAI's or Anthropic's, and tells the window when it changes.
 * It checks the key when asked to and after a request fails in a way a bad key or a lost
 * connection would explain. A request that fails for lack of credit is recorded as it is: no
 * check of the key alone can show that. It has no Electron imports.
 */
export class ApiKeyMonitor {
  private status: ApiKeyStatus
  private running: Promise<ApiKeyStatus> | null = null
  private generation = 0

  constructor(private key: () => string | null, private onChange: (status: ApiKeyStatus) => void, private check: Check = (key, probe) => checkApiKey(key, undefined, undefined, { probe }), private provider: FailureProvider = 'openai') {
    this.status = key() ? { state: 'checking' } : { state: 'missing' }
  }

  current(): ApiKeyStatus { return this.status }

  /**
   * Checks the saved key again. Calls made while a check runs share it. With probe, or when the
   * account was last seen without credit, the check also sends a tiny request to a model.
   */
  refresh(options: { probe?: boolean } = {}): Promise<ApiKeyStatus> {
    if (this.running) return this.running
    const generation = ++this.generation
    const key = this.key()
    if (!key) { this.set({ state: 'missing' }); return Promise.resolve(this.status) }
    const probe = options.probe === true || (this.status.state === 'checked' && this.status.check.problem === 'no-credit')
    if (this.status.state !== 'checked') this.set({ state: 'checking' })
    this.running = this.check(key, probe)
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

  /**
   * After a failed request paid for by this key. A failure for lack of credit becomes the status at once; any
   * other that could mean the key or the connection stopped working starts a new check.
   */
  noteFailure(error: unknown): void {
    const failure = classifyOpenAIError(error, Date.now(), this.provider)
    if (failure.kind === 'no-credit' && this.key()) {
      this.generation++; this.running = null
      this.set({ state: 'checked', check: { ok: false, problem: 'no-credit', message: failure.message, missingModels: [] }, checkedAt: new Date().toISOString() })
    } else if (suggestsKeyProblem(error)) void this.refresh()
  }

  private set(status: ApiKeyStatus): void { this.status = status; this.onChange(status) }
}
