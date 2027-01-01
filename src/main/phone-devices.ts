// The phones that may connect to this computer, all in one list, and letting in a new one: with a code made
// for it, or by signing in to the same account (src/shared/phone-pairing.ts). Kept apart from the window and
// WebRTC work in phone-viewer.ts so it can be tested on its own.
//
// Each device has a name, and either shares progress with this computer or keeps its own; the person can
// change both at any time. Every phone has a key of its own, kept in Rolla's settings file. The shared secret is
// older: it names a signaling room this computer waits in, and up to Rolla 0.3.6 the QR code held it,
// so every phone signed with it. Phones paired then keep working until "Remove all", which makes a new
// secret that no code ever shows. A device that came with a code is waited for in a room of its own. Only an app
// from before that gets the shared one: such an app knows the library by its room, and finds it again by that
// once it is updated and signed in.
//
// Removing a phone is final: one that is signed in to the account would otherwise be let back in, so its
// sign-in ends too, here at once and on the accounts server as soon as it can be reached. That is also
// asked which sign-ins it has ended since, by another computer or the phone itself. A phone that came with
// a code may have signed in without this computer having heard: it is known by its id when it says so.
// A removed device's own room is told that it has ended, as soon as the phone server can be reached.
import { randomUUID } from 'node:crypto'
import {
  cleanName, CODE_HOURS, freeName, isDeviceId, isKey, isPhoneKind, libraryId, MAX_DEVICES, newDeviceRoom, newKey, newPairingCode, OWN_PROGRESS_PROTOCOL, pairingLink, phoneName, readPairingCode,
  roomForSecret, type PairingResult,
} from '../shared/phone-pairing'
import { isRoom } from '../shared/phone-signal'
import type { DeviceSettings, PendingDevice, PhoneDevice, PhoneHostCode } from '../shared/types'

/** session: what the accounts server calls the phone's sign-in, by which it can be ended, or null while it isn't signed in to the account. room: where this computer waits for it alone, or null for the room that phones share. */
interface SavedDevice extends PhoneDevice { key: string; session: string | null; room: string | null }
/** token: what its QR code holds besides the code. */
interface SavedPending extends Omit<PendingDevice, 'link'> { token: string }
/** What is kept of phones in Rolla's settings. endedSessions: sign-ins of phones that were removed, which must not let them back in. toEnd: those the accounts server hasn't ended yet. removed: the devices the person removed, by id. endedRooms: the rooms of those that had their own, until the phone server knows. */
export interface SavedPhones { secret: string | null; sharedLink: boolean; devices: SavedDevice[]; pending: SavedPending[]; endedSessions: string[]; toEnd: string[]; removed: string[]; endedRooms: string[] }

/** How much is remembered of phones that were removed: far more than anyone removes. */
const MAX_ENDED = 100
/** A list of them with more in it. */
const withMore = (list: readonly string[], more: readonly string[]) => [...new Set([...list, ...more])].slice(-MAX_ENDED)
const REMOVED_HERE = 'This phone was removed on your computer.'
const isSession = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

/** What was saved, checked. A file from Rolla 0.3.6 or older has a secret and no list of devices: its phones used the shared link. Up to 0.3.19 every device shared progress. */
export function readSavedPhones(saved: unknown): SavedPhones {
  const input = (typeof saved === 'object' && saved !== null ? saved : {}) as Record<string, unknown>
  const secret = isKey(input.secret) ? input.secret : null
  const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  const devices = (Array.isArray(input.devices) ? input.devices as Array<Partial<SavedDevice> | null> : []).flatMap((device): SavedDevice[] =>
    device && isDeviceId(device.id) && isKey(device.key) && isPhoneKind(device.kind) && typeof device.name === 'string' && (device.room === undefined || device.room === null || isRoom(device.room))
      ? [{
        id: device.id, key: device.key, kind: device.kind, name: device.name, pairedAt: time(device.pairedAt) ?? 0, lastSeenAt: time(device.lastSeenAt),
        shares: device.shares !== false, canKeepOwn: device.canKeepOwn === true, unseen: device.unseen === true, session: isSession(device.session) ? device.session : null, room: device.room ?? null,
      }] : [])
  const pending = (Array.isArray(input.pending) ? input.pending as Array<Partial<SavedPending> | null> : []).flatMap((item): SavedPending[] =>
    item && isDeviceId(item.id) && typeof item.name === 'string' && typeof item.code === 'string' && readPairingCode(item.code) === item.code && isKey(item.token) && time(item.expiresAt)
      ? [{ id: item.id, name: item.name, shares: item.shares !== false, code: item.code, token: item.token, expiresAt: item.expiresAt! }] : [])
  const only = (value: unknown, is: (item: unknown) => item is string) => (Array.isArray(value) ? value : []).filter(is)
  return {
    secret, sharedLink: secret !== null && (input.devices === undefined || input.sharedLink === true), devices, pending,
    endedSessions: only(input.endedSessions, isSession), toEnd: only(input.toEnd, isSession), removed: only(input.removed, isDeviceId), endedRooms: only(input.endedRooms, isRoom),
  }
}

export interface PhoneDevicesOptions {
  phoneUrl: string | null
  hostName(): string
  save(phones: SavedPhones): void
  /** What is in the list changed. */
  onChange(): void
  /** The codes a phone may come with now, for the hidden page that waits for one. */
  onCodes(codes: PhoneHostCode[]): void
  /** A phone's connections are to end: it may no longer connect, or is to hear whether it shares progress. */
  onHangUp(device: string): void
  /** The rooms that are one device's own changed. */
  onDeviceRooms(rooms: string[]): void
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

export class PhoneDevices {
  private codeTimer: ReturnType<typeof setTimeout> | null = null
  private ending: Promise<boolean> | null = null

  constructor(private readonly phones: SavedPhones, private readonly options: PhoneDevicesOptions) { this.dropOldCodes() }

  private now(): number { return this.options.now?.() ?? Date.now() }
  private save(): void { this.options.save(this.phones) }

  get sharedLink(): boolean { return this.phones.sharedLink }
  /** The secret this computer's room is named after, made the first time it is needed. */
  secret(): string {
    if (!this.phones.secret) { this.phones.secret = newKey(); this.save() }
    return this.phones.secret
  }

  list(): PhoneDevice[] {
    return [...this.phones.devices].sort((a, b) => b.pairedAt - a.pairedAt).map(({ id, name, kind, pairedAt, lastSeenAt, shares, canKeepOwn, unseen }) => ({ id, name, kind, pairedAt, lastSeenAt, shares, canKeepOwn, unseen }))
  }
  /** A phone's key and whether it shares progress, by what it says it is, or null if it may not come in. null: one paired through an older Rolla's link. */
  access(id: unknown): { key: string; shares: boolean } | null {
    if (id === null) return this.phones.sharedLink && this.phones.secret ? { key: this.phones.secret, shares: true } : null
    const device = this.phones.devices.find(item => item.id === id)
    return device ? { key: device.key, shares: device.shares } : null
  }
  /** Where to wait for the devices that have a room of their own. */
  deviceRooms(): string[] { return this.phones.devices.flatMap(device => device.room ?? []) }
  /** Removed devices' rooms that are still to be told that they have ended. */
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

  /** The phone said how new its app is, as it does each time it connects. */
  heardApp(id: unknown, protocol: unknown): void {
    const device = this.phones.devices.find(item => item.id === id)
    const canKeepOwn = typeof protocol === 'number' && protocol >= OWN_PROGRESS_PROTOCOL
    if (!device || device.canKeepOwn === canKeepOwn) return
    device.canKeepOwn = canKeepOwn
    this.save()
    this.options.onChange()
  }

  /** The person saw that this phone signed in. */
  noticed(id: string): void {
    const device = this.phones.devices.find(item => item.id === id)
    if (!device?.unseen) return
    device.unseen = false
    this.save()
    this.options.onChange()
  }

  /** What the person typed and ticked for a device, checked. taken: the names of the others. */
  private readSettings(typed: Partial<Record<keyof DeviceSettings, unknown>>, taken: readonly string[]): DeviceSettings {
    const name = cleanName(typed.name)
    if (!name) throw new Error('Type a name for the device.')
    return { name: freeName(name, taken), shares: typed.shares !== false }
  }

  /**
   * Changes a device's name and whether it shares progress, also of one that hasn't connected yet. A phone
   * hears of the second as it connects, so it is made to do that again. What it watched on its own stays on it,
   * and what was shared stays here.
   */
  edit(id: string, typed: Partial<Record<keyof DeviceSettings, unknown>>): void {
    const device = this.phones.devices.find(item => item.id === id)
    const item = device ?? this.phones.pending.find(other => other.id === id)
    if (!item) throw new Error('That device is no longer in the list.')
    const { name, shares } = this.readSettings(typed, this.names(id))
    const changed = item.shares !== shares
    if (device && changed && !shares && !device.canKeepOwn) throw new Error('Update the Rolla app on it and open it there first.')
    Object.assign(item, { name, shares })
    this.save()
    if (device && changed) this.options.onHangUp(id)
    this.options.onChange()
  }

  /** Removes a device, or ends the code of one that hasn't connected yet. signedOut: its sign-in has ended already, or ends without this, as when the phone says goodbye itself. */
  remove(id: string, signedOut = false): void {
    if (this.phones.pending.some(item => item.id === id)) {
      this.phones.pending = this.phones.pending.filter(item => item.id !== id)
      this.codesChanged()
      return
    }
    const at = this.phones.devices.findIndex(device => device.id === id)
    if (at < 0) return
    const [{ session, room }] = this.phones.devices.splice(at, 1)
    if (!signedOut) this.phones.removed = withMore(this.phones.removed, [id])
    if (session && !signedOut) this.endSessions([session])
    if (room) this.phones.endedRooms = withMore(this.phones.endedRooms, [room])
    this.save()
    this.options.onHangUp(id)
    if (room) {
      this.options.onDeviceRooms(this.deviceRooms())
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
    this.phones.endedRooms = withMore(this.phones.endedRooms, this.deviceRooms())
    this.phones.devices.length = 0
    this.phones.pending.length = 0
    this.phones.secret = newKey()
    this.phones.sharedLink = false
    this.codesChanged()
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
  private add(phone: Omit<SavedDevice, 'key' | 'pairedAt' | 'lastSeenAt'>): SavedDevice {
    const device: SavedDevice = { key: newKey(), pairedAt: this.now(), lastSeenAt: null, ...phone }
    this.phones.devices.push(device)
    this.save()
    return device
  }
  /** What a phone that was let in needs to come back. */
  private async passage({ id, key, room, shares }: SavedDevice): Promise<PairingResult> {
    const shared = await roomForSecret(this.secret())
    return { room: room ?? shared, device: id, key, hostName: this.options.hostName(), library: await libraryId(shared), shares }
  }
  /** The names in the list, without that of the device with this id. */
  private names(except?: string): string[] { return [...this.phones.devices, ...this.phones.pending].filter(item => item.id !== except).map(item => item.name) }

  // ---------- Signing in on the phone ----------

  /**
   * A phone signed in to this computer's account, as the phone server says. It comes straight in, and the
   * person is shown that it did. device: which phone it says it is, if it was let in with a code before,
   * and proved: whether it showed that. It stays that device, as the person set it, and is from now on signed in. One that was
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
    const known = phone.proved === true ? this.phones.devices.find(device => device.id === phone.device) : undefined
    // The same sign-in again: the phone lost its key, and the old one is of no more use.
    for (const old of this.phones.devices.filter(device => device.session === session && device !== known)) this.remove(old.id, true)
    if (known) {
      known.session = session
      this.save()
      return this.passage(known)
    }
    const device = this.add({ id: randomUUID(), kind, name: phoneName(phone.name, kind, this.names()), shares: true, canKeepOwn: true, unseen: true, session, room: null })
    this.options.onChange()
    return this.passage(device)
  }

  // ---------- Codes ----------

  pending(): PendingDevice[] {
    return this.phones.pending.map(({ id, name, shares, code, token, expiresAt }) => ({ id, name, shares, code, expiresAt, link: pairingLink(this.options.phoneUrl ?? '', code, token) }))
  }

  /** Lists a device that is to connect, with a code for it. */
  addDevice(typed: Partial<Record<keyof DeviceSettings, unknown>>): PendingDevice {
    const settings = this.readSettings(typed, this.names())
    if (this.phones.devices.length + this.phones.pending.length >= MAX_DEVICES) throw new Error(`You can have ${MAX_DEVICES} devices. Remove one first.`)
    const id = randomUUID()
    this.phones.pending.push({ id, ...settings, code: newPairingCode(), token: newKey(), expiresAt: this.now() + CODE_HOURS * 3_600_000 })
    this.codesChanged()
    return this.pending().find(item => item.id === id)!
  }

  /** A phone used a code, which ends with it. It is now the device the code was made for. older: its app shares progress with every computer, and finds all its phones in one room. */
  async accept(phone: { code: unknown; kind: unknown; older: unknown }): Promise<PairingResult> {
    const pending = this.phones.pending.find(item => item.code === phone.code && item.expiresAt > this.now())
    if (!pending) throw new Error('This code no longer works. Get a new one from Rolla on the computer.')
    if (!isPhoneKind(phone.kind)) throw new Error('This kind of phone is unknown to Rolla on that computer.')
    const { id, name, shares } = pending, older = phone.older === true
    if (older && !shares) throw new Error('Update the Rolla app, then use this code again.')
    this.phones.pending = this.phones.pending.filter(item => item !== pending)
    const device = this.add({ id, kind: phone.kind, name, shares, canKeepOwn: !older, unseen: false, session: null, room: older ? null : newDeviceRoom() })
    if (device.room) this.options.onDeviceRooms(this.deviceRooms())
    this.codesChanged()
    return this.passage(device)
  }

  private codesChanged(): void {
    this.dropOldCodes()
    this.save()
    this.options.onCodes(this.codes())
    this.options.onChange()
  }

  /** Forgets codes that ran out, with the devices they were for, now and as each does. */
  private dropOldCodes(): void {
    this.stop()
    const now = this.now()
    this.phones.pending = this.phones.pending.filter(item => item.expiresAt > now)
    if (!this.phones.pending.length) return
    this.codeTimer = setTimeout(() => this.codesChanged(), Math.min(...this.phones.pending.map(item => item.expiresAt)) - now + 1)
    this.codeTimer.unref?.()
  }

  stop(): void {
    if (this.codeTimer) clearTimeout(this.codeTimer)
    this.codeTimer = null
  }

  /** Every code a phone may come with now. */
  codes(): PhoneHostCode[] { return this.phones.pending.map(({ code, token, expiresAt }) => ({ code, token, expiresAt })) }
}
