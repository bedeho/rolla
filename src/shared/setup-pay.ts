// The step of Get started where answers get paid for (setup-checklist.tsx): by signing up, which gives
// free credit, or with the person's own OpenAI key. Only when neither works is there more to say.
import { PROBLEM_LABELS, type ApiAvailability, type ApiKeyStatus } from './api-key'
import { creditPercent, creditReturn, creditWait, needsSignUp, type CreditStatus } from './credit'

/**
 * What a row's button does. try-again: asks for the credit, or checks the key, once more.
 * add-credit: opens OpenAI's billing page. sign-up: opens the sign-up dialog. The others open the AI
 * access dialog.
 */
export type PayAction = 'try-again' | 'add-credit' | 'sign-up' | 'add-key' | 'replace-key'
/** One way to pay: where it stands in a few words, and the button that moves it on, if anything does. */
export interface PayRow { name: string; state: string; action: PayAction | null }

export type PayStep =
  /** Nobody has signed up, and no key is saved. */
  | { state: 'sign-up' }
  /** Rolla is fetching the free credit. waiting: nothing has answered yet, and it is trying again. */
  | { state: 'getting'; waiting: boolean }
  | { state: 'paid'; by: 'credit' | 'own-key'; detail: string }
  /**
   * credit is left out where there is none to have: this build has no server, or a key is saved.
   * main: the row whose button is the one to press; neither, while the credit is on its way.
   */
  | { state: 'choose'; credit: PayRow | null; key: PayRow; main: 'credit' | 'key' | null }

const CREDIT = 'Free credit', KEY = 'Your OpenAI key'

function creditRow(status: CreditStatus, now: number): PayRow | null {
  const row = (state: string, action: PayAction | null = null): PayRow => ({ name: CREDIT, state, action })
  switch (status.state) {
    case 'off': case 'starting': case 'signed-out': case 'needs-handle': return null
    // The server's own sentence is in the credit meter, at the top of the same page.
    case 'unreachable': return row(status.refused ? 'Not available right now' : 'No connection', 'try-again')
    case 'ready': {
      const wait = creditWait(status.account)
      if (wait) return row(`Arrives ${creditReturn(wait.at, now).short}`)
      return row(status.account.grantedMicros > 0 ? 'Used up' : 'Already used with this email')
    }
  }
}

function keyRow(status: ApiKeyStatus, availability: ApiAvailability): PayRow {
  if (status.state !== 'checked') return { name: KEY, state: 'OpenAI bills you', action: 'add-key' }
  const problem = status.check.problem ?? 'error'
  const action = availability.fix === 'add-credit' ? 'add-credit' : availability.fix === 'check-again' ? 'try-again' : 'replace-key'
  // "Working" is for a key that lacks some models; here it lacks them all.
  return { name: KEY, state: problem === 'models' ? 'Can’t use the models Rolla needs' : PROBLEM_LABELS[problem], action }
}

export function payStep(availability: ApiAvailability, key: ApiKeyStatus, credit: CreditStatus, now = Date.now()): PayStep {
  if (availability.source === 'credit') {
    if (needsSignUp(credit)) return { state: 'sign-up' }
    if (credit.state === 'starting') return { state: 'getting', waiting: false }
    if (credit.state === 'unreachable' && credit.retrying) return { state: 'getting', waiting: true }
    if (availability.usable && credit.state === 'ready') return { state: 'paid', by: 'credit', detail: `@${credit.account.handle} · ${creditPercent(credit.account)}% left` }
  }
  if (availability.usable) return { state: 'paid', by: 'own-key', detail: 'Saved and working' }
  const row = availability.source === 'own-key' ? null : creditRow(credit, now)
  const main = row?.action ? 'credit' : availability.fix === 'wait-for-credit' ? null : 'key'
  return { state: 'choose', credit: row, key: keyRow(key, availability), main }
}
