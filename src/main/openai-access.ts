import { OpenAIProvider, setDefaultModelProvider, type Model, type ModelProvider } from '@openai/agents'
import { classifyOpenAIError } from '../shared/openai-failure'
import { runWithOpenAIRetry } from './openai-retry'
import type { CreditSession } from './rolla-credit'

/** Free Rolla credit, as OpenAIAccess needs it. RollaCredit is the real one. */
export interface CreditSource {
  enabled(): boolean
  session(): Promise<CreditSession>
  restart(): Promise<CreditSession>
  /** After each request through the server, to update the meter. */
  noteRequest(): void
}

export type AccessSource = { kind: 'own-key' } | { kind: 'credit' }

/**
 * Every model call in the app goes to this provider, which passes it to whichever OpenAI client
 * OpenAIAccess last chose. The SDK keeps the first client it is given for good, so switching
 * between a key and Rolla credit, or replacing a key, needs a provider that can change underneath it.
 */
class SwitchingProvider implements ModelProvider {
  current: ModelProvider = new OpenAIProvider()
  getModel(name?: string): Promise<Model> | Model { return this.current.getModel(name) }
}
const provider = new SwitchingProvider()
// Set when this module loads, before any run: the SDK reads the default provider on its first run.
setDefaultModelProvider(provider)

/**
 * The one place the app gets access to OpenAI. Every model call goes through run(), and every
 * failed one through failed(), so the services never read the key or decide what an error means.
 * A saved key pays for answers; without one, free Rolla credit does, through the Rolla server.
 * It has no Electron imports.
 */
export class OpenAIAccess {
  constructor(private key: () => string | null, private onFailure: (error: unknown) => void = () => undefined, private credit: CreditSource | null = null) {}

  /** Points the Agents SDK at the user's key, or at the Rolla server. Throws when neither can be used. */
  async use(): Promise<AccessSource> {
    const key = this.key()
    if (key) {
      provider.current = new OpenAIProvider({ apiKey: key })
      return { kind: 'own-key' }
    }
    if (this.credit?.enabled()) {
      const session = await this.credit.session()
      provider.current = new OpenAIProvider({ apiKey: session.token, baseURL: session.baseURL })
      return { kind: 'credit' }
    }
    throw new Error('Add your OpenAI API key first: click API key in the top bar.')
  }

  /**
   * Runs one model call, trying again after failures that can pass on their own (a lost connection,
   * a rate limit, a server error). onStatus is told about each wait. A Rolla session the server no
   * longer accepts is replaced once, and the call sent again.
   */
  async run<T>(operation: () => Promise<T>, onStatus?: (status: string) => void): Promise<T> {
    const source = await this.use()
    const attempt = () => runWithOpenAIRetry(operation, onStatus && ((attempt, delayMs) => {
      const seconds = Math.ceil(delayMs / 1000)
      onStatus(`OpenAI did not answer. Trying again (${attempt} of 4) in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}…`)
    }))
    try {
      return await attempt()
    } catch (error) {
      if (source.kind !== 'credit' || !this.credit || classifyOpenAIError(error).kind !== 'key-rejected') throw error
      const session = await this.credit.restart()
      provider.current = new OpenAIProvider({ apiKey: session.token, baseURL: session.baseURL })
      return await attempt()
    } finally {
      if (source.kind === 'credit') this.credit?.noteRequest()
    }
  }

  /**
   * Call with the error of a request that failed for good. Reports it, so the key and credit
   * status can follow, and returns what to tell the user.
   */
  failed(error: unknown): string {
    this.onFailure(error)
    return classifyOpenAIError(error).message
  }
}
