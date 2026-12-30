// Every OpenAI model the app uses is named here and nowhere else.
// To try different models, change the ids below; the API key check (API key → Test key)
// reports any that your OpenAI account cannot use.

/** Best first: an own key that cannot use the model a feature names gets the first of these it can (usableModel). */
export const ANALYSIS_MODELS = ['gpt-6.1-terra', 'gpt-5.6-terra', 'gpt-5.6-luna'] as const

export type AnalysisModel = (typeof ANALYSIS_MODELS)[number]

/**
 * Used for chat, always at DEFAULT_REASONING_EFFORT. Nobody chooses either in the app: that proved too
 * complex. Four models were compared on 40 questions in December 2026: this one got 79 of 80 answers
 * right, the others 47 to 54.
 */
export const DEFAULT_ANALYSIS_MODEL: AnalysisModel = 'gpt-6.1-terra'
/**
 * The OpenAI models the app names in requests on free Rolla credit: one for chat, one for everything
 * else. The Rolla server runs them on the models and efforts in its CREDIT_CHAT_MODEL and CREDIT_MODEL
 * settings instead, whatever is named here; keep the two alike.
 */
export const CREDIT_CHAT_MODEL: AnalysisModel = DEFAULT_ANALYSIS_MODEL
export const CREDIT_MODEL: AnalysisModel = 'gpt-5.6-luna'
/** Short session titles. Optional: if it fails, the session is named from the first question. */
export const TITLE_MODEL: AnalysisModel = 'gpt-5.6-luna'
export const QUIZ_MODEL: AnalysisModel = 'gpt-5.6-terra'
/** Writes the questions asked while watching: one request per video, read from its transcript, so the small model. */
export const WATCH_QUIZ_MODEL: AnalysisModel = 'gpt-5.6-luna'

/**
 * Reads an instructional into its flow chart: some twenty to forty small requests, so the small
 * model. The method is built for it (src/main/flow-chart-maker.ts), and a dearer one is not needed.
 */
export const FLOW_CHART_MODEL: AnalysisModel = 'gpt-5.6-luna'

/** Finds the chapters of long videos that came without any (src/main/chapter-maker.ts): the cheapest, since a library has many. */
export const CHAPTER_MODEL: AnalysisModel = 'gpt-5.6-luna'

export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'medium'
export const FLOW_CHART_EFFORT: ReasoningEffort = 'medium'
export const CHAPTER_EFFORT: ReasoningEffort = 'medium'

/** Every OpenAI model id the app may call, for the OpenAI API key check. */
export const REQUIRED_MODELS: string[] = [...new Set<string>([...ANALYSIS_MODELS, TITLE_MODEL, QUIZ_MODEL, WATCH_QUIZ_MODEL, FLOW_CHART_MODEL, CHAPTER_MODEL])]
