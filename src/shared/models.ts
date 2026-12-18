// Every OpenAI model the app uses is named here and nowhere else.
// To try different models, change the ids below; the API key check (API key → Test key)
// reports any that your OpenAI account cannot use.

export const ANALYSIS_MODELS = [
  { id: 'gpt-5.6-terra', label: 'Terra' },
  { id: 'gpt-5.6-luna', label: 'Luna' }
] as const

export type AnalysisModel = (typeof ANALYSIS_MODELS)[number]['id']

/** Used for chat, diagrams and quizzes unless the user picks another model. */
export const DEFAULT_ANALYSIS_MODEL: AnalysisModel = 'gpt-5.6-terra'
/** The only model free Rolla credit pays for: the cheapest, so the credit covers the most questions. */
export const CREDIT_MODEL: AnalysisModel = 'gpt-5.6-luna'
/** Short session titles. Optional: if it fails, the session is named from the first question. */
export const TITLE_MODEL: AnalysisModel = 'gpt-5.6-luna'
export const QUIZ_MODEL: AnalysisModel = DEFAULT_ANALYSIS_MODEL

export const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number]
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'medium'

export const isAnalysisModel = (value: unknown): value is AnalysisModel => ANALYSIS_MODELS.some(model => model.id === value)
export const isReasoningEffort = (value: unknown): value is ReasoningEffort => (REASONING_EFFORTS as readonly unknown[]).includes(value)

/** Every OpenAI model id the app may call, for the OpenAI API key check. */
export const REQUIRED_MODELS: string[] = [...new Set<string>([...ANALYSIS_MODELS.map(model => model.id), TITLE_MODEL, QUIZ_MODEL])]

// Trial: Claude models for analysis, called with the user's own Anthropic key through the AI SDK.
// They are not offered in the model picker yet, and Rolla credit does not pay for them.
export const CLAUDE_ANALYSIS_MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet' },
  { id: 'claude-opus-5-5', label: 'Claude Opus' }
] as const
export type ClaudeAnalysisModel = (typeof CLAUDE_ANALYSIS_MODELS)[number]['id']
/** Short session titles when answers come from Claude. */
export const CLAUDE_TITLE_MODEL = 'claude-haiku-5-5'

/** Any model analysis can run on. */
export type ChatModel = AnalysisModel | ClaudeAnalysisModel | typeof CLAUDE_TITLE_MODEL
export type ModelProviderName = 'openai' | 'anthropic'
export const modelProvider = (model: string): ModelProviderName => model.startsWith('claude-') ? 'anthropic' : 'openai'
