// The phones paired with this computer, and pairing a new one (the protocol is in
// src/shared/phone-pairing.ts). Kept apart from the window and WebRTC work in phone-viewer.ts so
// it can be tested on its own.
//
// Every phone has a key of its own, kept in Rolla's settings file. The shared secret is older: it
// names the signaling room this computer waits in, and up to Rolla 0.3.6 the QR code held it, so
// every phone signed with it. Phones paired then keep working until "Unpair all phones", which
// makes a new secret that no code ever shows.
import { randomUUID } from 'node:crypto'
import { isDeviceId, isKey, isPhoneKind, newKey, newPairingCode, PAIRING_MINUTES, pairingLink, phoneName, roomForSecret, type PairingResult, type PhoneKind } from '../shared/phone-pairing'
import type { PhoneDevice, PhonePairingStatus } from '../shared/types'

interface SavedDevice extends PhoneDevice { key: string }
/** What pairing keeps in Rolla's settings. */
export interface SavedPhones { secret: string | null; sharedLink: boolean; devices: SavedDevice[] }

/** What was saved, checked. A file from Rolla 0.3.6 or older has a secret and no list of devices: its phones used the shared link. */
export function readSavedPhones(saved: unknown): SavedPhones {
  const input = (typeof saved === 'object' && saved !== null ? saved : {}) as Record<string, unknown>
  const secret = isKey(input.secret) ? input.secret : null
  const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  const devices = (Array.isArray(input.devices) ? input.devices as Array<Partial<SavedDevice> | null> : []).flatMap((device): SavedDevice[] =>
    device && isDeviceId(device.id) && isKey(device.key) && isPhoneKind(device.kind) && typeof device.name === 'string'
      ? [{ id: device.id, key: device.key, kind: device.kind, name: device.name, pairedAt: time(device.pairedAt) ?? 0, lastSeenAt: time(device.lastSeenAt) }] : [])
  return { secret, sharedLink: secret !== null && (input.devices === undefined || input.sharedLink === true), devices }
}

export interface PhoneDevicesOptions {
  phoneUrl: string | null
  hostName(): string
  save(phones: SavedPhones): void
  /** The code on show changed, or what is in the list. */
  onChange(): void
  /** The code a phone may pair with now, for the hidden page that waits for one. */
  onPairing(pairing: { code: string; token: string } | null): void
  /** A phone may no longer connect. null: none of those paired so far may. */
  onRemoved(device: string | null): void
  now?(): number
}

interface Pairing { code: string; token: string; expiresAt: number; timer: ReturnType<typeof setTimeout>; waiting: { name: string; kind: PhoneKind; number: string; answer(accept: boolean, reason?: string): void } | null }

export class PhoneDevices {
  private pairing: Pairing | null = null
  private lastPaired: string | null = null

  constructor(private readonly phones: SavedPhones, private readonly options: PhoneDevicesOptions) {}

  private now(): number { return this.options.now?.() ?? Date.now() }
  private save(): void { this.options.save(this.phones) }

  get sharedLink(): boolean { return this.phones.sharedLink }
  /** The secret this computer's room is named after, made the first time it is needed. */
  secret(): string {
    if (!this.phones.secret) { this.phones.secret = newKey(); this.save() }
    return this.phones.secret
  }

  list(): PhoneDevice[] {
    return [...this.phones.devices].sort((a, b) => b.pairedAt - a.pairedAt).map(({ id, name, kind, pairedAt, lastSeenAt }) => ({ id, name, kind, pairedAt, lastSeenAt }))
  }
  paired(): PhoneDevice | null { return this.list().find(device => device.id === this.lastPaired) ?? null }
  keyOf(id: string): string | null { return this.phones.devices.find(device => device.id === id)?.key ?? null }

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

  remove(id: string): void {
    const at = this.phones.devices.findIndex(device => device.id === id)
    if (at < 0) return
    this.phones.devices.splice(at, 1)
    this.save()
    this.options.onRemoved(id)
    this.options.onChange()
  }

  removeAll(): void {
    this.phones.devices.length = 0
    this.phones.secret = newKey()
    this.phones.sharedLink = false
    this.save()
    this.stopPairing()
    this.options.onRemoved(null)
    this.options.onChange()
  }

  // ---------- Pairing ----------

  startPairing(): void {
    this.stopPairing()
    this.lastPaired = null
    const lifeMs = PAIRING_MINUTES * 60_000
    const timer = setTimeout(() => this.stopPairing('The code ran out. Get a new one in Rolla on your computer.'), lifeMs)
    timer.unref?.()
    this.pairing = { code: newPairingCode(), token: newKey(), expiresAt: this.now() + lifeMs, timer, waiting: null }
    this.options.onPairing(this.current())
    this.options.onChange()
  }

  stopPairing(reason = 'Pairing was stopped on the computer.'): void {
    const pairing = this.pairing
    if (!pairing) return
    this.pairing = null
    clearTimeout(pairing.timer)
    pairing.waiting?.answer(false, reason)
    this.options.onPairing(null)
    this.options.onChange()
  }

  current(): { code: string; token: string } | null { return this.pairing && { code: this.pairing.code, token: this.pairing.token } }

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
    const name = phoneName(phone.name, kind, this.phones.devices.map(device => device.name))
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
    const device: SavedDevice = { id: randomUUID(), key: newKey(), kind, name, pairedAt: this.now(), lastSeenAt: null }
    this.phones.devices.push(device)
    this.lastPaired = device.id
    const room = await roomForSecret(this.secret())
    this.save()
    this.stopPairing()
    return { room, device: device.id, key: device.key, hostName: this.options.hostName() }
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
