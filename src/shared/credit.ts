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
  | { state: 'ready'; account: CreditAccount; checkedAt: string }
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
}

/** The share of the free credit left, from 0 to 100, rounded down so "1%" never means none. */
export function creditPercent(account: CreditAccount): number {
  if (account.grantedMicros <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((account.remainingMicros / account.grantedMicros) * 100)))
}
