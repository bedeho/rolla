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
/**
 * The OpenAI model the app names in requests on free Rolla credit. The Rolla server runs them on the
 * model and effort in its CREDIT_MODEL setting instead, whatever is named here; keep the two alike.
 */
export const CREDIT_MODEL: AnalysisModel = 'gpt-5.6-luna'
/** Short session titles. Optional: if it fails, the session is named from the first question. */
export const TITLE_MODEL: AnalysisModel = 'gpt-5.6-luna'
export const QUIZ_MODEL: AnalysisModel = DEFAULT_ANALYSIS_MODEL
/** Writes the questions asked while watching: one request per video, read from its transcript, so the small model. */
export const WATCH_QUIZ_MODEL: AnalysisModel = 'gpt-5.6-luna'

/**
 * Reads an instructional into its flow chart: some twenty to forty small requests, so the small
 * model. The method is built for it (src/main/flow-chart-maker.ts), and a dearer one is not needed.
 */
export const FLOW_CHART_MODEL: AnalysisModel = 'gpt-5.6-luna'

/**
 * Makes an instructional's flow chart (src/main/chart-agent), on an own key and on free credit alike.
 * Seven models were compared in December 2026: this one at medium effort had the least wrong, and more
 * effort added cost but nothing else. The credits server names it too, in CREDIT_CHART_MODEL.
 */
export const CHART_AGENT_MODEL = 'gpt-6.2-sol'

/** Finds the chapters of long videos that came without any (src/main/chapter-maker.ts): the cheapest, since a library has many. */
export const CHAPTER_MODEL: AnalysisModel = 'gpt-5.6-luna'

export const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number]
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'medium'
export const FLOW_CHART_EFFORT: ReasoningEffort = 'medium'
export const CHART_AGENT_EFFORT: ReasoningEffort = 'medium'
export const CHAPTER_EFFORT: ReasoningEffort = 'medium'

export const isAnalysisModel = (value: unknown): value is AnalysisModel => ANALYSIS_MODELS.some(model => model.id === value)
export const isReasoningEffort = (value: unknown): value is ReasoningEffort => (REASONING_EFFORTS as readonly unknown[]).includes(value)

/** Every OpenAI model id the app may call, for the OpenAI API key check. */
export const REQUIRED_MODELS: string[] = [...new Set<string>([...ANALYSIS_MODELS.map(model => model.id), TITLE_MODEL, QUIZ_MODEL, WATCH_QUIZ_MODEL, FLOW_CHART_MODEL, CHART_AGENT_MODEL, CHAPTER_MODEL])]
