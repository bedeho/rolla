// What the phone keeps where it keeps secrets (platform.ts): the Rolla account it is signed in to, and
// every library it can open, one for each computer: those signed in to the account, and those a code
// connected it to.
import { HOST_PLATFORMS, type HostPlatform } from '../../src/shared/phone-outcome'
import { cleanName, libraryId, readPairing, type PairingResult, type PhonePairing } from '../../src/shared/phone-pairing'
import { isRoom } from '../../src/shared/phone-signal'

/** What a phone of an earlier version kept in place of a pairing while the sample library was open. */
export const DEMO = 'demo'

export interface SavedLibrary {
  /** The same however the phone came to it, and whichever of the computer's rooms it finds it in (libraryId in phone-pairing.ts). */
  id: string
  /** demo: the sample library inside the app. */
  kind: 'computer' | 'demo'
  /** How to reach its computer. Null only for the sample library. */
  pairing: PhonePairing | null
  computer: string | null
  platform: HostPlatform | null
  /** Its computer knows this phone as signed in to the account: it goes with signing out, and when the phone is removed there. */
  byAccount: boolean
  /** Whether progress is shared with its computer, as that last said. Otherwise the phone keeps its own (own-progress.ts). */
  shares: boolean
}
/** handle: null until it has been chosen, on a computer. */
export interface SavedAccount { session: string; email: string; handle: string | null }
/** current: the library that is open. */
export interface Saved { account: SavedAccount | null; libraries: SavedLibrary[]; current: string | null }

export const NOTHING_SAVED: Saved = { account: null, libraries: [], current: null }
export const DEMO_LIBRARY: SavedLibrary = { id: DEMO, kind: 'demo', pairing: null, computer: null, platform: null, byAccount: false, shares: true }

const platformIn = (value: unknown): HostPlatform | null => (HOST_PLATFORMS.includes(value as HostPlatform) ? value as HostPlatform : null)

/** A library a computer has just let the phone into. */
export function libraryOf(server: string, result: PairingResult & { library: string }, platform: HostPlatform | null, byAccount = false): SavedLibrary {
  return {
    id: result.library, kind: 'computer', pairing: { server, room: result.room, device: result.device, key: result.key },
    computer: cleanName(result.hostName) || null, platform, byAccount, shares: result.shares !== false,
  }
}

function readLibrary(value: unknown): SavedLibrary | null {
  const saved = value as Partial<SavedLibrary> | null
  if (typeof saved !== 'object' || saved === null) return null
  if (saved.kind === 'demo') return DEMO_LIBRARY
  const pairing = readPairing(saved.pairing)
  if (!pairing || saved.kind !== 'computer' || !isRoom(saved.id)) return null
  return {
    id: saved.id, kind: 'computer', pairing, computer: cleanName(saved.computer) || null, platform: platformIn(saved.platform),
    byAccount: saved.byAccount === true, shares: saved.shares !== false,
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
export async function readSaved(text: string | null, withDemo: boolean, oldHost: string | null = null): Promise<Saved> {
  let value: unknown
  try { value = JSON.parse(text ?? 'null') } catch { return NOTHING_SAVED }
  const keep = (library: SavedLibrary | null): library is SavedLibrary => library !== null && (library.kind !== 'demo' || withDemo)
  if (value === DEMO) return withDemo ? { account: null, libraries: [DEMO_LIBRARY], current: DEMO } : NOTHING_SAVED
  const old = readPairing(value)
  if (old) {
    const host = hostIn(oldHost), id = await libraryId(old.room)
    return { account: null, libraries: [{ id, kind: 'computer', pairing: old, computer: cleanName(host?.name) || null, platform: platformIn(host?.platform), byAccount: false, shares: true }], current: id }
  }
  const saved = value as Partial<Saved> | null
  if (typeof saved !== 'object' || saved === null) return NOTHING_SAVED
  const libraries = (Array.isArray(saved.libraries) ? saved.libraries : []).map(readLibrary).filter(keep)
    .filter((library, index, all) => all.findIndex(other => other.id === library.id) === index)
  return { account: readAccount(saved.account), libraries, current: libraries.find(library => library.id === saved.current)?.id ?? libraries[0]?.id ?? null }
}

/** The person's own, as far as the phone can tell: it is signed in to the same account, or shares progress. Otherwise it may be anyone's. */
export const isOwn = (library: SavedLibrary): boolean => library.kind === 'computer' && (library.byAccount || library.shares)

/** With this library in it, in place of what there was of the same. The person's own come first, then the others in the order they came. */
export function withLibrary(saved: Saved, library: SavedLibrary): Saved {
  const at = saved.libraries.findIndex(other => other.id === library.id)
  const libraries = at < 0 ? [...saved.libraries, library] : saved.libraries.with(at, library)
  const rank = (item: SavedLibrary) => (isOwn(item) ? 0 : item.kind === 'demo' ? 1 : 2)
  return { ...saved, libraries: libraries.sort((a, b) => rank(a) - rank(b)) }
}

/** Without these. If the open one is among them, the first that is left opens. */
export function withoutLibraries(saved: Saved, gone: (library: SavedLibrary) => boolean): Saved {
  const libraries = saved.libraries.filter(library => !gone(library))
  return { ...saved, libraries, current: libraries.some(library => library.id === saved.current) ? saved.current : libraries[0]?.id ?? null }
}

/** What a library is called: "Your library", or its computer's name when there are several or it may be someone else's. */
export function libraryName(library: SavedLibrary, all: readonly SavedLibrary[]): string {
  if (library.kind === 'demo') return 'Sample library'
  if (!isOwn(library)) return library.computer ?? 'Another computer'
  return all.filter(isOwn).length > 1 && library.computer ? library.computer : 'Your library'
}
/** Its computer, in a sentence. */
export function computerName(library: SavedLibrary | null): string {
  if (library?.kind === 'demo') return 'the demo'
  return library?.computer ?? (library && !isOwn(library) ? 'the computer' : 'your computer')
}
