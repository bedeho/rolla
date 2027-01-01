// Which libraries this phone can open, which of them is open, and whether their computers are there. Also
// the Rolla account it is signed in to, which brings it the person's own. The screens are in app.ts.
import { readHostNotice, type HostNotice } from '../../src/shared/phone-signal'
import { accountServer, SignedOut, type AccountServer } from './account'
import { AccountRoom } from './account-room'
import { setUpAlerts, syncAlerts } from './alerts'
import { connectionState, rpc, type HostSays } from './connection'
import { forgetDemo } from './demo'
import { toast } from './dom'
import { forgetProgress } from './own-progress'
import type { Platform } from './platform'
import { DEMO_LIBRARY, isOwn, NOTHING_SAVED, withLibrary, withoutLibraries, type Saved, type SavedAccount, type SavedLibrary } from './saved'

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
/** How long after signing in the person's own library still opens by itself over another. */
const OPEN_OWN_MS = 20_000
/** Until then: they have just signed in, to open their own library, which opens once its computer lets the phone in. */
let openOwnUntil = 0
/** The account's libraries whose computers don't know this phone any more, which it asks to be let into again. */
const forgottenBy = new Set<string>()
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
  setUpAlerts(platform, libraries, () => events.changed())
  enterRoom()
  void checkAccount()
}

function save(next: Saved): void {
  saved = next
  void platform.save(saved).catch(() => toast('Couldn’t save this on your phone. You may have to do it again next time.'))
  // A computer came or went, and with it its alerts.
  void syncAlerts()
}

// ---------- The account ----------

function enterRoom(): void {
  room?.leave()
  room = null
  if (!server || !saved.account || !platform.server) return
  room = new AccountRoom(platform, platform.server, saved.account.session, {
    knows: id => byId(id)?.byAccount === true && !forgottenBy.has(id),
    pairing: id => byId(id)?.pairing ?? null,
    letIn: library => {
      const before = byId(library.id)
      forgottenBy.delete(library.id)
      const open = saved.current === null || Date.now() < openOwnUntil
      openOwnUntil = 0
      save({ ...updated(library), current: open ? library.id : saved.current })
      // One that was there is opened again only if the way in is new, or whose progress it shows.
      if (before ? library.id === saved.current && (before.pairing?.key !== library.pairing?.key || before.shares !== library.shares) : open) { events.opened(); return }
      if (!before) toast('A computer of yours was added to Libraries.')
      events.changed()
    },
    changed: () => events.changed(),
    signedOut: () => endedElsewhere(),
  })
}

const byId = (id: string): SavedLibrary | undefined => saved.libraries.find(library => library.id === id)
/** With this library as it is now. The phone's copy of it shows what was watched, so it goes when progress is shared now and wasn't, or the other way round. */
function updated(library: SavedLibrary): Saved {
  const before = byId(library.id)
  if (before && before.shares !== library.shares) void platform.cacheOf(library.id).clear()
  return withLibrary(saved, library)
}

/** Asks the account's computers again, after one couldn't let the phone in. */
export const askAccountAgain = (): void => { room?.tryAgain(); events.changed() }

export function signedIn(to: SavedAccount): void {
  // The sample library was for looking around.
  const demo = saved.libraries.find(library => library.kind === 'demo')
  if (demo) forget(demo)
  save(withoutLibraries({ ...saved, account: to }, library => library === demo))
  openOwnUntil = saved.libraries.some(isOwn) ? 0 : Date.now() + OPEN_OWN_MS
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
/**
 * The open library's computer doesn't know this phone any more. Removed there, a phone is also signed out.
 * Still signed in, it was forgotten, as when the computer had another account for a while: then it asks
 * to be let in again.
 */
export async function wasRefused(): Promise<void> {
  const refused = current()
  if (!refused?.byAccount) return
  await checkAccount(true)
  if (!saved.account || !byId(refused.id)?.byAccount) return
  // Still the account's: it goes with signing out, should that turn out to be why.
  forgottenBy.add(refused.id)
  room?.meet()
}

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
  openOwnUntil = 0
  // The same one again has a new way in, and what the phone has of it still holds.
  save({ ...updated(library), current: library.id })
  events.opened()
  // One of the account's computers should know that the phone is signed in to it.
  room?.meet()
}
export const openDemo = (): void => added(DEMO_LIBRARY)

export function choose(id: string): void {
  openOwnUntil = 0
  if (id === saved.current) return
  save({ ...saved, current: id })
  events.opened()
}

/** What the open library's computer says of itself, and whether progress is shared with it, if it said that. True: it is now, and wasn't, or the other way round. */
export function heard({ name, kind, shares }: HostSays): boolean {
  const library = current()
  if (!library || library.kind === 'demo') return false
  const next = { ...library, computer: name ?? library.computer, platform: kind ?? library.platform, shares: shares ?? library.shares }
  if (JSON.stringify(next) === JSON.stringify(library)) return false
  save(updated(next))
  events.changed()
  return next.shares !== library.shares
}

/** Tells the open library's computer that this phone won't come back, while it can. One that is away keeps the phone in its list until it is removed there. */
async function goodbye(leaving: (library: SavedLibrary) => boolean): Promise<void> {
  const library = current()
  if (!library?.pairing?.device || !leaving(library) || connectionState().stage !== 'connected') return
  await Promise.race([rpc('unpair', {}).catch(() => undefined), new Promise(resolve => setTimeout(resolve, 2000))])
}

/** Leaves a library, and forgets what the phone has of it. */
export async function leaveLibrary(id: string): Promise<void> {
  const library = byId(id)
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
  if (library.kind === 'demo') forgetDemo()
  else forgetProgress(library.id)
  others.delete(library.id)
  forgottenBy.delete(library.id)
}

// ---------- Whether their computers are there ----------

/** Null: not known yet. ended: the computer no longer waits for this phone. */
export function computerOf(library: SavedLibrary): Pick<HostNotice, 'online' | 'away' | 'ended'> | null {
  if (library.kind === 'demo') return { online: true }
  if (library.id === saved.current) {
    const { stage, away } = connectionState()
    if (stage === 'connected') return { online: true }
    if (stage === 'refused') return { online: false, ended: true }
    if (stage === 'host-offline') return { online: false, ...(away ? { away } : {}) }
  }
  return room?.computers?.find(computer => computer.library === library.id) ?? others.get(library.id) ?? null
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
