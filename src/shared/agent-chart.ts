// The flow chart the chart agent makes (src/main/chart-agent): its shape, how an answer carries it, and
// how its making is told. The agent's own instructions, src/main/chart-agent/prompt.md, say what each
// field means.
import { type ChapterPause, type ChapterPayer, dollarsText } from './chapter-maker'
import type { CreditAccount } from './credit'

export interface ChartClip { video: string; start: number; duration: number }
export interface ChartMoment { video: string; at: number }
export type ChartPlayer = 'you' | 'they'

export interface ChartState {
  id: string; name: string; description: string
  kind: 'initial' | 'middle' | 'terminal'
  you: string; they: string
  /** The agent gives every position a clip and a picture, and every action its clips. In a chart someone made their own they can be missing. */
  introduced?: ChartClip
  picture?: ChartMoment
  /** Other ways to get here that the coach names without teaching them. */
  entries?: string[]
  outcome?: { winner: ChartPlayer | 'open'; type: 'submission' | 'points' | 'position' }
  places: string[]
}
/** A question whose answer decides what happens: exactly one of the actions leaving it applies at a time. */
export interface ChartJunction { id: string; name: string; decided_by: ChartPlayer | 'both'; picture?: ChartMoment; places: string[] }
export interface ChartAction {
  id: string; name: string; actor: ChartPlayer
  from: string; to: string
  condition: { text: string; about: ChartPlayer | 'both' } | null
  shown?: ChartClip; preview?: ChartClip
  description?: string
  notes: string[]
}
/** Positions drawn together, to look at. It says nothing about the moves. */
export interface ChartGroup { id: string; name: string; members: string[] }
export interface AgentChart {
  title: string; summary: string
  players: { you: string; they: string; note?: string }
  states: ChartState[]; junctions: ChartJunction[]; actions: ChartAction[]; groups: ChartGroup[]
  left_out: Array<{ what: string; why: string; where: ChartClip }>
  doubts: Array<{ about: string; text: string }>
}

/** Where someone put the boxes of their own chart, by their top left corners, and the arrows between them ("a-1:in", "a-1:out"). */
export interface ChartDrawing { direction: 'DOWN' | 'RIGHT'; boxes: Record<string, [x: number, y: number]>; lines: Record<string, Array<[x: number, y: number]>> }

/** A chart as it is kept and shown: with the videos its short names (v1, v2) stand for. Without a drawing it is laid out when it is shown. */
export interface ShownChart { version: 1; chart: AgentChart; videos: Record<string, { id: string; title: string }>; drawing?: ChartDrawing }

/**
 * The language of the code block that holds an instructional's id where an answer shows its flow chart
 * (src/renderer/src/instructional-chart.tsx). The chart itself is kept in the instructional's list.
 */
export const CHART_PLACE_FENCE = 'instructional-chart'
export const chartPlace = (instructionalId: string): string => `\`\`\`${CHART_PLACE_FENCE}\n${instructionalId}\n\`\`\``

const PLACE = /```instructional-chart\n([^\n]*)\n```/g

/** The instructionals whose charts an answer shows. */
export const chartPlacesIn = (text: string): string[] => [...text.matchAll(PLACE)].map(([, id]) => id)

/** The text with each such place told in words: for what the analyst remembers of an answer. */
export const withChartsTold = (text: string, titleOf: (instructionalId: string) => string): string =>
  text.replace(PLACE, (_, id: string) => `[here the reader saw the flow chart of “${titleOf(id)}”, or the button that makes it]`)

/** The language of the code block that carried a whole chart, before there was a list to keep it in. */
export const CHART_FENCE = 'rolla-chart'
const BLOCK = /```rolla-chart[^\S\n]*\n([\s\S]*?)\n?```/g

/** On one line and without a back-tick, so that nothing in it can end the block. */
export const chartBlock = (shown: ShownChart): string => `\`\`\`${CHART_FENCE}\n${JSON.stringify(shown).replaceAll('`', '\\u0060')}\n\`\`\``

/** The chart in a block's text; null when it is not whole, or from a newer Rolla. */
export function readChart(source: string): ShownChart | null {
  try {
    const shown = JSON.parse(source) as ShownChart
    const { chart, videos } = shown
    return shown.version === 1 && videos && Array.isArray(chart?.states) && Array.isArray(chart.junctions) && Array.isArray(chart.actions) && Array.isArray(chart.groups) ? shown : null
  } catch { return null }
}

/** The charts in an answer's text that can be shown. */
export const chartsIn = (text: string): ShownChart[] => [...text.matchAll(BLOCK)].flatMap(([, source]) => readChart(source) ?? [])

/** The same for two copies of one chart. A chart made again is another chart, even under the same name. */
export function chartKey(chart: AgentChart): string {
  let hash = 0
  for (const letter of JSON.stringify([chart.title, chart.states, chart.actions])) hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) | 0
  return (hash >>> 0).toString(36)
}

/** A chart in an instructional's Flowcharts tab. */
export interface KeptChart { id: string; instructionalId: string; createdAt: string; shown: ShownChart }

/** The text without its charts, each told in a line. */
export const withoutCharts = (text: string): string => text.replace(BLOCK, (_, source: string) => {
  const shown = readChart(source)
  return shown ? `[flow chart shown: ${shown.chart.title}. Positions: ${shown.chart.states.map(state => state.name).join('; ')}]` : '[flow chart shown]'
})

// ---------- What it costs ----------

/** Six charts by Sol at medium effort in December 2026 took $0.54 to $0.79 for 2.3 to 3 hours of video. */
const BASE_MICROS = 50_000
const MICROS_PER_HOUR = 260_000
const MINUTES = { base: 2, perHour: 2 }

export const chartCostMicros = (durationMs: number): number => Math.round(BASE_MICROS + (durationMs / 3_600_000) * MICROS_PER_HOUR)
export const chartMinutes = (durationMs: number): number => Math.max(3, Math.round(MINUTES.base + (durationMs / 3_600_000) * MINUTES.perHour))

// ---------- How far it is ----------

/** What the agent is doing. Reading comes first, and checking may send it back to drawing. */
export type ChartStep = 'reading' | 'looking' | 'noting' | 'drawing' | 'checking'
export type ChartPause = ChapterPause | 'videos'

export interface ChartMaking {
  instructionalId: string
  /** idle: nothing started. waiting: something that passes by itself, such as no internet. */
  state: 'idle' | 'working' | 'waiting' | 'paused' | 'failed'
  step: ChartStep | null
  pause: ChartPause | null
  message: string | null
  /** When a waiting one is tried again, in milliseconds since 1970. */
  retryAt: number | null
  /** The estimated price of all of it, and what of that is left to pay, in micro-dollars. */
  costMicros: number
  leftMicros: number
  minutes: number
  /** Why no chart can be started now; null when one can. */
  notReady: string | null
  /** Said once, when it has just been finished. */
  made?: boolean
}

export const STEP_TEXT: Record<ChartStep, string> = {
  reading: 'Reading the transcripts', looking: 'Looking at the videos', noting: 'Taking notes', drawing: 'Writing the chart', checking: 'Checking the chart',
}
/** 0–1: where each step begins. The model does not say how far it is within one. */
export const STEP_PROGRESS: Record<ChartStep, number> = { reading: 0.05, looking: 0.2, noting: 0.45, drawing: 0.65, checking: 0.9 }

export function chartTitle({ state, step }: ChartMaking): string {
  switch (state) {
    case 'working': return `Making the flow chart${step ? ` · ${STEP_TEXT[step].toLowerCase()}` : ''}`
    case 'waiting': return 'Making the flow chart · waiting'
    case 'paused': return 'Flow chart paused'
    case 'failed': return 'The flow chart couldn’t be made'
    case 'idle': return 'Make the flow chart'
  }
}

export const CHART_PAUSE_TEXT: Record<ChartPause, string> = {
  credit: 'Your free credit is used up. What is done so far is kept.',
  'own-credit': 'Your OpenAI account has no credit left. Rolla continues once you have added some.',
  access: 'Rolla starts as soon as AI is set up.',
  'own-key': 'This started on free credit. Your own OpenAI key would pay for the rest.',
  refused: 'Free credit can’t pay for flow charts in this version of Rolla yet. Update Rolla, or use your own OpenAI key.',
  videos: 'The agent looks at the videos, and they are not all on this computer.',
}
export const CHART_PAUSE_ACTION: Record<ChartPause, string> = {
  credit: 'Choose how to continue', 'own-credit': 'Check again', access: 'Set up AI', 'own-key': 'Continue on your key', refused: 'Try again', videos: 'Try again',
}
/** Pauses that the AI access dialog ends. */
export const chartNeedsAccess = ({ pause }: ChartMaking): boolean => pause === 'credit' || pause === 'access'

/** What free credit has left and what a chart takes of it, in whole percent of the credit given. */
export function creditShare(costMicros: number, account: CreditAccount): { needs: number; left: number } {
  const percent = (micros: number) => Math.round(Math.max(0, micros) / Math.max(1, account.grantedMicros) * 100)
  return { needs: percent(costMicros), left: percent(account.remainingMicros) }
}

/** What one costs whoever is billed, in a few words. Null when nobody is yet. */
export function chartPrice({ costMicros }: Pick<ChartMaking, 'costMicros'>, payer: ChapterPayer): string | null {
  return payer?.kind === 'own-key' ? dollarsText(costMicros) : payer?.kind === 'credit' ? `about ${creditShare(costMicros, payer.account).needs}% of your credit` : null
}

/** What making one sends, under its button. */
export const CHART_SENDS = 'Sends OpenAI the transcripts, and images if needed.'

/** The line under the button: the price for whoever is billed, and how long it takes. */
export function chartOfferText({ costMicros, minutes }: Pick<ChartMaking, 'costMicros' | 'minutes'>, payer: ChapterPayer): string {
  const price = payer?.kind === 'own-key' ? `${dollarsText(costMicros)} on your OpenAI key`
    : payer?.kind === 'credit' ? `about ${creditShare(costMicros, payer.account).needs}% of your free credit` : null
  const takes = price ? `${price} · ${minutes} minutes` : `about ${minutes} minutes`
  return `${takes[0].toUpperCase()}${takes.slice(1)}`
}

/** Asked before starting when the credit left may not pay for all of it. Null when there is nothing to ask. */
export function chartQuestion({ costMicros }: Pick<ChartMaking, 'costMicros'>, payer: ChapterPayer): { title: string; message: string } | null {
  if (payer?.kind !== 'credit' || !payer.account.usable || costMicros <= payer.account.remainingMicros) return null
  const { needs, left } = creditShare(costMicros, payer.account)
  return {
    title: 'Your credit may not cover this flow chart',
    message: `It takes about ${needs}% of the credit you were given, and you have ${left}% left. If it runs out, Rolla pauses and keeps what is done, and you can go on with your own OpenAI key.`,
  }
}
