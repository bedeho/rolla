// Free Rolla credit: what the app knows about it, and how it is shown. A new Mac gets some credit
// from the Rolla server and uses it until it runs out; then the user adds their own OpenAI key.

/**
 * off: this build has no Rolla server, so only an own key works.
 * starting: asking the server for the first time.
 * ready: the server answered with the credit left.
 * unreachable: the server could not be reached.
 * sign-in-required: this Mac's account is linked to an email address, and the Mac is not signed in.
 */
export type CreditStatus =
  | { state: 'off' }
  | { state: 'starting' }
  // arrived: the free credit this account was waiting for has just been given (see creditWait).
  | { state: 'ready'; account: CreditAccount; checkedAt: string; arrived?: boolean }
  | { state: 'unreachable'; message: string }
  | { state: 'sign-in-required'; message: string }

/** The server's view of the account. Amounts are micro-dollars of model cost (1 USD = 1,000,000). */
export interface CreditAccount {
  remainingMicros: number
  /** All the free credit given: the full length of the meter. */
  grantedMicros: number
  /** False when a request would be refused for lack of credit. */
  usable: boolean
  /** True when the app should warn that the credit is running low. */
  low: boolean
  /** The verified email address this Mac is signed in with; null when it is not signed in. */
  email: string | null
  /**
   * Set when this account has had no free credit yet because a daily limit was reached: today's
   * free credit for everyone is given out, or several new computers on this network already got
   * theirs. `at` is when it can be given (ms since the epoch); the app asks again then. Missing
   * from servers older than this field.
   */
  freeCreditWait?: FreeCreditWait | null
}

export interface FreeCreditWait { reason: 'daily-budget' | 'network-limit'; at: number }

/** The wait for an account's free credit, while it has none and is waiting for it. */
export function creditWait(account: CreditAccount): FreeCreditWait | null {
  return !account.usable && account.grantedMicros <= 0 && account.freeCreditWait ? account.freeCreditWait : null
}

/**
 * When the free credit arrives, in words: `short` for the badge ("tomorrow"), `long` for a
 * sentence ("after 14:20 tomorrow"). Rounded up to five minutes, so it is never early.
 */
export function creditReturn(at: number, now = Date.now()): { short: string; long: string } {
  if (at - now < 5 * 60_000) return { short: 'soon', long: 'in a few minutes' }
  const step = 5 * 60_000
  const when = new Date(Math.ceil(at / step) * step)
  const time = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((day(when) - day(new Date(now))) / 86_400_000)
  if (days <= 0) return { short: 'later today', long: `after ${time} today` }
  if (days === 1) return { short: 'tomorrow', long: `after ${time} tomorrow` }
  const weekday = when.toLocaleDateString([], { weekday: 'long' })
  return { short: weekday, long: `after ${time} on ${weekday}` }
}

/** Why the free credit is not here yet, and when it comes, as one or two sentences. */
export function creditWaitText(wait: FreeCreditWait, now = Date.now()): string {
  const why = wait.reason === 'network-limit'
    ? 'Free credit has already gone to several new computers on your network today.'
    : 'Today’s free credit has all been given out.'
  return `${why} Yours arrives by itself ${creditReturn(wait.at, now).long}.`
}

/** The share of the free credit left, from 0 to 100, rounded down so "1%" never means none. */
export function creditPercent(account: CreditAccount): number {
  if (account.grantedMicros <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((account.remainingMicros / account.grantedMicros) * 100)))
}
