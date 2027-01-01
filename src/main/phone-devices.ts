// The phones that may connect to this computer, the owner's and guests', and letting in a new one: with
// a code on the screen, by signing in to the same account, or with an invite (src/shared/phone-pairing.ts).
// Kept apart from the window and WebRTC work in phone-viewer.ts so it can be tested on its own.
//
// Every phone has a key of its own, kept in Rolla's settings file. The shared secret is older: it
// names the signaling room this computer waits in, and up to Rolla 0.3.6 the QR code held it, so
// every phone signed with it. Phones paired then keep working until "Unpair all phones", which
// makes a new secret that no code ever shows.
import { randomUUID } from 'node:crypto'
import {
  cleanName, freeName, INVITE_HOURS, isDeviceId, isKey, isPhoneKind, MAX_GUESTS, newKey, newPairingCode, PAIRING_MINUTES, pairingLink, phoneName, readPairingCode, roomForSecret,
  type PairingResult, type PhoneKind,
} from '../shared/phone-pairing'
import type { PhoneDevice, PhoneHostCode, PhoneInvite, PhonePairingStatus } from '../shared/types'

/** session: what the accounts server calls the sign-in the phone came with, by which it can be ended. null: it came with a code. */
interface SavedDevice extends PhoneDevice { key: string; session: string | null }
/** What is kept of phones in Rolla's settings. endedSessions: sign-ins of phones that were removed, which must not let them back in. toEnd: those the accounts server hasn't ended yet. */
export interface SavedPhones { secret: string | null; sharedLink: boolean; devices: SavedDevice[]; invites: PhoneInvite[]; endedSessions: string[]; toEnd: string[] }

/** Ended sign-ins remembered: far more than anyone removes, and the accounts server has ended them too. */
const MAX_ENDED = 100
const isSession = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

/** What was saved, checked. A file from Rolla 0.3.6 or older has a secret and no list of devices: its phones used the shared link. */
export function readSavedPhones(saved: unknown): SavedPhones {
  const input = (typeof saved === 'object' && saved !== null ? saved : {}) as Record<string, unknown>
  const secret = isKey(input.secret) ? input.secret : null
  const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  const devices = (Array.isArray(input.devices) ? input.devices as Array<Partial<SavedDevice> | null> : []).flatMap((device): SavedDevice[] =>
    device && isDeviceId(device.id) && isKey(device.key) && isPhoneKind(device.kind) && typeof device.name === 'string'
      ? [{
        id: device.id, key: device.key, kind: device.kind, name: device.name, pairedAt: time(device.pairedAt) ?? 0, lastSeenAt: time(device.lastSeenAt),
        guest: device.guest === true, unseen: device.unseen === true, session: isSession(device.session) ? device.session : null,
      }] : [])
  const invites = (Array.isArray(input.invites) ? input.invites as Array<Partial<PhoneInvite> | null> : []).flatMap((invite): PhoneInvite[] =>
    invite && isDeviceId(invite.id) && typeof invite.name === 'string' && typeof invite.code === 'string' && readPairingCode(invite.code) === invite.code && time(invite.expiresAt)
      ? [{ id: invite.id, name: invite.name, code: invite.code, expiresAt: invite.expiresAt! }] : [])
  const sessions = (value: unknown) => (Array.isArray(value) ? value : []).filter(isSession)
  return {
    secret, sharedLink: secret !== null && (input.devices === undefined || input.sharedLink === true), devices, invites,
    endedSessions: sessions(input.endedSessions), toEnd: sessions(input.toEnd),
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
  /** Ends the sign-in of a phone that was removed, on the accounts server. */
  endSession(session: string): Promise<void>
  now?(): number
}

interface Pairing { code: string; token: string; expiresAt: number; timer: ReturnType<typeof setTimeout>; waiting: { name: string; kind: PhoneKind; number: string; answer(accept: boolean, reason?: string): void } | null }

export class PhoneDevices {
  private pairing: Pairing | null = null
  private inviteTimer: ReturnType<typeof setTimeout> | null = null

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
  access(id: string): { key: string; guest: boolean } | null {
    const device = this.phones.devices.find(item => item.id === id)
    return device ? { key: device.key, guest: device.guest } : null
  }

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

  /** byPhone: it said goodbye itself, as it signed out, so its sign-in ends without this. */
  remove(id: string, byPhone = false): void {
    const at = this.phones.devices.findIndex(device => device.id === id)
    if (at < 0) return
    const [{ session }] = this.phones.devices.splice(at, 1)
    if (session && !byPhone) this.endSessions([session])
    this.save()
    this.options.onRemoved(id)
    this.options.onChange()
  }

  removeAll(): void {
    this.endSessions(this.phones.devices.flatMap(device => device.session ?? []))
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
    this.phones.endedSessions = [...this.phones.endedSessions, ...sessions].slice(-MAX_ENDED)
    this.phones.toEnd = [...this.phones.toEnd, ...sessions].slice(-MAX_ENDED)
    void this.endOldSessions()
  }
  /** Ends on the accounts server the sign-ins that aren't yet. Refused here either way, those that fail wait for the next time. */
  async endOldSessions(): Promise<void> {
    for (const session of [...this.phones.toEnd]) {
      try { await this.options.endSession(session) } catch (error) {
        console.warn("[phone] A removed phone's sign-in could not be ended yet:", error instanceof Error ? error.message : error)
        return
      }
      this.phones.toEnd = this.phones.toEnd.filter(other => other !== session)
      this.save()
    }
  }

  /** Lets a phone in, and returns what it needs to come back. */
  private async add(phone: Pick<SavedDevice, 'kind' | 'name' | 'guest' | 'unseen' | 'session'>): Promise<PairingResult> {
    const device: SavedDevice = { id: randomUUID(), key: newKey(), pairedAt: this.now(), lastSeenAt: null, ...phone }
    this.phones.devices.push(device)
    const room = await roomForSecret(this.secret())
    this.save()
    return { room, device: device.id, key: device.key, hostName: this.options.hostName(), ...(device.guest ? { guest: true, owner: this.options.owner() } : {}) }
  }
  private names(): string[] { return [...this.phones.devices, ...this.phones.invites].map(item => item.name) }

  // ---------- Signing in on the phone ----------

  /** A phone signed in to this computer's account, as the phone server says. It comes straight in, and the person is shown that it did. */
  async signedIn(phone: { name: unknown; kind: unknown; session: unknown }): Promise<PairingResult> {
    if (!isPhoneKind(phone.kind)) throw new Error('This kind of phone is unknown to Rolla on your computer.')
    const { kind, session } = phone
    if (!isSession(session) || this.phones.endedSessions.includes(session)) throw new Error('This phone was removed on your computer.')
    // The same sign-in again: the phone lost its key, and the old one is of no more use.
    for (const old of this.phones.devices.filter(device => device.session === session)) this.remove(old.id, true)
    const result = await this.add({ kind, name: phoneName(phone.name, kind, this.names()), guest: false, unseen: true, session })
    this.options.onChange()
    return result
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
    const result = await this.add({ kind: phone.kind, name: invite.name, guest: true, unseen: false, session: null })
    this.invitesChanged()
    return result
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
    const result = await this.add({ kind, name, guest: false, unseen: false, session: null })
    this.stopPairing()
    return result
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
