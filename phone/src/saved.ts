// What the phone keeps where it keeps secrets (platform.ts): the Rolla account it is signed in to, and
// every library it can open: those of the computers signed in to the account or paired with, and those
// of other computers, which a code let it watch.
import { HOST_PLATFORMS, type HostPlatform } from '../../src/shared/phone-outcome'
import { cleanName, readPairing, type PairingResult, type PhonePairing } from '../../src/shared/phone-pairing'
import { isRoom } from '../../src/shared/phone-signal'

/** What a phone of an earlier version kept in place of a pairing while the sample library was open. */
export const DEMO = 'demo'

/** own: on a computer of the person's own. guest: on another computer, connected with an invite's code, only to watch. demo: the sample library inside the app. */
export type LibraryKind = 'own' | 'guest' | 'demo'
export interface SavedLibrary {
  id: string
  kind: LibraryKind
  /** How to reach its computer. Null only for the sample library. */
  pairing: PhonePairing | null
  computer: string | null
  platform: HostPlatform | null
  /** Its computer knows this phone as signed in to the account: it goes with signing out, and when the phone is removed there. */
  byAccount: boolean
}
/** handle: null until it has been chosen, on a computer. */
export interface SavedAccount { session: string; email: string; handle: string | null }
/** current: the library that is open. */
export interface Saved { account: SavedAccount | null; libraries: SavedLibrary[]; current: string | null }

export const NOTHING_SAVED: Saved = { account: null, libraries: [], current: null }
export const DEMO_LIBRARY: SavedLibrary = { id: DEMO, kind: 'demo', pairing: null, computer: null, platform: null, byAccount: false }

const platformIn = (value: unknown): HostPlatform | null => (HOST_PLATFORMS.includes(value as HostPlatform) ? value as HostPlatform : null)
/** One library for each computer, by its room. A guest has a room of their own, and knows the library by what all of its guests do. */
const GUEST = '.guest'

/** A library a computer has just let the phone into. */
export function libraryOf(server: string, result: PairingResult, platform: HostPlatform | null, byAccount = false): SavedLibrary {
  const kind = result.guest ? 'guest' : 'own'
  return {
    id: kind === 'guest' ? result.library + GUEST : result.room, kind, pairing: { server, room: result.room, device: result.device, key: result.key },
    computer: cleanName(result.hostName) || null, platform, byAccount,
  }
}

function readLibrary(value: unknown): SavedLibrary | null {
  const saved = value as Partial<SavedLibrary> | null
  if (typeof saved !== 'object' || saved === null) return null
  if (saved.kind === 'demo') return DEMO_LIBRARY
  const pairing = readPairing(saved.pairing)
  if (!pairing || (saved.kind !== 'own' && saved.kind !== 'guest')) return null
  if (saved.kind === 'guest' && !(typeof saved.id === 'string' && saved.id.endsWith(GUEST) && isRoom(saved.id.slice(0, -GUEST.length)))) return null
  return {
    id: saved.kind === 'guest' ? saved.id! : pairing.room, kind: saved.kind, pairing,
    computer: cleanName(saved.computer) || null, platform: platformIn(saved.platform), byAccount: saved.byAccount === true,
  }
}

function readAccount(value: unknown): SavedAccount | null {
  const account = value as Partial<SavedAccount> | null | undefined
  if (typeof account?.session !== 'string' || !account.session || typeof account.email !== 'string') return null
  return { session: account.session, email: account.email, handle: typeof account.handle === 'string' ? account.handle : null }
}

function hostIn(text: string | null): { name?: unknown; platform?: unknown } | null {
  // Unreadable: the computer says it again.
  try { return JSON.parse(text ?? 'null') as { name?: unknown; platform?: unknown } | null } catch { return null }
}

/**
 * What was saved, checked. An app from before accounts kept one pairing, or the sample library, and the
 * computer's name apart from it. withDemo: whether this app has a sample library.
 */
export function readSaved(text: string | null, withDemo: boolean, oldHost: string | null = null): Saved {
  let value: unknown
  try { value = JSON.parse(text ?? 'null') } catch { return NOTHING_SAVED }
  const keep = (library: SavedLibrary | null): library is SavedLibrary => library !== null && (library.kind !== 'demo' || withDemo)
  if (value === DEMO) return withDemo ? { account: null, libraries: [DEMO_LIBRARY], current: DEMO } : NOTHING_SAVED
  const old = readPairing(value)
  if (old) {
    const host = hostIn(oldHost)
    return { account: null, libraries: [{ id: old.room, kind: 'own', pairing: old, computer: cleanName(host?.name) || null, platform: platformIn(host?.platform), byAccount: false }], current: old.room }
  }
  const saved = value as Partial<Saved> | null
  if (typeof saved !== 'object' || saved === null) return NOTHING_SAVED
  const libraries = (Array.isArray(saved.libraries) ? saved.libraries : []).map(readLibrary).filter(keep)
    .filter((library, index, all) => all.findIndex(other => other.id === library.id) === index)
  return { account: readAccount(saved.account), libraries, current: libraries.find(library => library.id === saved.current)?.id ?? libraries[0]?.id ?? null }
}

/** With this library in it, in place of what there was of the same. The person's own come first, then those of other computers in the order they came. */
export function withLibrary(saved: Saved, library: SavedLibrary): Saved {
  const at = saved.libraries.findIndex(other => other.id === library.id)
  const libraries = at < 0 ? [...saved.libraries, library] : saved.libraries.with(at, library)
  const rank = { own: 0, demo: 1, guest: 2 }
  return { ...saved, libraries: libraries.sort((a, b) => rank[a.kind] - rank[b.kind]) }
}

/** Without these. If the open one is among them, the first that is left opens. */
export function withoutLibraries(saved: Saved, gone: (library: SavedLibrary) => boolean): Saved {
  const libraries = saved.libraries.filter(library => !gone(library))
  return { ...saved, libraries, current: libraries.some(library => library.id === saved.current) ? saved.current : libraries[0]?.id ?? null }
}

/** What a library is called: "Your library", or its computer's name when there are several or it is another computer's. */
export function libraryName(library: SavedLibrary, all: readonly SavedLibrary[]): string {
  if (library.kind === 'demo') return 'Sample library'
  if (library.kind === 'guest') return library.computer ?? 'Another computer'
  return all.filter(other => other.kind === 'own').length > 1 && library.computer ? library.computer : 'Your library'
}
/** Its computer, in a sentence. */
export function computerName(library: SavedLibrary | null): string {
  if (library?.kind === 'demo') return 'the demo'
  return library?.computer ?? (library?.kind === 'guest' ? 'the computer' : 'your computer')
}
