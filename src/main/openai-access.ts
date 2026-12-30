import { OpenAIProvider, setDefaultModelProvider, type Model, type ModelProvider } from '@openai/agents'
import { createOpenAI } from '@ai-sdk/openai'
import type { LanguageModel } from 'ai'
import { classifyOpenAIError } from '../shared/openai-failure'
import type { AnalysisModel } from '../shared/models'
import { runWithOpenAIRetry } from './openai-retry'
import { streamResponse } from './openai-stream'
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
/** A key and where to send it: OpenAI itself for an own key, the Rolla server for credit. */
interface Credentials { source: AccessSource; apiKey: string; baseURL?: string }

/** What the app says when the Rolla server cannot be reached, instead of blaming OpenAI, which it never got to. */
export const SERVER_UNREACHABLE = 'Rolla could not reach its server for free credit. Check your internet connection, or add your own API key.'

/** With credit, a request that never got an answer never reached the Rolla server: say that, not that OpenAI is down. */
function throwIfServerUnreachable(error: unknown): void {
  if (classifyOpenAIError(error).kind === 'unreachable') throw new Error(SERVER_UNREACHABLE, { cause: error })
}

/** The AI SDK model for `model` with these credentials. Through the Rolla server, the session token goes where the key would. */
function languageModel(model: AnalysisModel, { apiKey, baseURL }: Credentials): LanguageModel {
  return createOpenAI(baseURL ? { apiKey, baseURL } : { apiKey }).responses(model)
}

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

const openAIProvider = ({ apiKey, baseURL }: Credentials) => new OpenAIProvider(baseURL ? { apiKey, baseURL } : { apiKey })

/**
 * The one place the app gets access to a model. Every model call goes through run() (the OpenAI
 * Agents SDK) or runWith() (the AI SDK), and every failed one through failed(), so the services
 * never read a key or decide what an error means. The user's own OpenAI key pays for answers and
 * goes straight to OpenAI; without one, free Rolla credit pays, through the Rolla server. With no
 * server, or the server down, an own key keeps working. It has no Electron imports.
 */
export class OpenAIAccess {
  constructor(
    private key: () => string | null,
    private onFailure: (error: unknown) => void = () => undefined,
    private credit: CreditSource | null = null,
  ) {}

  /** The user's own key, else a Rolla credit session. An own key is used even when credit could pay. */
  private async credentials(restart = false): Promise<Credentials> {
    const key = this.key()
    if (key) return { source: { kind: 'own-key' }, apiKey: key }
    if (this.credit?.enabled()) {
      let session: CreditSession
      try { session = restart ? await this.credit.restart() : await this.credit.session() }
      catch (error) {
        // A refusal from the server, such as no credit for this Mac, says what is wrong; a lost connection does not.
        if (typeof (error as { status?: unknown } | null)?.status === 'number') throw error
        throw new Error(SERVER_UNREACHABLE, { cause: error })
      }
      return { source: { kind: 'credit' }, apiKey: session.token, baseURL: session.baseURL }
    }
    throw new Error('Set up AI access first: click Finish setup in the top bar.')
  }

  /** Points the Agents SDK at the user's key, or at the Rolla server. Throws when neither can be used. */
  async use(): Promise<AccessSource> {
    const credentials = await this.credentials()
    provider.current = openAIProvider(credentials)
    return credentials.source
  }

  /** Throws, before any request, when nothing the user has set up can pay for one. */
  async ready(): Promise<void> {
    await this.use()
  }

  private retrying<T>(operation: () => Promise<T>, onStatus: ((status: string) => void) | undefined): Promise<T> {
    return runWithOpenAIRetry(operation, onStatus && ((attempt, delayMs) => {
      const seconds = Math.ceil(delayMs / 1000)
      onStatus(`OpenAI did not answer. Trying again (${attempt} of 4) in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}…`)
    }))
  }

  /**
   * Runs one model call through the Agents SDK, trying again after failures that can pass on their
   * own (a lost connection, a rate limit, a server error). onStatus is told about each wait. A
   * Rolla session the server no longer accepts is replaced once, and the call sent again.
   */
  async run<T>(operation: () => Promise<T>, onStatus?: (status: string) => void): Promise<T> {
    const source = await this.use()
    const attempt = () => this.retrying(operation, onStatus)
    try {
      return await attempt()
    } catch (error) {
      if (source.kind === 'credit') throwIfServerUnreachable(error)
      if (source.kind !== 'credit' || !this.credit || classifyOpenAIError(error).kind !== 'key-rejected') throw error
      provider.current = openAIProvider(await this.credentials(true))
      return await attempt()
    } finally {
      if (source.kind === 'credit') this.credit?.noteRequest()
    }
  }

  /**
   * The AI SDK counterpart of run(): hands `operation` a model object for `model`, with the same
   * retries and the same Rolla session replacement. The operation must set maxRetries: 0 on its
   * AI SDK calls, so that the waits here are the only ones.
   */
  runWith<T>(model: AnalysisModel, operation: (languageModel: LanguageModel) => Promise<T>, onStatus?: (status: string) => void): Promise<T> {
    return this.paying(current => operation(languageModel(model, current)), onStatus)
  }

  /**
   * One request to the Responses API exactly as written, for the chart agent (chart-agent/agent.ts):
   * it marks what is to be cached and sends the model's own items back untouched, which neither SDK
   * lets through. Returns the finished response.
   */
  request<T>(body: object, signal?: AbortSignal): Promise<T> {
    return this.paying(({ apiKey, baseURL }) => streamResponse<T>(`${baseURL ?? 'https://api.openai.com/v1'}/responses`, apiKey, body, signal))
  }

  private async paying<T>(operation: (credentials: Credentials) => Promise<T>, onStatus?: (status: string) => void): Promise<T> {
    const credentials = await this.credentials()
    const attempt = (current: Credentials) => this.retrying(() => operation(current), onStatus)
    try {
      return await attempt(credentials)
    } catch (error) {
      if (credentials.source.kind === 'credit') throwIfServerUnreachable(error)
      if (credentials.source.kind !== 'credit' || !this.credit || classifyOpenAIError(error).kind !== 'key-rejected') throw error
      return await attempt(await this.credentials(true))
    } finally {
      if (credentials.source.kind === 'credit') this.credit?.noteRequest()
    }
  }

  /**
   * Call with the error of a request that failed for good. Reports it, so the status of the key or
   * credit that paid for it can follow, and returns what to tell the user.
   */
  failed(error: unknown): string {
    this.onFailure(error)
    if (error instanceof Error && error.message === SERVER_UNREACHABLE) return SERVER_UNREACHABLE
    return classifyOpenAIError(error).message
  }
}
