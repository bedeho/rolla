// What the phone client needs from what it runs in: a browser (web.ts), or the Rolla app on an
// iPhone or Android phone (mobile/src/main.ts). Everything else (app.ts, connection.ts, pair.ts) is
// the same code in both.
import type { PhoneKind, PhonePairing } from '../../src/shared/phone-pairing'
import type { PhoneNetwork } from '../../src/shared/phone-outcome'
import type { Backend } from './connection'
import type { Cache } from './cache'

export type ScanResult = { text: string } | { cancelled: true }

export interface Platform {
  kind: PhoneKind
  /** The client's own version, which the computer is told. */
  version: string
  /** What the computer lists this phone as. */
  deviceName: string
  /** The phone server a typed code is for. A scanned code names its own. */
  server: string
  /** Keeps the pairing where this phone keeps secrets, or forgets it. */
  save(pairing: PhonePairing | null): Promise<void>
  network(): Promise<PhoneNetwork>
  /** Runs the listener when the person comes back to Rolla, or the phone's network changes. */
  onReturn(listener: () => void): void
  /** Scans a QR code with the camera. Fails with a message for the person when it can't. */
  scan?(): Promise<ScanResult>
  /** Keeps the screen on, or lets it turn off again. */
  keepAwake?(on: boolean): void
  /** Turns the screen sideways for a video that fills it, and back. Without it the browser's own full screen is used. */
  fullScreen?(on: boolean): void
  /** Where a read-only copy of the library is kept, to show it before (or without) a connection. */
  cache?: Cache
  /** The sample library: Rolla without a computer. */
  sample?(): Backend
}
