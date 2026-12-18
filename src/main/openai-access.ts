import { OpenAIProvider, setDefaultModelProvider, type Model, type ModelProvider } from '@openai/agents'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import type { LanguageModel } from 'ai'
import { classifyOpenAIError } from '../shared/openai-failure'
import { modelProvider, type ChatModel, type ModelProviderName } from '../shared/models'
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
interface OpenAICredentials { source: AccessSource; apiKey: string; baseURL?: string }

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

const openAIProvider = ({ apiKey, baseURL }: OpenAICredentials) => new OpenAIProvider(baseURL ? { apiKey, baseURL } : { apiKey })

/**
 * The one place the app gets access to a model. Every model call goes through run() (the OpenAI
 * Agents SDK) or runWith() (the AI SDK), and every failed one through failed(), so the services
 * never read a key or decide what an error means. For OpenAI, a saved key pays for answers;
 * without one, free Rolla credit does, through the Rolla server. Claude models need the user's
 * own Anthropic key. It has no Electron imports.
 */
export class OpenAIAccess {
  constructor(
    private key: () => string | null,
    private onFailure: (error: unknown, provider: ModelProviderName) => void = () => undefined,
    private credit: CreditSource | null = null,
    private anthropicKey: () => string | null = () => null,
  ) {}

  private async openaiCredentials(restart = false): Promise<OpenAICredentials> {
    const key = this.key()
    if (key) return { source: { kind: 'own-key' }, apiKey: key }
    if (this.credit?.enabled()) {
      const session = restart ? await this.credit.restart() : await this.credit.session()
      return { source: { kind: 'credit' }, apiKey: session.token, baseURL: session.baseURL }
    }
    throw new Error('Add your OpenAI API key first: click API key in the top bar.')
  }

  /** Points the Agents SDK at the user's key, or at the Rolla server. Throws when neither can be used. */
  async use(): Promise<AccessSource> {
    const credentials = await this.openaiCredentials()
    provider.current = openAIProvider(credentials)
    return credentials.source
  }

  /** Throws, before any request, when `model` cannot be used with what the user has set up. */
  async ready(model: ChatModel): Promise<void> {
    if (modelProvider(model) === 'anthropic') this.anthropicCredentials()
    else await this.use()
  }

  private anthropicCredentials(): string {
    const key = this.anthropicKey()
    if (!key) throw new Error('Add your Anthropic API key first to use Claude models.')
    return key
  }

  private retrying<T>(operation: () => Promise<T>, onStatus: ((status: string) => void) | undefined, name: string): Promise<T> {
    return runWithOpenAIRetry(operation, onStatus && ((attempt, delayMs) => {
      const seconds = Math.ceil(delayMs / 1000)
      onStatus(`${name} did not answer. Trying again (${attempt} of 4) in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}…`)
    }))
  }

  /**
   * Runs one model call through the Agents SDK, trying again after failures that can pass on their
   * own (a lost connection, a rate limit, a server error). onStatus is told about each wait. A
   * Rolla session the server no longer accepts is replaced once, and the call sent again.
   */
  async run<T>(operation: () => Promise<T>, onStatus?: (status: string) => void): Promise<T> {
    const source = await this.use()
    const attempt = () => this.retrying(operation, onStatus, 'OpenAI')
    try {
      return await attempt()
    } catch (error) {
      if (source.kind !== 'credit' || !this.credit || classifyOpenAIError(error).kind !== 'key-rejected') throw error
      provider.current = openAIProvider(await this.openaiCredentials(true))
      return await attempt()
    } finally {
      if (source.kind === 'credit') this.credit?.noteRequest()
    }
  }

  /**
   * The AI SDK counterpart of run(): hands `operation` a model object for `model`, from OpenAI or
   * Anthropic, with the same retries and the same Rolla session replacement. The operation must
   * set maxRetries: 0 on its AI SDK calls, so that the waits here are the only ones.
   */
  async runWith<T>(model: ChatModel, operation: (languageModel: LanguageModel) => Promise<T>, onStatus?: (status: string) => void): Promise<T> {
    if (modelProvider(model) === 'anthropic') {
      const anthropic = createAnthropic({ apiKey: this.anthropicCredentials() })
      return await this.retrying(() => operation(anthropic(model)), onStatus, 'Claude')
    }
    const openaiModel = ({ apiKey, baseURL }: OpenAICredentials) => createOpenAI(baseURL ? { apiKey, baseURL } : { apiKey }).responses(model)
    const credentials = await this.openaiCredentials()
    const attempt = (languageModel: LanguageModel) => this.retrying(() => operation(languageModel), onStatus, 'OpenAI')
    try {
      return await attempt(openaiModel(credentials))
    } catch (error) {
      if (credentials.source.kind !== 'credit' || !this.credit || classifyOpenAIError(error).kind !== 'key-rejected') throw error
      return await attempt(openaiModel(await this.openaiCredentials(true)))
    } finally {
      if (credentials.source.kind === 'credit') this.credit?.noteRequest()
    }
  }

  /**
   * Call with the error of a request that failed for good, and the model it was sent to. Reports
   * it, so the status of the key or credit that paid for it can follow, and returns what to tell
   * the user.
   */
  failed(error: unknown, model?: ChatModel): string {
    const provider = model ? modelProvider(model) : 'openai'
    this.onFailure(error, provider)
    return classifyOpenAIError(error, Date.now(), provider).message
  }
}
