// Chapters Rolla makes without being asked each time, for instructionals added with the box ticked:
// what may pay for them, how much of the free credit they may use, and how the box says so. They are
// made by the same chapter maker as the button's (src/main/chapter-maker.ts); src/main/auto-chapters.ts
// says when.
import type { ApiAvailability } from './api-key'
import type { CreditAccount } from './credit'

/** The share of the free credit given that all automatic chapters together may use. The rest is for what people ask for. */
export const AUTO_CREDIT_SHARE = 0.1
/** With more instructionals than this on their way at once, each one's chapters wait until it is first opened. */
export const MAX_MADE_ON_ARRIVAL = 3

/** What may pay for chapters nobody pressed a button for. own-key: the box said they cost money on it, and was ticked. */
export type AutoPayer = 'credit' | 'own-key'
/** ready: as soon as each transcript is there. opened: once the instructional has been opened. */
export type AutoStart = 'ready' | 'opened'

/** The box where instructionals are added. */
export interface AutoChapterChoice {
  /** False when nothing would come of it, because the credit set aside for it is used. The box is left out then. */
  offered: boolean
  /** Ticked, as it was left the last time. */
  on: boolean
  /** What would pay now: null before AI is set up, when chapters wait until it is. */
  payer: AutoPayer | null
}

/** The micro-dollars of free credit automatic chapters may still use, having used `spentMicros`. */
export function autoCreditLeft(account: CreditAccount, spentMicros: number): number {
  if (!account.usable || account.low) return 0
  return Math.max(0, Math.floor(account.grantedMicros * AUTO_CREDIT_SHARE) - spentMicros)
}

/** Whether the box is worth showing, and what would pay. `account` is null when nobody is signed in, or the server hasn't answered. */
export function autoChapterChoice(input: { on: boolean; availability: ApiAvailability; account: CreditAccount | null; spentMicros: number }): AutoChapterChoice {
  const { on, availability, account, spentMicros } = input
  if (availability.source === 'own-key') return { offered: true, on, payer: 'own-key' }
  if (!account) return { offered: true, on, payer: null }
  // Credit that is still on its way pays once it is there.
  if (!account.usable && account.freeCreditWait) return { offered: true, on, payer: 'credit' }
  return { offered: autoCreditLeft(account, spentMicros) > 0, on, payer: 'credit' }
}

/** When the chapters of instructionals being added are made: `onTheirWay` others are still being added or transcribed. */
export const autoStart = (adding: number, onTheirWay: number): AutoStart => (adding + onTheirWay > MAX_MADE_ON_ARRIVAL ? 'opened' : 'ready')

/** The line under the box. A price is named only to someone who is billed for it. */
export function autoChapterNote(payer: AutoPayer | null, adding = 1): string {
  const sends = adding > MAX_MADE_ON_ARRIVAL ? 'Sends the transcripts to OpenAI when you first open each one' : 'Sends the transcripts to OpenAI'
  if (payer === 'own-key') return `${sends}. About $0.01 per instructional on your key.`
  if (payer === 'credit') return `${sends}. Uses at most ${AUTO_CREDIT_SHARE * 100}% of your free credit.`
  return `${sends}, once AI is set up.`
}
