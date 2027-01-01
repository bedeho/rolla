// Which libraries this phone can open, which of them is open, and whether their computers are there. Also
// the Rolla account it is signed in to, which brings it the person's own. The screens are in app.ts.
import { readHostNotice, type HostNotice } from '../../src/shared/phone-signal'
import { accountServer, SignedOut, type AccountServer } from './account'
import { AccountRoom } from './account-room'
import { connectionState, rpc } from './connection'
import { forgetDemo } from './demo'
import { toast } from './dom'
import { forgetGuest } from './guest'
import type { Platform } from './platform'
import { DEMO_LIBRARY, NOTHING_SAVED, withLibrary, withoutLibraries, type Saved, type SavedAccount, type SavedLibrary } from './saved'

export interface LibrariesEvents {
  /** Another library is open, or none. */
  opened(): void
  /** The account or what is known of the computers changed. */
  changed(): void
}

let platform: Platform
let events: LibrariesEvents
let saved: Saved = NOTHING_SAVED
let server: AccountServer | null = null
let room: AccountRoom | null = null
/** They have just signed in, to open their own library: it opens as soon as its computer lets the phone in. */
let openOwn = false
/** What the phone server said of computers that aren't the account's, by library. */
const others = new Map<string, HostNotice>()

export const account = (): SavedAccount | null => saved.account
export const libraries = (): readonly SavedLibrary[] => saved.libraries
export const current = (): SavedLibrary | null => saved.libraries.find(library => library.id === saved.current) ?? null
/** For signing in, or null where this app has no accounts. */
export const signInServer = (): AccountServer | null => server
/** What the account's computers are up to, for the screen that waits for one. */
export const accountComputers = () => ({ computers: room?.computers ?? null, problem: room?.problem ?? '' })

export function startLibraries(on: Platform, before: Saved, tell: LibrariesEvents): void {
  platform = on
  events = tell
  saved = before
  // Without a phone server to meet the computers at, an account is of no use here.
  server = platform.credits && platform.server ? accountServer(platform.credits) : null
  platform.onReturn(() => { room?.wake(); void checkAccount() })
  enterRoom()
  void checkAccount()
}

function save(next: Saved): void {
  saved = next
  void platform.save(saved).catch(() => toast('Couldn’t save this on your phone. You may have to do it again next time.'))
}

// ---------- The account ----------

function enterRoom(): void {
  room?.leave()
  room = null
  if (!server || !saved.account || !platform.server) return
  room = new AccountRoom(platform, platform.server, saved.account.session, {
    knows: name => saved.libraries.some(library => library.kind === 'own' && library.pairing?.room === name),
    letIn: library => {
      const open = saved.current === null || openOwn
      openOwn = false
      save({ ...withLibrary(saved, library), current: open ? library.id : saved.current })
      if (open) events.opened()
      else { toast('A computer of yours was added to Libraries.'); events.changed() }
    },
    changed: () => events.changed(),
    signedOut: () => endedElsewhere(),
  })
}

/** Asks the account's computers again, after one couldn't let the phone in. */
export const askAccountAgain = (): void => { room?.tryAgain(); events.changed() }

export function signedIn(to: SavedAccount): void {
  // The sample library was for looking around.
  const demo = saved.libraries.find(library => library.kind === 'demo')
  if (demo) forget(demo)
  save(withoutLibraries({ ...saved, account: to }, library => library === demo))
  openOwn = !saved.libraries.some(library => library.kind === 'own')
  enterRoom()
  events.opened()
}

/** Whether the sign-in still works, and the handle, which may have been chosen on a computer since. */
async function checkAccount(always = false): Promise<void> {
  const { account: before } = saved
  if (!server || !before || (before.handle !== null && !always)) return
  try {
    const now = await server.read(before.session)
    if (saved.account?.session !== before.session || JSON.stringify(now) === JSON.stringify(before)) return
    save({ ...saved, account: now })
    events.changed()
  } catch (error) { if (error instanceof SignedOut && saved.account?.session === before.session) endedElsewhere() }
}
/** The open library's computer doesn't know this phone any more: removed there, a phone is also signed out. */
export function wasRefused(): void { if (current()?.byAccount) void checkAccount(true) }

function forgetAccount(): void {
  room?.leave()
  room = null
  const gone = saved.libraries.filter(library => library.byAccount)
  save(withoutLibraries({ ...saved, account: null }, library => library.byAccount))
  for (const library of gone) forget(library)
  events.opened()
}
function endedElsewhere(): void {
  toast('You were signed out.')
  forgetAccount()
}

/** Signs out. It is ended on the server if that can be reached; it is forgotten here either way. */
export async function signOut(): Promise<void> {
  const { account: before } = saved
  if (!before) return
  await goodbye(library => library.byAccount)
  await Promise.race([server?.signOut(before.session).catch(() => undefined), new Promise(resolve => setTimeout(resolve, 4000))])
  room?.tellChanged()
  forgetAccount()
}

/** Deletes the account for good. Fails, with nothing deleted, when the server can't. */
export async function deleteAccount(): Promise<void> {
  if (!server || !saved.account) return
  await server.remove(saved.account.session).catch((error: unknown) => { if (!(error instanceof SignedOut)) throw error })
  room?.tellChanged()
  forgetAccount()
}

// ---------- Libraries ----------

/** A library the phone was just let into with a code. It opens. */
export function added(library: SavedLibrary): void {
  // The same one again, whose way in is new: what the phone has of it still holds.
  const before = saved.libraries.find(other => other.id === library.id)
  save({ ...withLibrary(saved, { ...library, byAccount: before?.byAccount ?? library.byAccount }), current: library.id })
  events.opened()
}
export const openDemo = (): void => added(DEMO_LIBRARY)

export function choose(id: string): void {
  openOwn = false
  if (id === saved.current) return
  save({ ...saved, current: id })
  events.opened()
}

/** What the open library's computer says of itself. */
export function heard(name: string | null, kind: SavedLibrary['platform'], owner: string | null): void {
  const library = current()
  if (!library || library.kind === 'demo') return
  const next = { ...library, computer: name ?? library.computer, platform: kind ?? library.platform, owner: library.kind === 'friend' ? owner ?? library.owner : null }
  if (JSON.stringify(next) !== JSON.stringify(library)) { save(withLibrary(saved, next)); events.changed() }
}

/** Tells the open library's computer that this phone won't come back, while it can. One that is away keeps the phone in its list until it is removed there. */
async function goodbye(leaving: (library: SavedLibrary) => boolean): Promise<void> {
  const library = current()
  if (!library?.pairing?.device || !leaving(library) || connectionState().stage !== 'connected') return
  await Promise.race([rpc('unpair', {}).catch(() => undefined), new Promise(resolve => setTimeout(resolve, 2000))])
}

/** Leaves a library, and forgets what the phone has of it. */
export async function leaveLibrary(id: string): Promise<void> {
  const library = saved.libraries.find(other => other.id === id)
  if (!library) return
  const wasOpen = saved.current === id
  await goodbye(other => other.id === id)
  save(withoutLibraries(saved, other => other.id === id))
  forget(library)
  if (wasOpen) events.opened()
  else events.changed()
}

function forget(library: SavedLibrary): void {
  void platform.cacheOf(library.id).clear()
  if (library.kind === 'friend') forgetGuest(library.id)
  if (library.kind === 'demo') forgetDemo()
  others.delete(library.id)
}

// ---------- Whether their computers are there ----------

/** Null: not known yet. */
export function computerOf(library: SavedLibrary): Pick<HostNotice, 'online' | 'away'> | null {
  if (library.kind === 'demo') return { online: true }
  if (library.id === saved.current) {
    const { stage, away } = connectionState()
    if (stage === 'connected') return { online: true }
    if (stage === 'host-offline') return { online: false, ...(away ? { away } : {}) }
  }
  return (library.kind === 'own' && room?.computers?.find(computer => computer.room === library.pairing?.room)) || (others.get(library.id) ?? null)
}

/** Asks the phone server about the computers it doesn't tell of by itself. */
export async function checkComputers(): Promise<void> {
  await Promise.all(saved.libraries.map(async library => {
    if (!library.pairing) return
    try {
      const answer = await fetch(`${library.pairing.server}/status/${library.pairing.room}`, { signal: AbortSignal.timeout(6000), credentials: 'omit' })
      const notice = answer.ok ? readHostNotice(await answer.json()) : null
      if (notice) others.set(library.id, notice)
    } catch { /* what was last known stands */ }
  }))
  events.changed()
}
