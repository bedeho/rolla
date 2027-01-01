// The phones that may connect to this computer, the owner's and guests', and letting in a new one: with
// a code on the screen, by signing in to the same account, or with an invite (src/shared/phone-pairing.ts).
// Kept apart from the window and WebRTC work in phone-viewer.ts so it can be tested on its own.
//
// Every phone has a key of its own, kept in Rolla's settings file. The shared secret is older: it
// names the signaling room this computer waits in, and up to Rolla 0.3.6 the QR code held it, so
// every phone signed with it. Phones paired then keep working until "Unpair all phones", which
// makes a new secret that no code ever shows. Each guest is waited for in a room of its own.
//
// Removing a phone is final: one that is signed in to the account would otherwise be let back in, so its
// sign-in ends too, here at once and on the accounts server as soon as it can be reached. That is also
// asked which sign-ins it has ended since, by another computer or the phone itself. A phone that came with
// a code may have signed in without this computer having heard: it is known by its id when it says so.
// A removed guest's room is told that it has ended, as soon as the phone server can be reached.
import { randomUUID } from 'node:crypto'
import {
  cleanName, freeName, guestLibraryId, INVITE_HOURS, isDeviceId, isKey, isPhoneKind, MAX_GUESTS, newGuestRoom, newKey, newPairingCode, PAIRING_MINUTES, pairingLink, phoneName, readPairingCode,
  roomForSecret, type PairingResult, type PhoneKind,
} from '../shared/phone-pairing'
import { isRoom } from '../shared/phone-signal'
import type { PhoneDevice, PhoneHostCode, PhoneInvite, PhonePairingStatus } from '../shared/types'

/** session: what the accounts server calls the phone's sign-in, by which it can be ended, or null while it isn't signed in to the account. room: where this computer waits for it, or null for the one of all the owner's phones. */
interface SavedDevice extends PhoneDevice { key: string; session: string | null; room: string | null }
/** What is kept of phones in Rolla's settings. endedSessions: sign-ins of phones that were removed, which must not let them back in. toEnd: those the accounts server hasn't ended yet. removed: the owner's phones the person removed, by id. endedRooms: removed guests' rooms, until the phone server knows. */
export interface SavedPhones { secret: string | null; sharedLink: boolean; devices: SavedDevice[]; invites: PhoneInvite[]; endedSessions: string[]; toEnd: string[]; removed: string[]; endedRooms: string[] }

/** How much is remembered of phones that were removed: far more than anyone removes. */
const MAX_ENDED = 100
/** A list of them with more in it. */
const withMore = (list: readonly string[], more: readonly string[]) => [...new Set([...list, ...more])].slice(-MAX_ENDED)
const REMOVED_HERE = 'This phone was removed on your computer.'
const isSession = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

/** What was saved, checked. A file from Rolla 0.3.6 or older has a secret and no list of devices: its phones used the shared link. */
export function readSavedPhones(saved: unknown): SavedPhones {
  const input = (typeof saved === 'object' && saved !== null ? saved : {}) as Record<string, unknown>
  const secret = isKey(input.secret) ? input.secret : null
  const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  const devices = (Array.isArray(input.devices) ? input.devices as Array<Partial<SavedDevice> | null> : []).flatMap((device): SavedDevice[] =>
    device && isDeviceId(device.id) && isKey(device.key) && isPhoneKind(device.kind) && typeof device.name === 'string' && (device.guest !== true || isRoom(device.room))
      ? [{
        id: device.id, key: device.key, kind: device.kind, name: device.name, pairedAt: time(device.pairedAt) ?? 0, lastSeenAt: time(device.lastSeenAt),
        guest: device.guest === true, unseen: device.unseen === true, session: isSession(device.session) ? device.session : null, room: device.guest === true ? device.room! : null,
      }] : [])
  const invites = (Array.isArray(input.invites) ? input.invites as Array<Partial<PhoneInvite> | null> : []).flatMap((invite): PhoneInvite[] =>
    invite && isDeviceId(invite.id) && typeof invite.name === 'string' && typeof invite.code === 'string' && readPairingCode(invite.code) === invite.code && time(invite.expiresAt)
      ? [{ id: invite.id, name: invite.name, code: invite.code, expiresAt: invite.expiresAt! }] : [])
  const only = (value: unknown, is: (item: unknown) => item is string) => (Array.isArray(value) ? value : []).filter(is)
  return {
    secret, sharedLink: secret !== null && (input.devices === undefined || input.sharedLink === true), devices, invites,
    endedSessions: only(input.endedSessions, isSession), toEnd: only(input.toEnd, isSession), removed: only(input.removed, isDeviceId), endedRooms: only(input.endedRooms, isRoom),
  }
}

export interface PhoneDevicesOptions {
  phoneUrl: string | null
  hostName(): string
  /** Whose library guests are told it is. */
  owner(): string
  save(phones: SavedPhones): void
  /** The code on show changed, or what is in the list. */
  onChange(): void
  /** The codes a phone may come with now, for the hidden page that waits for one. */
  onCodes(codes: PhoneHostCode[]): void
  /** A phone may no longer connect. null: none of those let in so far may. */
  onRemoved(device: string | null): void
  /** The rooms to wait in for guests changed. */
  onGuestRooms(rooms: string[]): void
  /** There is another room to tell that it has ended: what endedRooms() is now. */
  onEndedRooms(rooms: string[]): void
  /** Ends the sign-in of a phone that was removed, on the accounts server. */
  endSession(session: string): Promise<void>
  /** Another sign-in was ended there: what endedSessions() is now. */
  onEnded(sessions: string[]): void
  /** Which of these sign-ins are no longer good for the account, by the accounts server. */
  endedAmong(sessions: string[]): Promise<string[]>
  now?(): number
}

interface Pairing { code: string; token: string; expiresAt: number; timer: ReturnType<typeof setTimeout>; waiting: { name: string; kind: PhoneKind; number: string; answer(accept: boolean, reason?: string): void } | null }

export class PhoneDevices {
  private pairing: Pairing | null = null
  private inviteTimer: ReturnType<typeof setTimeout> | null = null
  private ending: Promise<boolean> | null = null

  constructor(private readonly phones: SavedPhones, private readonly options: PhoneDevicesOptions) { this.dropOldInvites() }

  private now(): number { return this.options.now?.() ?? Date.now() }
  private save(): void { this.options.save(this.phones) }

  get sharedLink(): boolean { return this.phones.sharedLink }
  /** The secret this computer's room is named after, made the first time it is needed. */
  secret(): string {
    if (!this.phones.secret) { this.phones.secret = newKey(); this.save() }
    return this.phones.secret
  }

  list(): PhoneDevice[] {
    return [...this.phones.devices].sort((a, b) => b.pairedAt - a.pairedAt).map(({ id, name, kind, pairedAt, lastSeenAt, guest, unseen }) => ({ id, name, kind, pairedAt, lastSeenAt, guest, unseen }))
  }
  /** A phone's key and whether it is a guest's, by what it says it is, or null if it may not come in. null: one paired through an older Rolla's link. */
  access(id: unknown): { key: string; guest: boolean } | null {
    if (id === null) return this.phones.sharedLink && this.phones.secret ? { key: this.phones.secret, guest: false } : null
    const device = this.phones.devices.find(item => item.id === id)
    return device ? { key: device.key, guest: device.guest } : null
  }
  /** Where to wait for guests. */
  guestRooms(): string[] { return this.phones.devices.flatMap(device => device.room ?? []) }
  /** Guests' rooms that are still to be told that they have ended. */
  endedRooms(): string[] { return [...this.phones.endedRooms] }
  /** This one was. */
  roomEnded(room: unknown): void {
    if (!this.phones.endedRooms.some(other => other === room)) return
    this.phones.endedRooms = this.phones.endedRooms.filter(other => other !== room)
    this.save()
  }
  /** The sign-ins of phones that were removed. */
  endedSessions(): string[] { return [...this.phones.endedSessions] }

  /** These phones are connected now. */
  seen(ids: Iterable<string>): void {
    const now = this.now()
    let changed = false
    for (const id of ids) {
      const device = this.phones.devices.find(item => item.id === id)
      if (device) { device.lastSeenAt = now; changed = true }
    }
    if (changed) this.save()
  }

  /** The person saw that this phone signed in. */
  noticed(id: string): void {
    const device = this.phones.devices.find(item => item.id === id)
    if (!device?.unseen) return
    device.unseen = false
    this.save()
    this.options.onChange()
  }

  /** signedOut: its sign-in has ended already, or ends without this, as when the phone says goodbye itself. */
  remove(id: string, signedOut = false): void {
    const at = this.phones.devices.findIndex(device => device.id === id)
    if (at < 0) return
    const [{ session, room, guest }] = this.phones.devices.splice(at, 1)
    if (!signedOut && !guest) this.phones.removed = withMore(this.phones.removed, [id])
    if (session && !signedOut) this.endSessions([session])
    if (room) this.phones.endedRooms = withMore(this.phones.endedRooms, [room])
    this.save()
    this.options.onRemoved(id)
    if (room) {
      this.options.onGuestRooms(this.guestRooms())
      this.options.onEndedRooms(this.endedRooms())
    }
    this.options.onChange()
  }

  /** Lets go of phones whose sign-in ended without this computer, or was to another account than it has now. With no answer they stay. Resolves to whether there was one. */
  async dropSignedOut(): Promise<boolean> {
    const sessions = this.phones.devices.flatMap(device => device.session ?? [])
    if (!sessions.length) return true
    try {
      const ended = await this.options.endedAmong(sessions)
      for (const device of this.phones.devices.filter(item => item.session && ended.includes(item.session))) this.remove(device.id, true)
      return true
    } catch (error) {
      console.warn("[phone] Couldn't ask which phones are still signed in:", error instanceof Error ? error.message : error)
      return false
    }
  }

  removeAll(): void {
    this.endSessions(this.phones.devices.flatMap(device => device.session ?? []))
    this.phones.endedRooms = withMore(this.phones.endedRooms, this.guestRooms())
    this.phones.devices.length = 0
    this.phones.invites.length = 0
    this.phones.secret = newKey()
    this.phones.sharedLink = false
    this.save()
    this.stopPairing()
    this.options.onCodes(this.codes())
    this.options.onRemoved(null)
    this.options.onChange()
  }

  private endSessions(sessions: string[]): void {
    this.phones.endedSessions = withMore(this.phones.endedSessions, sessions)
    this.phones.toEnd = withMore(this.phones.toEnd, sessions)
    void this.endOldSessions()
  }
  /** Ends on the accounts server the sign-ins that aren't yet. Refused here either way, those that fail wait for the next time. Resolves to whether none is left. */
  endOldSessions(): Promise<boolean> { return this.ending ??= this.endEach().finally(() => { this.ending = null }) }
  private async endEach(): Promise<boolean> {
    for (let session = this.phones.toEnd[0]; session; session = this.phones.toEnd[0]) {
      try { await this.options.endSession(session) } catch (error) {
        console.warn("[phone] A removed phone's sign-in could not be ended yet:", error instanceof Error ? error.message : error)
        return false
      }
      this.phones.toEnd = this.phones.toEnd.filter(other => other !== session)
      this.save()
      this.options.onEnded(this.endedSessions())
    }
    return true
  }

  /** Lets a phone in. */
  private add(phone: Pick<SavedDevice, 'kind' | 'name' | 'guest' | 'unseen' | 'session'>): SavedDevice {
    const device: SavedDevice = { id: randomUUID(), key: newKey(), pairedAt: this.now(), lastSeenAt: null, room: phone.guest ? newGuestRoom() : null, ...phone }
    this.phones.devices.push(device)
    this.save()
    return device
  }
  /** What a phone that was let in needs to come back. */
  private async passage({ id, key, room, guest }: SavedDevice): Promise<PairingResult> {
    const secret = this.secret()
    return { room: room ?? await roomForSecret(secret), device: id, key, hostName: this.options.hostName(), ...(guest ? { guest, owner: this.options.owner(), library: await guestLibraryId(secret) } : {}) }
  }
  private names(): string[] { return [...this.phones.devices, ...this.phones.invites].map(item => item.name) }

  // ---------- Signing in on the phone ----------

  /**
   * A phone signed in to this computer's account, as the phone server says. It comes straight in, and the
   * person is shown that it did. device: which phone it says it is, if it was let in with a code before,
   * and proved: whether it showed that. It stays that phone, and is from now on signed in. One that was
   * removed stays out, and as this computer may only now hear of its sign-in, that ends.
   */
  async signedIn(phone: { name: unknown; kind: unknown; session: unknown; device: unknown; proved?: unknown }): Promise<PairingResult> {
    if (!isPhoneKind(phone.kind)) throw new Error('This kind of phone is unknown to Rolla on your computer.')
    const { kind, session } = phone
    if (!isSession(session) || this.phones.endedSessions.includes(session)) throw new Error(REMOVED_HERE)
    if (this.phones.removed.some(id => id === phone.device)) {
      this.endSessions([session])
      this.save()
      throw new Error(REMOVED_HERE)
    }
    const known = phone.proved === true ? this.phones.devices.find(device => device.id === phone.device && !device.guest) : undefined
    // The same sign-in again: the phone lost its key, and the old one is of no more use.
    for (const old of this.phones.devices.filter(device => device.session === session && device !== known)) this.remove(old.id, true)
    if (known) {
      known.session = session
      this.save()
      return this.passage(known)
    }
    const device = this.add({ kind, name: phoneName(phone.name, kind, this.names()), guest: false, unseen: true, session })
    this.options.onChange()
    return this.passage(device)
  }

  // ---------- Guests ----------

  invites(): PhoneInvite[] { return this.phones.invites.map(invite => ({ ...invite })) }

  /** Makes a code for a friend. */
  invite(typed: unknown): PhoneInvite {
    const name = cleanName(typed)
    if (!name) throw new Error('Whose phone is it? Type a name.')
    if (this.phones.devices.filter(device => device.guest).length + this.phones.invites.length >= MAX_GUESTS) throw new Error(`A library can have ${MAX_GUESTS} guests. Remove one first.`)
    const invite: PhoneInvite = { id: randomUUID(), name: freeName(name, this.names()), code: newPairingCode(), expiresAt: this.now() + INVITE_HOURS * 3_600_000 }
    this.phones.invites.push(invite)
    this.invitesChanged()
    return { ...invite }
  }

  cancelInvite(id: string): void {
    this.phones.invites = this.phones.invites.filter(invite => invite.id !== id)
    this.invitesChanged()
  }

  /** A friend's phone used an invite's code, which ends with it. */
  async accept(phone: { code: unknown; kind: unknown }): Promise<PairingResult> {
    const invite = this.phones.invites.find(item => item.code === phone.code && item.expiresAt > this.now())
    if (!invite) throw new Error('This code no longer works.')
    if (!isPhoneKind(phone.kind)) throw new Error('This kind of phone is unknown to Rolla on that computer.')
    this.phones.invites = this.phones.invites.filter(item => item !== invite)
    const device = this.add({ kind: phone.kind, name: invite.name, guest: true, unseen: false, session: null })
    this.options.onGuestRooms(this.guestRooms())
    this.invitesChanged()
    return this.passage(device)
  }

  private invitesChanged(): void {
    this.save()
    this.dropOldInvites()
    this.options.onCodes(this.codes())
    this.options.onChange()
  }

  /** Forgets invites that ran out, now and as each does. */
  private dropOldInvites(): void {
    if (this.inviteTimer) clearTimeout(this.inviteTimer)
    this.inviteTimer = null
    const now = this.now()
    this.phones.invites = this.phones.invites.filter(invite => invite.expiresAt > now)
    if (!this.phones.invites.length) return
    this.inviteTimer = setTimeout(() => this.invitesChanged(), Math.min(...this.phones.invites.map(invite => invite.expiresAt)) - now + 1)
    this.inviteTimer.unref?.()
  }

  stop(): void {
    this.stopPairing()
    if (this.inviteTimer) clearTimeout(this.inviteTimer)
  }

  /** Every code a phone may come with now. */
  codes(): PhoneHostCode[] {
    return [
      ...(this.pairing ? [{ kind: 'pair' as const, code: this.pairing.code, token: this.pairing.token, expiresAt: this.pairing.expiresAt }] : []),
      ...this.phones.invites.map(({ code, expiresAt }) => ({ kind: 'invite' as const, code, expiresAt })),
    ]
  }

  // ---------- Pairing ----------

  startPairing(): void {
    this.stopPairing()
    const lifeMs = PAIRING_MINUTES * 60_000
    const timer = setTimeout(() => this.stopPairing('The code ran out. Get a new one in Rolla on your computer.'), lifeMs)
    timer.unref?.()
    this.pairing = { code: newPairingCode(), token: newKey(), expiresAt: this.now() + lifeMs, timer, waiting: null }
    this.options.onCodes(this.codes())
    this.options.onChange()
  }

  stopPairing(reason = 'Pairing was stopped on the computer.'): void {
    const pairing = this.pairing
    if (!pairing) return
    this.pairing = null
    clearTimeout(pairing.timer)
    pairing.waiting?.answer(false, reason)
    this.options.onCodes(this.codes())
    this.options.onChange()
  }

  status(): PhonePairingStatus | null {
    const { pairing } = this
    if (!pairing || !this.options.phoneUrl) return null
    return {
      code: pairing.code, link: pairingLink(this.options.phoneUrl, pairing.code, pairing.token), expiresAt: pairing.expiresAt,
      request: pairing.waiting && { name: pairing.waiting.name, number: pairing.waiting.number },
    }
  }

  /** A phone wants to pair: at once if it scanned the code, or once the person has confirmed its number. */
  async pair(phone: { name: unknown; kind: unknown; number: unknown }): Promise<PairingResult> {
    const { pairing } = this
    if (!pairing) throw new Error('That code no longer works. Get a new one in Rolla on your computer.')
    if (!isPhoneKind(phone.kind)) throw new Error('This kind of phone is unknown to Rolla on your computer.')
    const { kind, number } = phone
    const name = phoneName(phone.name, kind, this.names())
    if (number !== null) {
      if (typeof number !== 'string' || !/^\d{6}$/.test(number)) throw new Error('The phone sent no number to compare.')
      if (pairing.waiting) throw new Error('Another phone is waiting to be paired. Try again in a moment.')
      await new Promise<void>((resolve, reject) => {
        pairing.waiting = { name, kind, number, answer: (accept, reason) => { pairing.waiting = null; if (accept) resolve(); else reject(new Error(reason ?? 'Pairing was turned down on the computer.')) } }
        this.options.onChange()
      })
    }
    // One phone per code. It may have ended while the person was looking at the number.
    if (this.pairing !== pairing) throw new Error('That code no longer works. Get a new one in Rolla on your computer.')
    const device = this.add({ kind, name, guest: false, unseen: false, session: null })
    this.stopPairing()
    return this.passage(device)
  }

  /** The person's answer. Turned down, the code ends too: whoever typed it knows it. */
  confirm(accept: boolean): void {
    this.pairing?.waiting?.answer(accept)
    if (!accept) this.stopPairing()
  }

  /** The phone that was waiting has gone. */
  left(): void {
    const waiting = this.pairing?.waiting
    if (!waiting) return
    waiting.answer(false, 'The phone left.')
    this.options.onChange()
  }
}
