// The person's Rolla account and its free credit: what the app knows about them, and how they are
// shown. A new account gets some credit from the Rolla server and uses it until it runs out; then the
// person adds their own OpenAI key.

/**
 * off: this build has no Rolla server, so there are no accounts and only an own key works.
 * starting: asking the server for the first time.
 * signed-out: nobody is signed in on this computer.
 * needs-handle: signed in with a new email address, and about to choose a handle. Until then the
 * account has no credit and connects no phone.
 * ready: the server answered with the credit left.
 * unreachable: the server could not be reached, or (refused) answered with an error. The app keeps
 * trying by itself; retrying marks the first few tries, before it counts as failed.
 */
export type CreditStatus =
  | { state: 'off' }
  | { state: 'starting' }
  | { state: 'signed-out' }
  | { state: 'needs-handle'; email: string }
  // arrived: the free credit this account was waiting for has just been given (see creditWait).
  | { state: 'ready'; account: CreditAccount; checkedAt: string; arrived?: boolean }
  | { state: 'unreachable'; message: string; retrying?: true; refused?: true }

/** The server's view of the account. Amounts are micro-dollars of model cost (1 USD = 1,000,000). */
export interface CreditAccount {
  remainingMicros: number
  /** All the free credit given: the full length of the meter. */
  grantedMicros: number
  /** False when a request would be refused for lack of credit. */
  usable: boolean
  /** True when the app should warn that the credit is running low. */
  low: boolean
  /** The verified email address. */
  email: string
  /** The name the person chose, without the @. */
  handle: string
  /**
   * Set when this account has had no free credit yet because a daily limit was reached: today's
   * free credit for everyone is given out, or several new accounts on this network already got
   * theirs. `at` is when it can be given (ms since the epoch); the app asks again then.
   */
  freeCreditWait: FreeCreditWait | null
}

export interface FreeCreditWait { reason: 'daily-budget' | 'network-limit'; at: number }

/** Whether someone still has to sign up, or finish it, for what needs an account. */
export function needsSignUp(status: CreditStatus): status is Extract<CreditStatus, { state: 'signed-out' | 'needs-handle' }> {
  return status.state === 'signed-out' || status.state === 'needs-handle'
}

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
    ? 'Free credit has already gone to several new accounts on your network today.'
    : 'Today’s free credit has all been given out.'
  return `${why} Yours arrives by itself ${creditReturn(wait.at, now).long}.`
}

/** The share of the free credit left, from 0 to 100, rounded down so "1%" never means none. */
export function creditPercent(account: CreditAccount): number {
  if (account.grantedMicros <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((account.remainingMicros / account.grantedMicros) * 100)))
}

/** The free credit as the top bar shows it: a word or a share beside the bar, and the panel behind it. */
export interface CreditSummary {
  /** plain: nothing to say about the amount yet, or nothing wrong. The rest are coloured. */
  tone: 'plain' | 'low' | 'empty' | 'wait'
  /** Beside the bar: "62%", "Used up". Empty while the server is asked for the first time. */
  short: string
  /** At the top of the panel: "62% left". */
  long: string
  /** What it means, in the panel. */
  text: string
  /** Whether asking the server again could put it right. */
  checkAgain?: true
}

/** The statuses with a meter: signed out there is a Sign up button in its place. */
export type MeteredStatus = Extract<CreditStatus, { state: 'starting' | 'unreachable' | 'ready' }>

export function creditSummary(status: MeteredStatus, now = Date.now()): CreditSummary {
  switch (status.state) {
    case 'starting': return { tone: 'plain', short: '', long: '', text: 'Checking how much is left…' }
    case 'unreachable': return { tone: 'low', short: 'Offline', long: 'Offline', text: status.message, checkAgain: true }
  }
  const { account } = status
  const wait = creditWait(account)
  if (wait) {
    const arrives = `Arrives ${creditReturn(wait.at, now).short}`
    return { tone: 'wait', short: arrives, long: arrives, text: creditWaitText(wait, now) }
  }
  if (!account.usable) {
    return account.grantedMicros > 0
      ? { tone: 'empty', short: 'Used up', long: 'Used up', text: 'Everything you made stays yours. Add your own OpenAI key to make more.' }
      : { tone: 'empty', short: 'Not available', long: 'Not available', text: 'This email address has had its free credit. Add your own OpenAI key instead.' }
  }
  const percent = `${creditPercent(account)}%`
  return account.low
    ? { tone: 'low', short: percent, long: `${percent} left`, text: 'Running low. Add your own OpenAI key to keep going when it runs out.' }
    : { tone: 'plain', short: percent, long: `${percent} left`, text: 'Pays for questions, quizzes, flow charts and chapters. It is given once and does not refill.' }
}
