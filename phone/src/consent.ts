// What the person allowed on this phone. Each is asked once, before anything is sent, and can be
// changed in Settings. Until it is answered it counts as no.
//
// count: telling the phone server how a connection turned out (src/shared/phone-outcome.ts).
// quiz: having the computer send a video's transcript and chapter titles to OpenAI, which writes the
//   questions asked while watching (src/shared/watch-quiz.ts). For what is played on this phone only:
//   the setting on the computer is its own.
// alerts: having the phone server keep what Apple calls Rolla on this phone, to alert it when the person's
//   computer goes away and when it is back (alerts.ts).
export type Consent = 'count' | 'quiz' | 'alerts'
const key = (what: Consent) => `rolla-allow-${what}`

/** The answer, or null while it wasn't asked for yet. */
export function answered(what: Consent): boolean | null {
  const saved = localStorage.getItem(key(what))
  return saved === 'yes' ? true : saved === 'no' ? false : null
}
export const allowed = (what: Consent): boolean => answered(what) === true
export function allow(what: Consent, yes: boolean): void { localStorage.setItem(key(what), yes ? 'yes' : 'no') }
