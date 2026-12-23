// Chapters made by AI for long videos that came without any: which videos, what it costs, how far it
// is, and how each of those is said. The making is in src/main/chapter-maker.ts. Rolla's window and
// its Processing tab show the same state.
import type { CreditAccount } from './credit'

/** The source these chapters are saved under, beside "bjjfanatics" and "youtube". */
export const MADE_CHAPTERS = 'ai'
/** A video at least this long is worth chapters. Shorter ones are about one thing: their name says it. */
export const MIN_CHAPTERED_MS = 20 * 60_000
/** Shown before starting once it would take more than this share of the credit left. */
export const LARGE_SHARE = 0.5

/** What one instructional's chapters could still be made for, and the likely price. */
export interface ChapterOffer {
  videos: number
  /** The estimated price of each video in micro-dollars, in the order they are made. */
  costs: number[]
  /** Long videos without chapters that have no transcript yet. */
  untranscribed: number
}

/**
 * Why nothing is being made although videos are left.
 * credit: free credit is used up (or has not arrived). own-credit: the person's OpenAI account has none left.
 * access: there is no way to pay, or the key was rejected. own-key: it was started on free credit, and now
 * the person's own key would pay, which they have not agreed to. refused: the server does not take these requests.
 */
export type ChapterPause = 'credit' | 'own-credit' | 'access' | 'own-key' | 'refused'

export type ChapterVideoStatus = 'waiting' | 'working' | 'done' | 'failed'
export interface ChapterVideo { videoId: string; status: ChapterVideoStatus; detail: string | null }

export interface ChapterMaking {
  instructionalId: string
  /** idle: nothing started. waiting: something that passes by itself, such as no internet. */
  state: 'idle' | 'working' | 'waiting' | 'paused' | 'failed'
  pause: ChapterPause | null
  /** What a paused or waiting one says. */
  message: string | null
  /** When a waiting one is tried again, in milliseconds since 1970. */
  retryAt: number | null
  /** Stop was pressed: the videos being read are finished, since they are already paid for. */
  stopping: boolean
  /** Every video of this run, in order. Empty when idle. */
  videos: ChapterVideo[]
  /** The estimated price of the videos of this run that are left, in micro-dollars. */
  leftMicros: number
  offer: ChapterOffer
}

// ---------- What it costs ----------

/** The small model's price in dollars per million tokens (src/shared/models.ts CHAPTER_MODEL), as published in December 2026. */
const INPUT_USD_PER_MTOK = 0.2
const OUTPUT_USD_PER_MTOK = 1.2
/** A transcript is about one token for every four characters. Line numbers and the instructions add to it. */
const CHARACTERS_PER_TOKEN = 4
const NUMBERING_SHARE = 1.15
const INSTRUCTION_TOKENS = 700
/** The reply, and the thinking before it. Twelve videos measured in December 2026 took 680 on average and 1,700 at most. */
const REPLY_TOKENS = 1200

/** The likely price of one video's chapters in micro-dollars, from the length of its transcript. */
export function chapterCostMicros(transcriptCharacters: number, requests = 1): number {
  const input = (transcriptCharacters / CHARACTERS_PER_TOKEN) * NUMBERING_SHARE + INSTRUCTION_TOKENS * requests
  return Math.ceil(input * INPUT_USD_PER_MTOK + REPLY_TOKENS * requests * OUTPUT_USD_PER_MTOK)
}

const total = (costs: number[]) => costs.reduce((sum, cost) => sum + cost, 0)
const videosText = (count: number) => `${count} long video${count === 1 ? '' : 's'}`
/** "about $0.03", and never "$0.00". */
export const dollarsText = (micros: number) => (micros < 10_000 ? 'less than $0.01' : `about $${(micros / 1_000_000).toFixed(2)}`)

/** How many of the videos the credit left pays for. */
export function videosCovered(costs: number[], account: CreditAccount): number {
  let left = account.remainingMicros
  let count = 0
  for (const cost of costs) { left -= cost; if (left < 0) break; count++ }
  return count
}

/** What pays: free credit with its account, the person's own key, or nothing yet. */
export type ChapterPayer = { kind: 'credit'; account: CreditAccount } | { kind: 'own-key' } | null

/** The line under the button: how much there is to do and what it takes. */
export function offerText(offer: ChapterOffer, payer: ChapterPayer): string {
  const what = videosText(offer.videos)
  if (!payer) return what
  const cost = total(offer.costs)
  if (payer.kind === 'own-key') return `${what} · ${dollarsText(cost)} on your OpenAI key`
  const { account } = payer
  if (!account.usable || account.grantedMicros <= 0) return what
  const percent = Math.max(1, Math.round((cost / account.grantedMicros) * 100))
  return `${what} · about ${percent}% of your free credit`
}

/** Asked before starting when the credit left does not pay for everything, or this takes most of it. Null when there is nothing to ask. */
export function creditQuestion(offer: ChapterOffer, payer: ChapterPayer): { title: string; message: string } | null {
  if (payer?.kind !== 'credit' || !payer.account.usable) return null
  const covered = videosCovered(offer.costs, payer.account)
  if (covered < offer.videos) {
    return {
      title: covered ? `Your credit covers about ${covered} of ${videosText(offer.videos)}` : 'Your credit may not cover a whole video',
      message: 'Rolla starts from the first and pauses when the credit runs out. Chapters that are finished stay yours, and you can continue later.',
    }
  }
  const share = total(offer.costs) / payer.account.remainingMicros
  return share > LARGE_SHARE
    ? { title: `This takes about ${Math.round(share * 100)}% of the credit you have left`, message: 'The same credit pays for questions, quizzes and flow charts. Finished chapters are saved and never cost again.' }
    : null
}

// ---------- How far it is ----------

export const chaptersDone = (making: ChapterMaking) => making.videos.filter(video => video.status === 'done').length
/** Whether a run came to its end by itself with every video done, from its last two states. */
export const justFinished = (before: ChapterMaking | undefined, now: ChapterMaking): boolean =>
  before?.state === 'working' && !before.stopping && now.state === 'idle' && before.videos.every(video => video.status === 'done' || video.status === 'working')
export const chaptersFailed = (making: ChapterMaking) => making.videos.filter(video => video.status === 'failed')

/** The heading of a run: "Generating chapters · 2 of 5". */
export function makingTitle(making: ChapterMaking): string {
  const { state, stopping, videos } = making
  const of = videos.length === 1 ? '' : ` · ${chaptersDone(making)} of ${videos.length} done`
  if (stopping) return 'Finishing the video it has started'
  switch (state) {
    case 'working': return `Generating chapters${videos.length === 1 ? '' : ` · ${Math.min(videos.length, chaptersDone(making) + 1)} of ${videos.length}`}`
    case 'waiting': return `Generating chapters · waiting${of}`
    case 'paused': return `Chapters paused${of}`
    case 'failed': { const failed = chaptersFailed(making).length; return videos.length === 1 ? 'The chapters couldn’t be made' : `${failed} of ${videos.length} videos couldn’t be done` }
    case 'idle': return 'Generate chapters'
  }
}

export const PAUSE_TEXT: Record<ChapterPause, string> = {
  credit: 'Your free credit is used up. Finished chapters are yours to keep.',
  'own-credit': 'Your OpenAI account has no credit left. Rolla continues once you have added some.',
  access: 'Rolla starts as soon as AI is set up.',
  'own-key': 'This started on free credit. Your own OpenAI key would pay for the rest.',
  refused: 'Free credit can’t pay for chapters in this version of Rolla yet. Update Rolla, or use your own OpenAI key.',
}
/** What a run that stands still says: why, and for an own key what the rest would cost. */
export const heldText = (making: ChapterMaking): string | null =>
  making.pause === 'own-key' ? `${making.message ?? PAUSE_TEXT['own-key']} That is ${dollarsText(making.leftMicros)}.` : making.message
/** Pauses that the AI access dialog ends; the others end by trying again. */
export const needsAccess = (making: ChapterMaking): boolean => making.pause === 'credit' || making.pause === 'access'
/** The button of a paused run. */
export const PAUSE_ACTION: Record<ChapterPause, string> = {
  credit: 'Choose how to continue', 'own-credit': 'Check again', access: 'Set up AI', 'own-key': 'Continue on your key', refused: 'Try again',
}
