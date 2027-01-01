// Signing in on the phone with the email address of the Rolla account, in place of a code. It goes the
// way of Rolla on the computer (src/main/rolla-credit.ts): to the credits server, which emails a code. What
// comes back, the session, is what lets the phone into the account's room on the phone server.
import type { SavedAccount } from './saved'

/** One request to the credits server, sent by the phone itself (mobile/src/main.ts). It fails only when there is no answer. */
export type CreditsRequest = (method: 'GET' | 'POST', path: string, options?: { body?: object; session?: string }) => Promise<{ status: number; data: unknown }>

const UNREACHABLE = 'Couldn’t reach Rolla’s server. Check your internet connection and try again.'
const NOT_UNDERSTOOD = 'Rolla’s server gave an answer this app doesn’t know. Update the app and try again.'
/** The sign-in no longer works: it was ended, or the account is gone. */
export class SignedOut extends Error { constructor() { super('You were signed out.') } }

const messageIn = (data: unknown): string | null => {
  const message = (data as { error?: { message?: unknown } } | null)?.error?.message
  return typeof message === 'string' ? message : null
}

export function accountServer(request: CreditsRequest) {
  const ask = async (...args: Parameters<CreditsRequest>): Promise<unknown> => {
    const { status, data } = await request(...args).catch(() => { throw new Error(UNREACHABLE) })
    if (status === 401 && args[2]?.session) throw new SignedOut()
    if (status !== 200) throw new Error(messageIn(data) ?? 'Rolla’s server had a problem. Try again in a moment.')
    return data
  }
  const account = (session: string, value: unknown): SavedAccount => {
    const view = value as { email?: unknown; handle?: unknown } | null | undefined
    if (typeof view?.email !== 'string') throw new Error(NOT_UNDERSTOOD)
    return { session, email: view.email, handle: typeof view.handle === 'string' ? view.handle : null }
  }
  return {
    /** Has a code sent to the address, whether or not it has an account. */
    async sendCode(email: string): Promise<void> { await ask('POST', '/sign-in/code', { body: { email: email.trim() } }) },
    async signIn(email: string, code: string): Promise<SavedAccount> {
      const answer = await ask('POST', '/sign-in/verify', { body: { email: email.trim(), code: code.replace(/\D/g, '') } }) as { token?: unknown; account?: unknown } | null
      if (typeof answer?.token !== 'string' || !answer.token) throw new Error(NOT_UNDERSTOOD)
      return account(answer.token, answer.account)
    },
    async read(session: string): Promise<SavedAccount> { return account(session, await ask('GET', '/account', { session })) },
    async signOut(session: string): Promise<void> { await ask('POST', '/sign-out', { session }) },
    async remove(session: string): Promise<void> { await ask('POST', '/account/delete', { body: {}, session }) },
  }
}
export type AccountServer = ReturnType<typeof accountServer>
